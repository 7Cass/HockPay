import { spawn } from 'node:child_process';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Dois isolamentos de webhook, contra a stack real.
 *
 * 1. Ambiente (TEST x LIVE). Na mesma loja, um destino criado com chave TEST e
 *    outro com chave LIVE. Prova contra o banco de verdade -- e a unica camada
 *    que pega uma query do Prisma sem o filtro de ambiente -- que:
 *    - evento LIVE so chega no destino LIVE, e evento TEST so no TEST;
 *    - a chave TEST nao lista, nao le, nao altera, nao apaga, nao testa, nao
 *      le logs/inbox e nao reenvia entrega do destino LIVE (e vice-versa), e
 *      responde com o mesmo 404 de um id que nao existe.
 *    LIVE exige a loja aprovada pela mesa: o smoke pede LIVE como lojista e
 *    aprova como operador, pelo caminho que existe -- nada de UPDATE direto.
 *
 * 1b. Alertas por ambiente, na mesma loja: alerta criado em sessao TEST e
 *    alerta criado em sessao LIVE. Cada sessao so lista o proprio, e ler,
 *    editar, testar, ler logs, reenviar e apagar o do outro ambiente responde o
 *    mesmo 404 de um id inexistente, sem alterar nada. So o lado das rotas: o
 *    canal de alerta so aceita URL https do Discord (ver o cenario).
 *
 * 2. Fila (abaixo).
 *
 * Prova que um destino de webhook pendurado nao segura a fila dos outros.
 *
 * Este e o cenario que motivou o circuit breaker: um endpoint que aceita a
 * conexao e nunca responde consome o timeout inteiro por evento, e enquanto
 * isso os eventos de outras lojas esperam. Antes do breaker, 50 eventos
 * pendentes de um destino travado seguravam a fila por dezenas de minutos.
 *
 * O smoke monta exatamente isso -- loja A apontando para um receiver que
 * pendura, loja B para um que responde -- enche a fila com eventos de A, e
 * mede quanto tempo o unico evento de B leva para sair.
 *
 * A asserção e relativa ao timeout configurado, nao um numero de parede: sem
 * breaker, o evento de B espera ceil(N/concorrencia) rodadas de timeout; com
 * breaker, espera uma rodada e o resto falha na hora. A margem fica no meio
 * dos dois, entao o teste discrimina os dois mundos em qualquer maquina.
 */

const API_URL = process.env.HOCKPAY_API_URL ?? 'http://localhost:3000/api/v1';
const HEALTHY_PORT = Number(process.env.HOCKPAY_SMOKE_WEBHOOK_PORT ?? 3999);
const HUNG_PORT = HEALTHY_PORT + 1;
const ENVIRONMENT_PORT = HEALTHY_PORT + 2;
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TIMEOUT_MS = Number(process.env.HOCKPAY_SMOKE_TIMEOUT_MS ?? 60000);
const POLL_INTERVAL_MS = 250;

/** Precisa bater com o worker: e a partir dele que a margem e calculada. */
const DELIVERY_TIMEOUT_MS = Number(process.env.WEBHOOK_DELIVERY_TIMEOUT_MS ?? 30000);
const DELIVERY_CONCURRENCY = Number(process.env.WEBHOOK_DELIVERY_CONCURRENCY ?? 5);
// 50 e o numero do cenario que motivou o breaker: 50 eventos pendentes de um
// destino travado. Tambem e o que da margem confortavel entre o orcamento e o
// pior caso sem breaker -- com menos que isso os dois se encostam.
const HUNG_EVENT_COUNT = Number(process.env.HOCKPAY_SMOKE_HUNG_EVENTS ?? 50);
/**
 * O outbox e varrido por cron, entao entre criar o pagamento e a entrega sair
 * existe uma espera que nao tem nada a ver com o destino pendurado. Ela entra
 * no orcamento -- de outro modo o teste acusaria gargalo quando so pegou o
 * dispatcher no tempo errado.
 */
const DISPATCH_INTERVAL_MS = Number(process.env.HOCKPAY_SMOKE_DISPATCH_INTERVAL_MS ?? 2000);

const runId = `${Date.now()}-${randomInt(1000, 9999)}`;
const cookieJar = new Map();

/** Entregas que chegaram no destino saudavel, com o instante de chegada. */
const healthyDeliveries = [];
/** Sockets pendurados de proposito, para fechar no final. */
const hungSockets = new Set();
/** Entregas do cenario de ambiente, por destino (`/test` ou `/live`). */
const environmentDeliveries = { TEST: [], LIVE: [] };
let healthyReceiver;
let hungReceiver;
let environmentReceiver;

class SmokeError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SmokeError';
  }
}

function step(message) {
  console.log(`[smoke:webhook-isolation] ${message}`);
}

function assert(condition, message) {
  if (!condition) {
    throw new SmokeError(message);
  }
}

function apiPath(path) {
  return `${API_URL.replace(/\/$/, '')}${path}`;
}

async function requestJson(path, options = {}) {
  const {
    jwtCookie = false,
    body,
    headers: optionHeaders,
    ...fetchOptions
  } = options;
  const headers = {
    Accept: 'application/json',
    ...(body ? { 'Content-Type': 'application/json' } : {}),
    ...(jwtCookie ? buildCookieHeader() : {}),
    ...optionHeaders,
  };

  let response;
  try {
    response = await fetch(apiPath(path), {
      ...fetchOptions,
      body,
      headers,
    });
  } catch (error) {
    throw new SmokeError(
      `Could not reach ${apiPath(path)}. Confirm that the API is running. ${formatError(error)}`,
    );
  }

  captureCookies(response.headers);
  const text = await response.text();
  const responseBody = text ? parseJson(text, `${fetchOptions.method ?? 'GET'} ${path}`) : undefined;

  if (!response.ok) {
    const authHint =
      jwtCookie && response.status === 401
        ? ' JWT-protected dashboard endpoints require a valid hockpay_at cookie; check login/store cookie handling rather than the API key.'
        : '';
    throw new SmokeError(
      `${fetchOptions.method ?? 'GET'} ${path} failed with ${response.status}: ${
        text || 'empty response'
      }.${authHint}`,
    );
  }

  return responseBody;
}

function buildCookieHeader() {
  const cookie = [...cookieJar.entries()]
    .map(([name, value]) => `${name}=${value}`)
    .join('; ');
  return cookie ? { Cookie: cookie } : {};
}

function captureCookies(headers) {
  for (const setCookie of getSetCookieHeaders(headers)) {
    const [cookiePair] = setCookie.split(';');
    const separatorIndex = cookiePair.indexOf('=');
    if (separatorIndex <= 0) continue;

    const name = cookiePair.slice(0, separatorIndex).trim();
    const value = cookiePair.slice(separatorIndex + 1).trim();
    if (value) {
      cookieJar.set(name, value);
    } else {
      cookieJar.delete(name);
    }
  }
}

function getSetCookieHeaders(headers) {
  if (typeof headers.getSetCookie === 'function') {
    return headers.getSetCookie();
  }

  if (typeof headers.raw === 'function') {
    return headers.raw()['set-cookie'] ?? [];
  }

  const combined = headers.get('set-cookie');
  return combined ? splitSetCookieHeader(combined) : [];
}

function splitSetCookieHeader(header) {
  const cookies = [];
  let start = 0;
  let inExpires = false;

  for (let index = 0; index < header.length; index += 1) {
    const char = header[index];
    const lowerTail = header.slice(index, index + 8).toLowerCase();

    if (lowerTail === 'expires=') {
      inExpires = true;
      index += 7;
      continue;
    }

    if (inExpires && char === ';') {
      inExpires = false;
      continue;
    }

    if (!inExpires && char === ',') {
      const next = header.slice(index + 1);
      if (/^\s*[^=;,\s]+=/.test(next)) {
        cookies.push(header.slice(start, index).trim());
        start = index + 1;
      }
    }
  }

  cookies.push(header.slice(start).trim());
  return cookies.filter(Boolean);
}

function parseJson(text, context) {
  try {
    return JSON.parse(text);
  } catch {
    throw new SmokeError(`${context} returned non-JSON content: ${text.slice(0, 200)}`);
  }
}

function formatError(error) {
  return error instanceof Error ? error.message : String(error);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pollUntil(label, read, isReady) {
  const deadline = Date.now() + TIMEOUT_MS;
  let lastValue;

  while (Date.now() < deadline) {
    lastValue = await read();
    if (isReady(lastValue)) {
      return lastValue;
    }
    await sleep(POLL_INTERVAL_MS);
  }

  throw new SmokeError(
    `${label} was not observed within ${TIMEOUT_MS}ms. Last value: ${JSON.stringify(lastValue)}`,
  );
}

function buildCpf(seed) {
  const base = String(seed).replace(/\D/g, '').padStart(9, '0').slice(-9);
  const digits = base.split('').map(Number);
  const digit1 = calculateCpfDigit(digits, 10);
  const digit2 = calculateCpfDigit([...digits, digit1], 11);
  return `${base}${digit1}${digit2}`;
}

function calculateCpfDigit(digits, startWeight) {
  const sum = digits.reduce(
    (total, digit, index) => total + digit * (startWeight - index),
    0,
  );
  const remainder = sum % 11;
  return remainder < 2 ? 0 : 11 - remainder;
}

function randomPassword() {
  return randomBytes(18).toString('base64url');
}

async function startReceivers() {
  healthyReceiver = createServer((request, response) => {
    if (request.method !== 'POST' || request.url !== '/webhook') {
      response.writeHead(404).end();
      return;
    }

    // Responde na hora e so anota quando chegou. O corpo nao interessa aqui:
    // o que este smoke mede e latencia de fila, nao forma de payload.
    healthyDeliveries.push({ at: Date.now() });
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ received: true }));
  });

  // O destino doente: aceita a conexao, le a request e nunca responde. E o caso
  // ruim de verdade -- um endpoint que recusa a conexao falha em milissegundos
  // e nao produz gargalo nenhum.
  hungReceiver = createServer((request, response) => {
    hungSockets.add(response);
    request.resume();
    response.on('close', () => hungSockets.delete(response));
  });
  hungReceiver.on('connection', (socket) => {
    socket.unref();
  });

  // Um servidor, dois caminhos: o que chegou em `/test` foi entregue ao
  // destino TEST, o que chegou em `/live` ao LIVE. Aqui o corpo interessa.
  environmentReceiver = createServer((request, response) => {
    const environment = { '/test': 'TEST', '/live': 'LIVE' }[request.url];
    if (request.method !== 'POST' || !environment) {
      response.writeHead(404).end();
      return;
    }

    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      try {
        environmentDeliveries[environment].push(JSON.parse(Buffer.concat(chunks).toString()));
      } catch {
        environmentDeliveries[environment].push({ unparseable: true });
      }
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ received: true }));
    });
  });

  await Promise.all([
    listen(healthyReceiver, HEALTHY_PORT, 'healthy'),
    listen(hungReceiver, HUNG_PORT, 'hung'),
    listen(environmentReceiver, ENVIRONMENT_PORT, 'environment'),
  ]);
}

function listen(server, port, label) {
  return new Promise((resolve, reject) => {
    server.once('error', (error) => {
      reject(
        new SmokeError(
          `Could not start the ${label} webhook receiver on port ${port}. ${formatError(error)}`,
        ),
      );
    });
    server.listen(port, '127.0.0.1', resolve);
  });
}

async function stopReceivers() {
  for (const response of hungSockets) {
    response.destroy();
  }
  hungSockets.clear();

  await Promise.all(
    [healthyReceiver, hungReceiver, environmentReceiver].map(
      (server) =>
        new Promise((resolve) => {
          if (!server?.listening) {
            resolve();
            return;
          }
          // `close()` sozinho espera as conexoes abertas terminarem -- e as do
          // destino pendurado nunca terminam, por definicao. Sem derrubar as
          // conexoes na forca, o processo fica preso no proprio cenario que
          // este smoke monta.
          server.closeAllConnections?.();
          server.close(() => resolve());
        }),
    ),
  );
}

async function createMerchant() {
  const email = `webhook-isolation-${runId}@hockpay.local`;
  const password = randomPassword();

  const merchant = await requestJson('/merchants', {
    method: 'POST',
    body: JSON.stringify({
      name: `Webhook Isolation Smoke ${runId}`,
      email,
      password,
      document: buildCpf(`${Date.now()}${randomInt(1000, 9999)}`),
    }),
  });
  assert(merchant?.id, 'Merchant creation did not return an id.');

  const login = await requestJson('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  assert(cookieJar.has('hockpay_at'), 'Login did not set the hockpay_at cookie.');
}

/**
 * Cria uma loja, uma API key TEST e um webhook apontando para `webhookUrl`.
 *
 * Precisa ser loja separada, e nao so outro webhook na mesma loja: o worker
 * busca configs por `storeId`, entao e a fronteira de loja que reproduz "o
 * evento de outro merchant".
 */
async function createStoreWithWebhook(label, webhookUrl) {
  const slug = `iso-${label}-${runId}`.replace(/[^a-z0-9-]/g, '-').slice(0, 50);
  const storeResult = await requestJson('/stores', {
    method: 'POST',
    jwtCookie: true,
    body: JSON.stringify({ name: `Isolation ${label} ${runId}`, slug }),
  });
  const storeId = storeResult?.store?.id;
  assert(storeId, `Store creation for ${label} did not return an id.`);
  // Criar loja grava um hockpay_at novo, ja escopado nela; o jar captura do Set-Cookie.

  const apiKey = await requestJson('/api-keys', {
    method: 'POST',
    jwtCookie: true,
    body: JSON.stringify({ name: `Isolation ${label} ${runId}`, environment: 'TEST' }),
  });
  assert(apiKey?.plainKey, `API key creation for ${label} did not return plainKey.`);

  const webhook = await requestJson('/webhooks', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey.plainKey}` },
    body: JSON.stringify({ url: webhookUrl, events: ['payment.created'] }),
  });
  assert(webhook?.id, `Webhook creation for ${label} did not return an id.`);

  return { label, storeId, apiKey: apiKey.plainKey, webhookId: webhook.id };
}

async function createPayment(store, index) {
  return requestJson('/payments', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${store.apiKey}`,
      'Idempotency-Key': `iso-${store.label}-${runId}-${index}`,
    },
    body: JSON.stringify({
      amount: 1000 + index,
      description: `Isolation smoke ${store.label} #${index}`,
      customer: {
        name: `Isolation Payer ${index}`,
        email: `iso-${store.label}-${index}-${runId}@hockpay.local`,
        document: buildCpf(`${index}${runId.replace(/\D/g, '')}`),
      },
    }),
  });
}

/** Como `requestJson`, mas devolve status e corpo em vez de falhar no 4xx. */
async function requestRaw(path, { apiKey, method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch(apiPath(path), {
      method,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${apiKey}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    throw new SmokeError(`Could not reach ${apiPath(path)}. ${formatError(error)}`);
  }
  const text = await response.text();
  return { status: response.status, body: text ? parseJson(text, `${method} ${path}`) : undefined };
}

/**
 * Provisiona um operador pelo script do repo. A superficie de operador nao tem
 * cadastro publico; o script grava direto no banco do `DATABASE_URL`, o mesmo
 * que a stack do smoke usa.
 */
async function createOperator() {
  const email = `desk-${runId}@hockpay.local`;
  const password = randomPassword();

  await new Promise((resolvePromise, reject) => {
    const child = spawn(
      process.execPath,
      [
        '--env-file-if-exists=.env',
        'scripts/operator-create.mjs',
        '--email',
        email,
        '--name',
        `Smoke Desk ${runId}`,
      ],
      { cwd: REPO_ROOT, env: process.env, stdio: ['pipe', 'pipe', 'pipe'] },
    );
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolvePromise();
      } else {
        reject(
          new SmokeError(
            `operator-create exited with ${code}: ${output.trim()}. It writes to DATABASE_URL; run this smoke with the stack's database env.`,
          ),
        );
      }
    });
    child.stdin.end(`${password}\n`);
  });

  return { email, password };
}

/** Lojista pede LIVE, operador aprova: o caminho real, sem UPDATE no banco. */
async function approveLive(storeId) {
  await requestJson(`/stores/${storeId}/live-request`, { method: 'POST', jwtCookie: true });

  const operator = await createOperator();
  await requestJson('/operator/auth/login', {
    method: 'POST',
    body: JSON.stringify(operator),
  });
  assert(cookieJar.has('hockpay_op_at'), 'Operator login did not set the hockpay_op_at cookie.');

  const decision = await requestJson(`/operator/stores/${storeId}/live-status`, {
    method: 'POST',
    jwtCookie: true,
    body: JSON.stringify({ decision: 'approve', reason: `smoke webhook-isolation ${runId}` }),
  });
  assert(
    decision?.store?.liveStatus === 'APPROVED',
    `Store ${storeId} was not APPROVED by the operator: ${JSON.stringify(decision?.store)}`,
  );
}

async function createApiKey(label, environment) {
  const apiKey = await requestJson('/api-keys', {
    method: 'POST',
    jwtCookie: true,
    body: JSON.stringify({ name: `Isolation ${label} ${runId}`, environment }),
  });
  assert(apiKey?.plainKey, `API key creation (${environment}) did not return plainKey.`);
  return apiKey.plainKey;
}

function paymentIdsDeliveredTo(environment) {
  return environmentDeliveries[environment]
    .filter((delivery) => delivery?.type === 'payment.created')
    .map((delivery) => delivery.data?.id);
}

/**
 * Cenario 1: na mesma loja, destino TEST e destino LIVE. Cada chave so enxerga
 * e so mexe no do proprio ambiente, e cada evento so vai para o do proprio
 * ambiente.
 */
async function runEnvironmentScenario() {
  step('Environment: creating a store with a TEST and a LIVE webhook');
  const slug = `iso-env-${runId}`.replace(/[^a-z0-9-]/g, '-').slice(0, 50);
  const storeResult = await requestJson('/stores', {
    method: 'POST',
    jwtCookie: true,
    body: JSON.stringify({ name: `Isolation env ${runId}`, slug }),
  });
  const storeId = storeResult?.store?.id;
  assert(storeId, 'Store creation for the environment scenario did not return an id.');

  await approveLive(storeId);
  const keys = {
    TEST: await createApiKey('env-test', 'TEST'),
    LIVE: await createApiKey('env-live', 'LIVE'),
  };

  const hooks = {};
  for (const environment of ['TEST', 'LIVE']) {
    const created = await requestJson('/webhooks', {
      method: 'POST',
      headers: { Authorization: `Bearer ${keys[environment]}` },
      body: JSON.stringify({
        url: `http://127.0.0.1:${ENVIRONMENT_PORT}/${environment.toLowerCase()}`,
        events: ['payment.created'],
      }),
    });
    assert(created?.id, `Webhook creation with the ${environment} key did not return an id.`);
    assert(
      created.environment === environment,
      `Webhook created with the ${environment} key came back as ${created.environment}.`,
    );
    hooks[environment] = created;
  }

  step('Environment: each key lists only its own destination');
  for (const [caller, other] of [
    ['TEST', 'LIVE'],
    ['LIVE', 'TEST'],
  ]) {
    const listed = await requestRaw('/webhooks', { apiKey: keys[caller] });
    const ids = listed.body?.webhooks?.map((hook) => hook.id) ?? [];
    assert(
      ids.includes(hooks[caller].id) && !ids.includes(hooks[other].id),
      `The ${caller} key listed ${JSON.stringify(ids)}; expected its own ${hooks[caller].id} and not the ${other} ${hooks[other].id}.`,
    );
  }

  step('Environment: one payment per environment, each delivered only to its own destination');
  const payments = {
    TEST: (await createPayment({ label: 'env-test', apiKey: keys.TEST }, 0))?.payment,
    LIVE: (await createPayment({ label: 'env-live', apiKey: keys.LIVE }, 0))?.payment,
  };
  for (const environment of ['TEST', 'LIVE']) {
    assert(
      payments[environment]?.environment === environment,
      `Payment created with the ${environment} key came back as ${payments[environment]?.environment}.`,
    );
  }
  for (const environment of ['TEST', 'LIVE']) {
    await pollUntil(
      `${environment} payment.created delivered to the ${environment} destination`,
      async () => paymentIdsDeliveredTo(environment),
      (ids) => ids.includes(payments[environment].id),
    );
  }
  // A entrega de um evento vai para todos os destinos dele no mesmo passo: se
  // o evento LIVE fosse para o destino TEST, teria chegado junto. Os logs, logo
  // abaixo, conferem o mesmo pelo lado do banco.
  for (const [environment, other] of [
    ['TEST', 'LIVE'],
    ['LIVE', 'TEST'],
  ]) {
    assert(
      !paymentIdsDeliveredTo(environment).includes(payments[other].id),
      `The ${environment} destination received the ${other} payment ${payments[other].id}.`,
    );
    const ownDelivery = environmentDeliveries[environment].find(
      (delivery) => delivery.data?.id === payments[environment].id,
    );
    assert(
      ownDelivery?.data?.environment === environment,
      `The ${environment} delivery carried data.environment=${ownDelivery?.data?.environment}.`,
    );
  }

  const logsOf = {};
  for (const environment of ['TEST', 'LIVE']) {
    logsOf[environment] = await pollUntil(
      `${environment} delivery log`,
      async () =>
        requestRaw(`/webhooks/${hooks[environment].id}/logs`, { apiKey: keys[environment] }),
      (result) =>
        result.status === 200 &&
        result.body?.logs?.some((log) => log.payload?.data?.id === payments[environment].id),
    );
    const other = environment === 'TEST' ? 'LIVE' : 'TEST';
    assert(
      !logsOf[environment].body.logs.some((log) => log.payload?.data?.id === payments[other].id),
      `The ${environment} destination has a delivery log for the ${other} payment.`,
    );
  }

  step('Environment: a key reaches the other environment destination only as "not found"');
  const missing = await requestRaw(`/webhooks/${randomUUID()}`, { apiKey: keys.TEST });
  assert(missing.status === 404, `A nonexistent webhook answered ${missing.status}, not 404.`);
  const notFoundCode = missing.body?.error?.code ?? missing.body?.code;

  for (const [caller, other] of [
    ['TEST', 'LIVE'],
    ['LIVE', 'TEST'],
  ]) {
    const target = hooks[other].id;
    const otherLogId = logsOf[other].body.logs[0].id;
    const attempts = [
      ['GET', `/webhooks/${target}`],
      [
        'PATCH',
        `/webhooks/${target}`,
        { url: 'https://attacker.example/webhook', isActive: false },
      ],
      ['POST', `/webhooks/${target}/test`],
      ['GET', `/webhooks/${target}/logs`],
      ['GET', `/webhooks/${target}/inbox-events`],
      ['POST', `/webhooks/${target}/logs/${otherLogId}/retry`],
      ['DELETE', `/webhooks/${target}`],
    ];
    for (const [method, path, body] of attempts) {
      const result = await requestRaw(path, { apiKey: keys[caller], method, body });
      const code = result.body?.error?.code ?? result.body?.code;
      assert(
        result.status === 404 && code === notFoundCode,
        `${caller} key ${method} ${path} answered ${result.status} ${JSON.stringify(result.body)}; expected the same 404 (${notFoundCode}) as a nonexistent webhook.`,
      );
    }

    // O destino do outro ambiente segue intacto, visto pela chave dona dele.
    const owned = await requestRaw(`/webhooks/${target}`, { apiKey: keys[other] });
    assert(
      owned.status === 200 &&
        owned.body?.webhook?.url === hooks[other].url &&
        owned.body?.webhook?.isActive === true,
      `The ${other} webhook changed after the ${caller} key tried to touch it: ${JSON.stringify(owned.body)}.`,
    );
  }

  return {
    storeId,
    webhooks: { TEST: hooks.TEST.id, LIVE: hooks.LIVE.id },
    deliveredTo: {
      TEST: paymentIdsDeliveredTo('TEST'),
      LIVE: paymentIdsDeliveredTo('LIVE'),
    },
  };
}

/** Como `requestRaw`, mas pela sessao do dashboard (cookie), que e o que /alerts aceita. */
async function requestRawSession(path, { method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch(apiPath(path), {
      method,
      headers: {
        Accept: 'application/json',
        ...buildCookieHeader(),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    throw new SmokeError(`Could not reach ${apiPath(path)}. ${formatError(error)}`);
  }
  captureCookies(response.headers);
  const text = await response.text();
  return { status: response.status, body: text ? parseJson(text, `${method} ${path}`) : undefined };
}

async function switchSessionEnvironment(environment) {
  const switched = await requestJson('/auth/switch-environment', {
    method: 'POST',
    jwtCookie: true,
    body: JSON.stringify({ environment }),
  });
  assert(
    switched?.environment === environment,
    `Switching the session to ${environment} answered ${JSON.stringify(switched)}.`,
  );
}

/**
 * Cenario 1b: na mesma loja (ja aprovada para LIVE), um alerta TEST e um LIVE.
 *
 * So o lado das rotas. O unico canal de alerta e o Discord, e a politica de URL
 * (`validateDiscordWebhookUrl`, no core) so aceita https num host do Discord:
 * nao da para apontar um alerta para um receiver local sem afrouxar a regra de
 * producao, e isto nao afrouxa. Os alertas assinam `payment.refunded`, que o
 * smoke nunca produz, para que nada saia para o Discord de verdade. A entrega
 * so para alertas do ambiente do evento fica com o teste do core
 * (process-alert-delivery.use-case.spec.ts).
 *
 * /alerts so aceita sessao, entao o ambiente aqui e o da sessao, trocado pelo
 * caminho real (`/auth/switch-environment`).
 */
async function runAlertEnvironmentScenario() {
  step('Alerts: creating a TEST alert in a TEST session and a LIVE alert in a LIVE session');
  const alerts = {};
  for (const environment of ['TEST', 'LIVE']) {
    await switchSessionEnvironment(environment);
    const created = await requestJson('/alerts', {
      method: 'POST',
      jwtCookie: true,
      body: JSON.stringify({
        name: `Isolation ${environment} ${runId}`,
        channel: 'discord',
        discord: {
          webhookUrl: `https://discord.com/api/webhooks/${runId.replace(/\D/g, '')}/smoke-${environment.toLowerCase()}`,
        },
        events: ['payment.refunded'],
      }),
    });
    assert(created?.alert?.id, `Alert creation in a ${environment} session did not return an id.`);
    assert(
      created.alert.environment === environment,
      `Alert created in a ${environment} session came back as ${created.alert.environment}.`,
    );
    alerts[environment] = created.alert;
  }

  // A sessao termina em TEST, como comecou: o cenario seguinte cria lojas e
  // chaves pela sessao.
  for (const [caller, other] of [
    ['LIVE', 'TEST'],
    ['TEST', 'LIVE'],
  ]) {
    await switchSessionEnvironment(caller);

    step(`Alerts: the ${caller} session lists only its own alert`);
    const listed = await requestRawSession('/alerts');
    const ids = listed.body?.alerts?.map((alert) => alert.id) ?? [];
    assert(
      listed.status === 200 && ids.includes(alerts[caller].id) && !ids.includes(alerts[other].id),
      `The ${caller} session listed ${listed.status} ${JSON.stringify(ids)}; expected its own ${alerts[caller].id} and not the ${other} ${alerts[other].id}.`,
    );

    step(`Alerts: the ${caller} session reaches the ${other} alert only as "not found"`);
    const missing = await requestRawSession(`/alerts/${randomUUID()}`);
    assert(missing.status === 404, `A nonexistent alert answered ${missing.status}, not 404.`);
    const notFoundCode = missing.body?.error?.code ?? missing.body?.code;

    const target = alerts[other].id;
    const attempts = [
      ['GET', `/alerts/${target}`],
      [
        'PATCH',
        `/alerts/${target}`,
        {
          discord: { webhookUrl: 'https://discord.com/api/webhooks/1/attacker' },
          events: ['payment.created'],
          isActive: false,
        },
      ],
      ['POST', `/alerts/${target}/test`],
      ['GET', `/alerts/${target}/logs`],
      ['POST', `/alerts/${target}/logs/${randomUUID()}/retry`],
      ['DELETE', `/alerts/${target}`],
    ];
    for (const [method, path, body] of attempts) {
      const result = await requestRawSession(path, { method, body });
      const code = result.body?.error?.code ?? result.body?.code;
      assert(
        result.status === 404 && code === notFoundCode,
        `${caller} session ${method} ${path} answered ${result.status} ${JSON.stringify(result.body)}; expected the same 404 (${notFoundCode}) as a nonexistent alert.`,
      );
    }
  }

  // Cada alerta segue intacto, visto pela sessao dona dele.
  for (const environment of ['LIVE', 'TEST']) {
    await switchSessionEnvironment(environment);
    const owned = await requestRawSession(`/alerts/${alerts[environment].id}`);
    assert(
      owned.status === 200 &&
        owned.body?.alert?.isActive === true &&
        owned.body?.alert?.configPreview?.webhookUrl === alerts[environment].configPreview.webhookUrl &&
        JSON.stringify(owned.body?.alert?.events) === JSON.stringify(['payment.refunded']),
      `The ${environment} alert changed after the other session tried to touch it: ${JSON.stringify(owned.body)}.`,
    );
  }

  return { TEST: alerts.TEST.id, LIVE: alerts.LIVE.id };
}

async function run() {
  step(`Using API ${API_URL}`);
  step(
    `Worker delivery timeout ${DELIVERY_TIMEOUT_MS}ms, concurrency ${DELIVERY_CONCURRENCY}, ${HUNG_EVENT_COUNT} hung events`,
  );

  await startReceivers();
  step(`Receivers up: healthy :${HEALTHY_PORT}, hung :${HUNG_PORT}`);

  step('Creating one merchant');
  await createMerchant();

  // Antes da fila: o cenario de fila enche o worker de proposito, e o de
  // ambiente so precisa de uma entrega de cada lado.
  const environmentResult = await runEnvironmentScenario();
  // Mesma loja, ja aprovada para LIVE pelo cenario acima.
  environmentResult.alerts = await runAlertEnvironmentScenario();

  step('Queue: creating two stores');
  const hungStore = await createStoreWithWebhook('hung', `http://127.0.0.1:${HUNG_PORT}/webhook`);
  const healthyStore = await createStoreWithWebhook(
    'healthy',
    `http://127.0.0.1:${HEALTHY_PORT}/webhook`,
  );

  step(`Filling the queue with ${HUNG_EVENT_COUNT} events for the hung destination`);
  for (let index = 0; index < HUNG_EVENT_COUNT; index += 1) {
    await createPayment(hungStore, index);
  }

  step('Creating the single event for the healthy destination');
  const startedAt = Date.now();
  await createPayment(healthyStore, 0);

  // Sem breaker, o evento saudavel espera todas as rodadas de timeout que os
  // eventos pendurados consomem antes dele. Com breaker, espera uma rodada.
  const roundsWithoutBreaker = Math.ceil(HUNG_EVENT_COUNT / DELIVERY_CONCURRENCY);
  const worstCaseMs = roundsWithoutBreaker * DELIVERY_TIMEOUT_MS;
  // Uma rodada de timeout (a que abre o circuito) mais folga de dispatcher.
  const budgetMs = DELIVERY_TIMEOUT_MS * 2 + DISPATCH_INTERVAL_MS * 3;
  assert(
    budgetMs < worstCaseMs,
    `Smoke is not discriminating: budget ${budgetMs}ms is not below the no-breaker worst case ${worstCaseMs}ms. Raise HOCKPAY_SMOKE_HUNG_EVENTS.`,
  );

  step(`Waiting for the healthy delivery (budget ${budgetMs}ms, no-breaker worst case ${worstCaseMs}ms)`);
  await pollUntil(
    'Healthy destination delivery',
    async () => healthyDeliveries[0],
    (delivery) => Boolean(delivery),
  );

  const elapsedMs = healthyDeliveries[0].at - startedAt;
  assert(
    elapsedMs <= budgetMs,
    `Healthy destination waited ${elapsedMs}ms behind a hung one; budget is ${budgetMs}ms. A stuck destination is still blocking the queue.`,
  );

  step('Checking the hung destination tripped its circuit');
  const hooks = await pollUntil(
    'Hung destination circuit open',
    async () => requestJson('/webhooks', { headers: { Authorization: `Bearer ${hungStore.apiKey}` } }),
    (result) =>
      result?.webhooks?.some(
        (hook) => hook.id === hungStore.webhookId && hook.circuit?.state === 'open',
      ),
  );
  const hungHook = hooks.webhooks.find((hook) => hook.id === hungStore.webhookId);

  step('Smoke flow completed');
  console.log(
    JSON.stringify(
      {
        ok: true,
        apiUrl: API_URL,
        hungEvents: HUNG_EVENT_COUNT,
        deliveryTimeoutMs: DELIVERY_TIMEOUT_MS,
        healthyDeliveryMs: elapsedMs,
        budgetMs,
        noBreakerWorstCaseMs: worstCaseMs,
        hungCircuit: hungHook.circuit,
        environment: environmentResult,
      },
      null,
      2,
    ),
  );
}

try {
  await run();
} catch (error) {
  console.error(`[smoke:webhook-isolation] FAILED: ${formatError(error)}`);
  process.exitCode = 1;
} finally {
  await stopReceivers().catch((error) => {
    console.error(`[smoke:webhook-isolation] Failed to close receivers: ${formatError(error)}`);
    process.exitCode = 1;
  });
}
