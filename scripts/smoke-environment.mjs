import { spawn } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * O seletor de ambiente do dashboard, ponta a ponta, contra a API e o banco de
 * verdade.
 *
 * A sessao do lojista carrega o ambiente (`Merchant.currentEnvironment`, com a
 * copia no token), e todo o resto do dashboard -- saldo, extrato, pagamentos,
 * visao geral, webhooks, alertas, saques, estornos -- le e escreve no ledger
 * desse ambiente. Os specs cobrem cada pedaco com repositorio em memoria; este
 * smoke e o unico lugar que troca de ambiente pela rota de verdade e confere o
 * que a sessao seguinte enxerga e move.
 *
 * Nada aqui escreve direto no banco. A loja e aprovada e suspensa pela mesa, e
 * o unico atalho e `operator-create.mjs`, porque a mesa nao tem cadastro
 * publico.
 *
 * Os valores esperados sao literais tirados dos dados que o proprio smoke cria:
 * a linha do Pix na condicao default da loja e 1,19%, sem taxa fixa, entao
 * 20.000 pagam 238 de taxa, e nao "o que a FeePolicy disser".
 */

const API_URL = process.env.HOCKPAY_API_URL ?? 'http://localhost:3000/api/v1';
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const runId = `${Date.now()}-${randomInt(1000, 9999)}`;
let assertions = 0;

class SmokeError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SmokeError';
  }
}

function step(message) {
  console.log(`[smoke:environment] ${message}`);
}

function check(condition, message) {
  assertions += 1;
  if (!condition) {
    throw new SmokeError(message);
  }
}

function formatError(error) {
  return error instanceof Error ? error.message : String(error);
}

function errorCode(response) {
  return response.body?.error?.code;
}

/** Status e corpo, cortado: o pagamento carrega o QR Code inteiro em base64. */
function describe(response) {
  const body = JSON.stringify(response.body) ?? '';
  return `${response.status} ${body.length > 600 ? `${body.slice(0, 600)}...` : body}`;
}

function buildCpf(seed) {
  const base = String(seed).replace(/\D/g, '').padStart(9, '0').slice(-9);
  const digits = base.split('').map(Number);
  const digit1 = calculateCpfDigit(digits, 10);
  const digit2 = calculateCpfDigit([...digits, digit1], 11);
  return `${base}${digit1}${digit2}`;
}

function calculateCpfDigit(digits, startWeight) {
  const sum = digits.reduce((total, digit, index) => total + digit * (startWeight - index), 0);
  const remainder = sum % 11;
  return remainder < 2 ? 0 : 11 - remainder;
}

function randomPassword() {
  return randomBytes(18).toString('base64url');
}

/**
 * Um cliente HTTP com o proprio pote de cookies. O pote guarda o que a API
 * mandou por ultimo, como um browser: e isso que permite pegar o par antigo
 * antes de uma troca e mostrar o que ele ainda consegue fazer depois dela.
 */
class Client {
  constructor(label, cookies = new Map()) {
    this.label = label;
    this.cookies = new Map(cookies);
  }

  cookieHeader() {
    return [...this.cookies.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  async request(path, { method = 'GET', body, headers = {} } = {}) {
    const cookie = this.cookieHeader();
    let response;
    try {
      response = await fetch(`${API_URL.replace(/\/$/, '')}${path}`, {
        method,
        headers: {
          Accept: 'application/json',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...(cookie ? { Cookie: cookie } : {}),
          ...headers,
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (error) {
      throw new SmokeError(
        `Could not reach ${API_URL}${path}. Is the API up? ${formatError(error)}`,
      );
    }

    for (const setCookie of response.headers.getSetCookie()) {
      const [pair] = setCookie.split(';');
      const separator = pair.indexOf('=');
      if (separator <= 0) continue;
      const name = pair.slice(0, separator).trim();
      const value = pair.slice(separator + 1).trim();
      if (value) this.cookies.set(name, value);
      else this.cookies.delete(name);
    }

    const text = await response.text();
    let parsed;
    try {
      parsed = text ? JSON.parse(text) : undefined;
    } catch {
      parsed = { nonJson: text.slice(0, 200) };
    }
    return { status: response.status, body: parsed, headers: response.headers };
  }

  /** Como `request`, mas so aceita 2xx: e o caminho feliz do setup. */
  async ok(path, options) {
    const response = await this.request(path, options);
    if (response.status < 200 || response.status >= 300) {
      throw new SmokeError(
        `[${this.label}] ${options?.method ?? 'GET'} ${path} failed with ${describe(response)}`,
      );
    }
    return response.body;
  }
}

async function createMerchant(label) {
  const client = new Client(`merchant ${label}`);
  const email = `environment-smoke-${label}-${runId}@hockpay.local`;
  const password = randomPassword();
  const document = buildCpf(`${Date.now()}${randomInt(1000, 9999)}`);

  await client.ok('/merchants', {
    method: 'POST',
    body: { name: `Environment Smoke ${label} ${runId}`, email, password, document },
  });
  await client.ok('/auth/login', { method: 'POST', body: { email, password } });
  if (!client.cookies.has('hockpay_at')) {
    throw new SmokeError('Merchant login did not set the hockpay_at cookie.');
  }

  return { client, email, password, document };
}

/** Cria uma loja do lojista; o hockpay_at novo ja vem escopado nela. */
async function createStore(merchant, label) {
  const slug = `env-${label}-${runId}`.replace(/[^a-z0-9-]/g, '-').slice(0, 50);
  const result = await merchant.client.ok('/stores', {
    method: 'POST',
    body: { name: `Environment ${label} ${runId}`, slug },
  });
  const storeId = result?.store?.id;
  if (!storeId) throw new SmokeError(`Store creation for ${label} did not return an id.`);
  return storeId;
}

async function createApiKey(merchant, environment) {
  const apiKey = await merchant.client.ok('/api-keys', {
    method: 'POST',
    body: { name: `Environment smoke ${environment} ${runId}`, environment },
  });
  if (!apiKey?.plainKey) throw new SmokeError(`API key (${environment}) did not return plainKey.`);
  return apiKey.plainKey;
}

/**
 * Provisiona um operador pelo script do repo, que grava no `DATABASE_URL` --
 * o mesmo banco da stack do smoke.
 */
async function createOperator() {
  const email = `desk-env-${runId}@hockpay.local`;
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
        `Smoke Env Desk ${runId}`,
      ],
      { cwd: REPO_ROOT, env: process.env, stdio: ['pipe', 'pipe', 'pipe'] },
    );
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolvePromise();
      else
        reject(
          new SmokeError(
            `operator-create exited with ${code}: ${output.trim()}. It writes to DATABASE_URL; run this smoke with the stack's database env.`,
          ),
        );
    });
    child.stdin.end(`${password}\n`);
  });

  const client = new Client('operator');
  await client.ok('/operator/auth/login', { method: 'POST', body: { email, password } });
  return client;
}

async function decideLive(desk, storeId, decision) {
  const result = await desk.ok(`/operator/stores/${storeId}/live-status`, {
    method: 'POST',
    body: { decision, reason: `smoke environment ${decision} ${runId}` },
  });
  return result?.store?.liveStatus;
}

async function switchEnvironment(client, environment) {
  return client.request('/auth/switch-environment', { method: 'POST', body: { environment } });
}

/**
 * O ambiente em que a sessao *le*, dito pelo ledger que ela alcanca -- e nao
 * pelo que a sessao diz de si. E o observavel que importa: um token LIVE que
 * le a conta TEST e exatamente o bug que o seletor nao pode ter.
 */
async function ledgerEnvironment(client) {
  const response = await client.request('/accounts/me');
  if (response.status !== 200) {
    throw new SmokeError(`[${client.label}] GET /accounts/me answered ${describe(response)}`);
  }
  return response.body?.account?.environment;
}

/** O ambiente guardado no merchant: a fonte de onde login e refresh copiam. */
async function storedEnvironment(client) {
  const me = await client.ok('/merchants/me');
  return me?.currentEnvironment;
}

// ---------------------------------------------------------------------------
// 1. Troca de ambiente
// ---------------------------------------------------------------------------

async function scenarioSwitch(ctx) {
  const { merchant, otherMerchant, desk, storeId } = ctx;
  const session = merchant.client;

  step('1. Switch: a merchant without a store has nothing to switch');
  const noStore = await switchEnvironment(otherMerchant.client, 'TEST');
  check(
    noStore.status === 403 && errorCode(noStore) === 'NO_CURRENT_STORE',
    `Switch without a current store answered ${describe(noStore)}; expected 403 NO_CURRENT_STORE.`,
  );

  step('1. Switch: the session is born TEST');
  check((await storedEnvironment(session)) === 'TEST', 'A new merchant is not stored in TEST.');
  check(
    (await ledgerEnvironment(session)) === 'TEST',
    'A new session does not read the TEST ledger.',
  );

  step('1. Switch: an environment outside TEST | LIVE is a 400');
  const invalid = await switchEnvironment(session, 'PROD');
  check(invalid.status === 400, `Switch to PROD answered ${describe(invalid)}; expected 400.`);

  step('1. Switch: LIVE is refused while the store is NOT_REQUESTED and PENDING');
  const atBefore = session.cookies.get('hockpay_at');
  const notRequested = await switchEnvironment(session, 'LIVE');
  check(
    notRequested.status === 422 && errorCode(notRequested) === 'STORE_LIVE_NOT_ENABLED',
    `Switch to LIVE on a NOT_REQUESTED store answered ${describe(notRequested)}; expected 422 STORE_LIVE_NOT_ENABLED.`,
  );
  await session.ok(`/stores/${storeId}/live-request`, { method: 'POST' });
  const pending = await switchEnvironment(session, 'LIVE');
  check(
    pending.status === 422 && errorCode(pending) === 'STORE_LIVE_NOT_ENABLED',
    `Switch to LIVE on a PENDING store answered ${describe(pending)}; expected 422 STORE_LIVE_NOT_ENABLED.`,
  );
  check(
    session.cookies.get('hockpay_at') === atBefore,
    'A refused switch reissued the access token.',
  );
  check(
    (await storedEnvironment(session)) === 'TEST' && (await ledgerEnvironment(session)) === 'TEST',
    'A refused switch moved the session out of TEST.',
  );

  step('1. Switch: TEST is never refused, even without LIVE');
  const toTest = await switchEnvironment(session, 'TEST');
  check(
    toTest.status === 200 && toTest.body?.environment === 'TEST',
    `Switch to TEST on a PENDING store answered ${describe(toTest)}; expected 200 TEST.`,
  );

  step('1. Switch: LIVE is refused on a REJECTED store');
  const rejectedStoreId = await createStore(otherMerchant, 'rejected');
  await otherMerchant.client.ok(`/stores/${rejectedStoreId}/live-request`, { method: 'POST' });
  check(
    (await decideLive(desk, rejectedStoreId, 'reject')) === 'REJECTED',
    'The desk did not reject the second store.',
  );
  const rejected = await switchEnvironment(otherMerchant.client, 'LIVE');
  check(
    rejected.status === 422 && errorCode(rejected) === 'STORE_LIVE_NOT_ENABLED',
    `Switch to LIVE on a REJECTED store answered ${describe(rejected)}; expected 422 STORE_LIVE_NOT_ENABLED.`,
  );

  step('1. Switch: after the desk approves, LIVE reissues the pair');
  check((await decideLive(desk, storeId, 'approve')) === 'APPROVED', 'The desk did not approve.');
  const oldPair = new Map(session.cookies);
  const toLive = await switchEnvironment(session, 'LIVE');
  check(
    toLive.status === 200 && toLive.body?.environment === 'LIVE',
    `Switch to LIVE on an APPROVED store answered ${describe(toLive)}; expected 200 LIVE.`,
  );
  check(
    !('accessToken' in (toLive.body ?? {})) && !('refreshToken' in (toLive.body ?? {})),
    `Switch response carried a token in the body: ${JSON.stringify(toLive.body)}.`,
  );

  step('1. Switch: the old refresh token is dead');
  // Primeiro o refresh antigo, e so depois o resto: e a unica coisa que
  // termina a sessao anterior, e o que mais importa nao pode ficar escondido
  // atras de uma checagem de cookie.
  const oldRefresh = new Client('old refresh', [['hockpay_rt', oldPair.get('hockpay_rt')]]);
  const refreshedOld = await oldRefresh.request('/auth/refresh', { method: 'POST' });
  check(
    refreshedOld.status === 401,
    `Refresh with the pre-switch token answered ${describe(refreshedOld)}; expected 401.`,
  );
  check(
    session.cookies.get('hockpay_at') !== oldPair.get('hockpay_at') &&
      session.cookies.has('hockpay_rt') &&
      session.cookies.get('hockpay_rt') !== oldPair.get('hockpay_rt'),
    'Switch to LIVE did not reissue both hockpay_at and hockpay_rt.',
  );
  check(
    (await ledgerEnvironment(session)) === 'LIVE',
    'After the switch the session does not read the LIVE ledger.',
  );
  check(
    (await storedEnvironment(session)) === 'LIVE',
    'The switch reissued a LIVE token but did not persist LIVE on the merchant.',
  );

  step('1. Switch: the old access token lives out its TTL in the old environment');
  // Documentado em CURRENT_STATE ("nada revoga um access token em voo"): o
  // access antigo e um JWT e segue lendo o ambiente que carrega ate expirar.
  // Se isto mudar, mudou de proposito -- e a doc muda junto.
  const oldAccess = new Client('old access', [['hockpay_at', oldPair.get('hockpay_at')]]);
  check(
    (await ledgerEnvironment(oldAccess)) === 'TEST',
    'The pre-switch access token stopped reading TEST; nothing revokes it in flight today.',
  );

  step('1. Switch: refresh keeps LIVE');
  const refreshed = await session.request('/auth/refresh', { method: 'POST' });
  check(
    refreshed.status === 200 && refreshed.body?.environment === 'LIVE',
    `Refresh of a LIVE session answered ${describe(refreshed)}; expected 200 LIVE.`,
  );
  check((await ledgerEnvironment(session)) === 'LIVE', 'After refresh the session left LIVE.');

  step('1. Switch: LIVE survives logout and a new login');
  const logout = await session.request('/auth/logout', { method: 'POST' });
  check(logout.status === 204, `Logout answered ${describe(logout)}.`);
  await session.ok('/auth/login', {
    method: 'POST',
    body: { email: merchant.email, password: merchant.password },
  });
  check(
    (await ledgerEnvironment(session)) === 'LIVE',
    'A new login of a merchant stored in LIVE did not come back in LIVE.',
  );

  step('1. Switch: creating a store and switching store both land in TEST');
  const secondStoreId = await createStore(merchant, 'second');
  check(
    (await storedEnvironment(session)) === 'TEST' && (await ledgerEnvironment(session)) === 'TEST',
    'Creating a store from a LIVE session did not reset it to TEST.',
  );
  await session.ok(`/auth/switch-store/${storeId}`, { method: 'POST' });
  await session.ok('/auth/switch-environment', { method: 'POST', body: { environment: 'LIVE' } });
  const toSecond = await session.request(`/auth/switch-store/${secondStoreId}`, { method: 'POST' });
  check(
    toSecond.status === 200 && (await ledgerEnvironment(session)) === 'TEST',
    `Switching from a LIVE session to the second store answered ${describe(toSecond)} and did not land in TEST.`,
  );

  // O cenario seguinte comeca na loja principal, em TEST.
  await session.ok(`/auth/switch-store/${storeId}`, { method: 'POST' });
  check(
    (await ledgerEnvironment(session)) === 'TEST',
    'Coming back to the main store did not stay in TEST.',
  );
}

// ---------------------------------------------------------------------------
// 2. Leituras seguem a sessao
// ---------------------------------------------------------------------------

/** O pedido de uma cobranca, para mandar por key ou pela sessao. */
function chargeRequest(label, amount, headers = {}) {
  return {
    method: 'POST',
    headers: { 'Idempotency-Key': `env-${label}-${runId}`, ...headers },
    body: {
      amount,
      description: `Environment smoke ${label}`,
      customer: {
        name: `Environment Payer ${label}`,
        email: `env-payer-${label}-${runId}@hockpay.local`,
        document: buildCpf(`${randomInt(100000, 999999)}${randomInt(100, 999)}`),
      },
    },
  };
}

/** Cobranca pela API key; o ambiente e o da key, nao o da sessao. */
async function charge(apiKey, label, amount) {
  const response = await new Client(`charge ${label}`).request(
    '/payments',
    chargeRequest(label, amount, { Authorization: `Bearer ${apiKey}` }),
  );
  if (response.status !== 201) {
    throw new SmokeError(`Charge ${label} answered ${describe(response)}`);
  }
  return response.body.payment.id;
}

async function simulate(apiKey, paymentId, action) {
  await new Client('simulate').ok(`/dev/simulate/${paymentId}/${action}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
  });
}

async function createWebhook(apiKey, environment) {
  const created = await new Client(`webhook ${environment}`).ok('/webhooks', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: { url: `http://127.0.0.1:9/${environment.toLowerCase()}`, events: ['payment.created'] },
  });
  if (!created?.id) throw new SmokeError(`Webhook (${environment}) did not return an id.`);
  return created.id;
}

/** /alerts so aceita sessao: o alerta nasce no ambiente da sessao. */
async function createAlert(session, environment) {
  const created = await session.ok('/alerts', {
    method: 'POST',
    body: {
      name: `Environment ${environment} ${runId}`,
      channel: 'discord',
      discord: {
        webhookUrl: `https://discord.com/api/webhooks/${runId.replace(/\D/g, '')}/env-${environment.toLowerCase()}`,
      },
      // Evento que o smoke nunca produz: nada sai para o Discord de verdade.
      events: ['payment.refunded'],
    },
  });
  if (created?.alert?.environment !== environment) {
    throw new SmokeError(
      `Alert created in a ${environment} session came back as ${JSON.stringify(created?.alert)}.`,
    );
  }
  return created.alert.id;
}

function sameSet(actual, expected) {
  return (
    actual.length === expected.length &&
    [...actual].sort().join(',') === [...expected].sort().join(',')
  );
}

function balanceOf(account) {
  return { available: account?.available, pending: account?.pending, blocked: account?.blocked };
}

function sameBalance(actual, expected) {
  return (
    actual.available === expected.available &&
    actual.pending === expected.pending &&
    actual.blocked === expected.blocked
  );
}

/**
 * Le pela sessao tudo o que o dashboard mostra e compara com o que este smoke
 * criou naquele ambiente -- e so naquele.
 */
async function checkSessionView(session, environment, expected) {
  const tag = `${environment} session`;

  const { account } = await session.ok('/accounts/me');
  check(
    account?.environment === environment && sameBalance(balanceOf(account), expected.balance),
    `${tag}: /accounts/me is ${JSON.stringify(account)}; expected ${environment} ${JSON.stringify(expected.balance)}.`,
  );

  const statement = await session.ok('/transactions?limit=100');
  const lines = statement.data.map((line) => `${line.type}:${line.referenceId}`);
  check(
    sameSet(lines, expected.statement),
    `${tag}: /transactions is ${JSON.stringify(lines)}; expected ${JSON.stringify(expected.statement)}.`,
  );

  const payments = await session.ok('/payments?limit=100');
  const paymentIds = payments.payments.map((payment) => payment.id);
  check(
    sameSet(paymentIds, expected.payments) &&
      payments.payments.every((payment) => payment.environment === environment),
    `${tag}: /payments is ${JSON.stringify(payments.payments.map((p) => [p.id, p.environment]))}; expected ${JSON.stringify(expected.payments)}.`,
  );

  const overview = await session.ok('/dashboard/overview');
  const { performance, conversion, attention, integrationsHealth } = overview;
  check(
    sameBalance(overview.balance, expected.balance),
    `${tag}: overview balance is ${JSON.stringify(overview.balance)}; expected ${JSON.stringify(expected.balance)}.`,
  );
  check(
    performance.grossVolume === expected.performance.grossVolume &&
      performance.netVolume === expected.performance.netVolume &&
      performance.feeVolume === expected.performance.feeVolume &&
      performance.salesCount === expected.performance.salesCount,
    `${tag}: overview performance is ${JSON.stringify(performance)}; expected ${JSON.stringify(expected.performance)}.`,
  );
  check(
    conversion.paymentAttempts === expected.payments.length &&
      conversion.approvedPayments === expected.approvedPayments &&
      attention.pendingPayments === expected.pendingPayments,
    `${tag}: overview conversion ${JSON.stringify(conversion)} / attention ${JSON.stringify(attention)}; expected ${expected.payments.length} attempts, ${expected.approvedPayments} approved, ${expected.pendingPayments} pending.`,
  );
  check(
    integrationsHealth.environment === environment &&
      integrationsHealth.activeWebhooks === 1 &&
      integrationsHealth.activeAlerts === 1,
    `${tag}: overview integrationsHealth is ${JSON.stringify(integrationsHealth)}; expected ${environment} with 1 webhook and 1 alert.`,
  );
  check(
    sameSet(
      overview.recentPayments.map((payment) => payment.id),
      expected.payments,
    ),
    `${tag}: overview recentPayments are ${JSON.stringify(overview.recentPayments.map((p) => p.id))}; expected ${JSON.stringify(expected.payments)}.`,
  );

  const webhooks = await session.ok('/webhooks');
  const webhookIds = webhooks.webhooks.map((hook) => hook.id);
  check(
    sameSet(webhookIds, [expected.webhook]),
    `${tag}: /webhooks is ${JSON.stringify(webhookIds)}; expected only ${expected.webhook}.`,
  );

  const alerts = await session.ok('/alerts');
  const alertIds = alerts.alerts.map((alert) => alert.id);
  check(
    sameSet(alertIds, [expected.alert]),
    `${tag}: /alerts is ${JSON.stringify(alertIds)}; expected only ${expected.alert}.`,
  );
}

async function scenarioReads(ctx) {
  const { merchant } = ctx;
  const session = merchant.client;

  step('2. Reads: fund both ledgers through their own keys');
  ctx.testKey = await createApiKey(merchant, 'TEST');
  ctx.liveKey = await createApiKey(merchant, 'LIVE');
  const { testKey, liveKey } = ctx;
  // Linha do Pix na condicao default da loja, 1,19% sem taxa fixa:
  //   TEST  T1 20.000 -> taxa 238, liquido 19.762, confirmado e liberado
  //         T2  5.000 -> taxa  60, liquido  4.940, so confirmado
  //   LIVE  L1 10.000 -> taxa 119, liquido  9.881, confirmado e liberado
  //         L2  3.000 -> taxa  36, liquido  2.964, so confirmado
  //         L3  8.000 -> fica PENDING, nao toca o ledger
  const pay = {
    T1: await charge(testKey, 't1', 20000),
    T2: await charge(testKey, 't2', 5000),
    L1: await charge(liveKey, 'l1', 10000),
    L2: await charge(liveKey, 'l2', 3000),
    L3: await charge(liveKey, 'l3', 8000),
  };
  await simulate(testKey, pay.T1, 'confirm');
  await simulate(testKey, pay.T1, 'release');
  await simulate(testKey, pay.T2, 'confirm');
  await simulate(liveKey, pay.L1, 'confirm');
  await simulate(liveKey, pay.L1, 'release');
  await simulate(liveKey, pay.L2, 'confirm');
  ctx.pay = pay;

  step('2. Reads: one webhook per key, one alert per session');
  const webhook = {
    TEST: await createWebhook(testKey, 'TEST'),
    LIVE: await createWebhook(liveKey, 'LIVE'),
  };
  const alert = { TEST: await createAlert(session, 'TEST') };
  await session.ok('/auth/switch-environment', { method: 'POST', body: { environment: 'LIVE' } });
  alert.LIVE = await createAlert(session, 'LIVE');

  ctx.expected = {
    TEST: {
      balance: { available: 19762, pending: 4940, blocked: 0 },
      statement: [
        `PAYMENT_RECEIVED:${pay.T1}`,
        `PAYMENT_RELEASED:${pay.T1}`,
        `PAYMENT_RECEIVED:${pay.T2}`,
      ],
      payments: [pay.T1, pay.T2],
      approvedPayments: 2,
      pendingPayments: 0,
      // 20.000 + 5.000 brutos; 238 + 60 de taxa; 19.762 + 4.940 liquidos.
      performance: { grossVolume: 25000, netVolume: 24702, feeVolume: 298, salesCount: 2 },
      webhook: webhook.TEST,
      alert: alert.TEST,
    },
    LIVE: {
      balance: { available: 9881, pending: 2964, blocked: 0 },
      statement: [
        `PAYMENT_RECEIVED:${pay.L1}`,
        `PAYMENT_RELEASED:${pay.L1}`,
        `PAYMENT_RECEIVED:${pay.L2}`,
      ],
      payments: [pay.L1, pay.L2, pay.L3],
      approvedPayments: 2,
      pendingPayments: 1,
      // 10.000 + 3.000 brutos; 119 + 36 de taxa; 9.881 + 2.964 liquidos.
      performance: { grossVolume: 13000, netVolume: 12845, feeVolume: 155, salesCount: 2 },
      webhook: webhook.LIVE,
      alert: alert.LIVE,
    },
  };

  step('2. Reads: the LIVE session sees only LIVE');
  await checkSessionView(session, 'LIVE', ctx.expected.LIVE);

  step('2. Reads: switching to TEST swaps everything the dashboard shows');
  await session.ok('/auth/switch-environment', { method: 'POST', body: { environment: 'TEST' } });
  await checkSessionView(session, 'TEST', ctx.expected.TEST);

  step('2. Reads: and back to LIVE, the same LIVE as before');
  await session.ok('/auth/switch-environment', { method: 'POST', body: { environment: 'LIVE' } });
  await checkSessionView(session, 'LIVE', ctx.expected.LIVE);
}

// ---------------------------------------------------------------------------
// 3. Escritas seguem a sessao
// ---------------------------------------------------------------------------

/**
 * O saldo de um ambiente lido pela mesa, que escolhe o ambiente por consulta
 * e nao por sessao: da para olhar o outro ledger sem mexer na sessao que esta
 * sendo provada.
 */
async function deskBalance(ctx, environment) {
  const { account } = await ctx.desk.ok(
    `/operator/stores/${ctx.storeId}/account?environment=${environment}`,
  );
  return balanceOf(account);
}

async function checkDeskBalance(ctx, environment, expected, context) {
  const actual = await deskBalance(ctx, environment);
  check(
    sameBalance(actual, expected),
    `${context}: the ${environment} ledger is ${JSON.stringify(actual)}; expected ${JSON.stringify(expected)}.`,
  );
}

function checkDestinationUsage(destinations, id, expected, context) {
  const destination = Array.isArray(destinations)
    ? destinations.find((item) => item.id === id)
    : undefined;
  const actual = destination && {
    hasWithdrawals: destination.hasWithdrawals,
    withdrawalCount: destination.withdrawalCount,
    activeWithdrawalCount: destination.activeWithdrawalCount,
  };
  check(
    JSON.stringify(actual) === JSON.stringify(expected),
    `${context}: the Pix destination reads ${JSON.stringify(actual)}; expected ${JSON.stringify(expected)}.`,
  );
}

async function checkSessionBalance(session, environment, expected, context) {
  const { account } = await session.ok('/accounts/me');
  check(
    account?.environment === environment && sameBalance(balanceOf(account), expected),
    `${context}: the session reads ${JSON.stringify(account)}; expected ${environment} ${JSON.stringify(expected)}.`,
  );
}

async function withdraw(session, bankAccountId, amount, idempotencyKey) {
  return session.request('/withdrawals', {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
    body: { bankAccountId, amount },
  });
}

async function refund(session, paymentId, amount, idempotencyKey) {
  return session.request('/refunds', {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
    body: { paymentId, amount, reason: `smoke environment ${runId}` },
  });
}

async function scenarioWrites(ctx) {
  const { merchant, pay } = ctx;
  const session = merchant.client;

  step('3. Writes: a Pix destination registered in a LIVE session is store-wide');
  const bankAccount = await session.ok('/bank-accounts', {
    method: 'POST',
    body: {
      pixKey: merchant.document,
      pixKeyType: 'CPF',
      holderName: `Environment Smoke main ${runId}`,
      holderDocument: merchant.document,
      isDefault: true,
    },
  });
  check(
    bankAccount?.isVerified === true,
    `Bank account is not verified: ${JSON.stringify(bankAccount)}`,
  );
  ctx.bankAccountId = bankAccount.id;

  step('3. Writes: a LIVE withdrawal reserves from LIVE and leaves TEST alone');
  // O mesmo Idempotency-Key e o mesmo corpo vao ser usados de novo em TEST: a
  // reserva e por chave + loja + ambiente, entao la tem que nascer outro saque.
  const sharedKey = `env-wd-${runId}`;
  const liveWithdrawal = await withdraw(session, bankAccount.id, 5000, sharedKey);
  // 5.000 com a tarifa fixa de 1,99: liquido 4.801.
  check(
    liveWithdrawal.status === 201 &&
      liveWithdrawal.body?.withdrawal?.environment === 'LIVE' &&
      liveWithdrawal.body.withdrawal.amount === 5000 &&
      liveWithdrawal.body.withdrawal.netAmount === 4801,
    `LIVE withdrawal answered ${describe(liveWithdrawal)}; expected 201 LIVE 5000 net 4801.`,
  );
  ctx.liveWithdrawalId = liveWithdrawal.body.withdrawal.id;
  // LIVE: 9.881 disponiveis - 5.000 = 4.881, 5.000 bloqueados.
  await checkSessionBalance(
    session,
    'LIVE',
    { available: 4881, pending: 2964, blocked: 5000 },
    'After the LIVE withdrawal',
  );
  await checkDeskBalance(ctx, 'TEST', ctx.expected.TEST.balance, 'After the LIVE withdrawal');

  step('3. Writes: a LIVE refund takes from LIVE pending and leaves TEST alone');
  const liveRefund = await refund(session, pay.L2, 3000, `env-rf-l2-${runId}`);
  // Estorno total de L2: a taxa de 36 volta inteira, saem 2.964 do pendente.
  check(
    liveRefund.status === 201 &&
      liveRefund.body?.refund?.feeRefunded === 36 &&
      liveRefund.body?.payment?.status === 'REFUNDED',
    `LIVE refund of L2 answered ${describe(liveRefund)}; expected 201, fee 36 refunded, REFUNDED.`,
  );
  ctx.liveRefundId = liveRefund.body.refund.id;
  await checkSessionBalance(
    session,
    'LIVE',
    { available: 4881, pending: 0, blocked: 5000 },
    'After the LIVE refund',
  );
  await checkDeskBalance(ctx, 'TEST', ctx.expected.TEST.balance, 'After the LIVE refund');

  step('3. Writes: the same Idempotency-Key in a TEST session is a new TEST withdrawal');
  await session.ok('/auth/switch-environment', { method: 'POST', body: { environment: 'TEST' } });
  const destinations = await session.ok('/bank-accounts');
  check(
    Array.isArray(destinations) && destinations.some((item) => item.id === bankAccount.id),
    `The TEST session does not list the Pix destination registered in LIVE: ${JSON.stringify(destinations)}.`,
  );

  step('3. Writes: the destination counts the session withdrawals, but a LIVE one still pins it');
  // O destino tem so o saque LIVE em andamento. A sessao TEST conta zero, como
  // a lista de saques dela; o bloqueio de exclusao continua valendo, porque o
  // destino e da loja.
  checkDestinationUsage(
    destinations,
    bankAccount.id,
    { hasWithdrawals: true, withdrawalCount: 0, activeWithdrawalCount: 0 },
    'TEST session before any TEST withdrawal',
  );
  const pinned = await session.request(`/bank-accounts/${bankAccount.id}`, { method: 'DELETE' });
  check(
    pinned.status === 409 && errorCode(pinned) === 'BANK_ACCOUNT_IN_USE',
    `TEST session deleting the destination used by a LIVE withdrawal answered ${describe(pinned)}; expected 409 BANK_ACCOUNT_IN_USE.`,
  );
  const testWithdrawal = await withdraw(session, bankAccount.id, 5000, sharedKey);
  check(
    testWithdrawal.status === 201 &&
      testWithdrawal.headers.get('x-idempotency-replayed') === 'false' &&
      testWithdrawal.body?.withdrawal?.environment === 'TEST' &&
      testWithdrawal.body.withdrawal.id !== ctx.liveWithdrawalId,
    `TEST withdrawal with the Idempotency-Key already used in LIVE answered ${describe(testWithdrawal)} (replayed ${testWithdrawal.headers.get('x-idempotency-replayed')}); expected a new TEST withdrawal.`,
  );
  ctx.testWithdrawalId = testWithdrawal.body.withdrawal.id;
  checkDestinationUsage(
    await session.ok('/bank-accounts'),
    bankAccount.id,
    { hasWithdrawals: true, withdrawalCount: 1, activeWithdrawalCount: 1 },
    'TEST session after the TEST withdrawal',
  );
  const { bankAccounts: deskDestinations } = await ctx.desk.ok(
    `/operator/stores/${ctx.storeId}/bank-accounts`,
  );
  checkDestinationUsage(
    deskDestinations,
    bankAccount.id,
    { hasWithdrawals: true, withdrawalCount: 2, activeWithdrawalCount: 2 },
    'The desk, which counts the whole store',
  );
  // TEST: 19.762 - 5.000 = 14.762 disponiveis.
  await checkSessionBalance(
    session,
    'TEST',
    { available: 14762, pending: 4940, blocked: 5000 },
    'After the TEST withdrawal',
  );

  step('3. Writes: a TEST refund takes from TEST pending');
  const testRefund = await refund(session, pay.T2, 5000, `env-rf-t2-${runId}`);
  check(
    testRefund.status === 201 && testRefund.body?.refund?.feeRefunded === 60,
    `TEST refund of T2 answered ${describe(testRefund)}; expected 201, fee 60 refunded.`,
  );
  ctx.testRefundId = testRefund.body.refund.id;
  ctx.balance = {
    TEST: { available: 14762, pending: 0, blocked: 5000 },
    LIVE: { available: 4881, pending: 0, blocked: 5000 },
  };
  await checkSessionBalance(session, 'TEST', ctx.balance.TEST, 'After the TEST refund');
  await checkDeskBalance(ctx, 'LIVE', ctx.balance.LIVE, 'After the TEST withdrawal and refund');

  step('3. Writes: each session lists and opens only its own withdrawals and movements');
  const testList = await session.ok('/withdrawals');
  check(
    sameSet(
      testList.withdrawals.map((item) => item.id),
      [ctx.testWithdrawalId],
    ),
    `TEST session lists withdrawals ${JSON.stringify(testList.withdrawals.map((item) => item.id))}; expected only ${ctx.testWithdrawalId}.`,
  );
  const foreign = await session.request(`/withdrawals/${ctx.liveWithdrawalId}`);
  check(
    foreign.status === 404 && errorCode(foreign) === 'WITHDRAWAL_NOT_FOUND',
    `TEST session opening the LIVE withdrawal answered ${describe(foreign)}; expected 404 WITHDRAWAL_NOT_FOUND.`,
  );
  const testStatement = await session.ok('/transactions?limit=100');
  const testLines = testStatement.data.map((line) => `${line.type}:${line.referenceId}`);
  check(
    sameSet(testLines, [
      ...ctx.expected.TEST.statement,
      `WITHDRAWAL_RESERVED:${ctx.testWithdrawalId}`,
      `REFUND_DEDUCTED:${ctx.testRefundId}`,
    ]),
    `TEST statement after the writes is ${JSON.stringify(testLines)}.`,
  );

  await session.ok('/auth/switch-environment', { method: 'POST', body: { environment: 'LIVE' } });
  const liveList = await session.ok('/withdrawals');
  check(
    sameSet(
      liveList.withdrawals.map((item) => item.id),
      [ctx.liveWithdrawalId],
    ),
    `LIVE session lists withdrawals ${JSON.stringify(liveList.withdrawals.map((item) => item.id))}; expected only ${ctx.liveWithdrawalId}.`,
  );
  const liveStatement = await session.ok('/transactions?limit=100');
  const liveLines = liveStatement.data.map((line) => `${line.type}:${line.referenceId}`);
  check(
    sameSet(liveLines, [
      ...ctx.expected.LIVE.statement,
      `WITHDRAWAL_RESERVED:${ctx.liveWithdrawalId}`,
      `REFUND_DEDUCTED:${ctx.liveRefundId}`,
    ]),
    `LIVE statement after the writes is ${JSON.stringify(liveLines)}.`,
  );
}

// ---------------------------------------------------------------------------
// 4. Fronteira
// ---------------------------------------------------------------------------

function checkRefused(response, status, code, context) {
  check(
    response.status === status && errorCode(response) === code,
    `${context} answered ${describe(response)}; expected ${status} ${code}.`,
  );
}

async function checkBothLedgersUnchanged(ctx, context) {
  await checkDeskBalance(ctx, 'TEST', ctx.balance.TEST, context);
  await checkDeskBalance(ctx, 'LIVE', ctx.balance.LIVE, context);
}

async function scenarioBoundary(ctx) {
  const { merchant, desk, storeId, pay } = ctx;
  const session = merchant.client;
  const NOT_ALLOWED = 'LIVE_ENVIRONMENT_NOT_ALLOWED';
  const NOT_ENABLED = 'STORE_LIVE_NOT_ENABLED';

  step('4. Boundary: a LIVE session does not act on TEST aggregates');
  checkRefused(
    await refund(session, pay.T1, 1000, `env-rf-cross-t1-${runId}`),
    422,
    NOT_ALLOWED,
    'LIVE session refunding the TEST payment T1',
  );
  checkRefused(
    await session.request(`/dev/withdrawals/${ctx.testWithdrawalId}/complete`, { method: 'POST' }),
    422,
    NOT_ALLOWED,
    'LIVE session completing the TEST withdrawal',
  );
  checkRefused(
    await session.request(`/payments/${pay.T1}`),
    404,
    'PAYMENT_NOT_FOUND',
    'LIVE session opening the TEST payment T1',
  );
  await checkBothLedgersUnchanged(ctx, 'After the LIVE session reached into TEST');

  step('4. Boundary: a TEST session does not act on LIVE aggregates');
  await session.ok('/auth/switch-environment', { method: 'POST', body: { environment: 'TEST' } });
  checkRefused(
    await refund(session, pay.L1, 1000, `env-rf-cross-l1-${runId}`),
    422,
    NOT_ALLOWED,
    'TEST session refunding the LIVE payment L1',
  );
  checkRefused(
    await session.request(`/dev/simulate/${pay.L3}/confirm`, { method: 'POST' }),
    422,
    NOT_ALLOWED,
    'TEST session confirming the LIVE payment L3',
  );
  checkRefused(
    await session.request(`/dev/withdrawals/${ctx.liveWithdrawalId}/complete`, { method: 'POST' }),
    422,
    NOT_ALLOWED,
    'TEST session completing the LIVE withdrawal',
  );
  checkRefused(
    await session.request(`/payments/${pay.L1}`),
    404,
    'PAYMENT_NOT_FOUND',
    'TEST session opening the LIVE payment L1',
  );
  await checkBothLedgersUnchanged(ctx, 'After the TEST session reached into LIVE');

  step('4. Suspension: the LIVE session keeps reading LIVE until its token expires');
  await session.ok('/auth/switch-environment', { method: 'POST', body: { environment: 'LIVE' } });
  check((await decideLive(desk, storeId, 'suspend')) === 'SUSPENDED', 'The desk did not suspend.');
  // CURRENT_STATE: suspender nao revoga a sessao; quem rebaixa e o proximo
  // login ou refresh. Ate la o token LIVE segue lendo.
  await checkSessionBalance(
    session,
    'LIVE',
    ctx.balance.LIVE,
    'LIVE session right after the suspension',
  );

  step('4. Suspension: every path that moves LIVE money rereads the store and refuses');
  checkRefused(
    await withdraw(session, ctx.bankAccountId, 1000, `env-wd-suspended-${runId}`),
    422,
    NOT_ENABLED,
    'Suspended LIVE session withdrawing',
  );
  checkRefused(
    await refund(session, pay.L1, 1000, `env-rf-suspended-${runId}`),
    422,
    NOT_ENABLED,
    'Suspended LIVE session refunding L1',
  );
  checkRefused(
    await session.request(`/dev/withdrawals/${ctx.liveWithdrawalId}/complete`, { method: 'POST' }),
    422,
    NOT_ENABLED,
    'Suspended LIVE session completing its withdrawal',
  );
  checkRefused(
    await session.request(`/dev/simulate/${pay.L3}/confirm`, { method: 'POST' }),
    422,
    NOT_ENABLED,
    'Suspended LIVE session confirming L3',
  );
  checkRefused(
    await session.request('/payments', chargeRequest('session-suspended', 1000)),
    422,
    NOT_ENABLED,
    'Suspended LIVE session charging',
  );
  await checkBothLedgersUnchanged(ctx, 'After the suspended LIVE session tried to move money');

  step('4. Suspension: LIVE cannot be selected again, and refresh demotes to TEST');
  checkRefused(
    await switchEnvironment(session, 'LIVE'),
    422,
    NOT_ENABLED,
    'Switch to LIVE on a SUSPENDED store',
  );
  const refreshed = await session.request('/auth/refresh', { method: 'POST' });
  check(
    refreshed.status === 200 && refreshed.body?.environment === 'TEST',
    `Refresh after the suspension answered ${describe(refreshed)}; expected 200 TEST, not a failure.`,
  );
  check(
    (await ledgerEnvironment(session)) === 'TEST',
    'After the demoting refresh the session still reads LIVE.',
  );
  check(
    (await storedEnvironment(session)) === 'TEST',
    'The refresh demoted the token but did not persist TEST on the merchant.',
  );

  step('4. Suspension: TEST keeps moving money');
  const testRefund = await refund(session, pay.T1, 4000, `env-rf-t1-${runId}`);
  // 4.000 de 20.000 sao 20% da taxa de 238 = 48; saem 3.952 do disponivel.
  check(
    testRefund.status === 201 && testRefund.body?.refund?.feeRefunded === 48,
    `TEST refund on a suspended store answered ${describe(testRefund)}; expected 201, fee 48 refunded.`,
  );
  await checkSessionBalance(
    session,
    'TEST',
    { available: 10810, pending: 0, blocked: 5000 },
    'After the TEST refund on a suspended store',
  );
  await checkDeskBalance(
    ctx,
    'LIVE',
    ctx.balance.LIVE,
    'After the TEST refund on a suspended store',
  );
}

async function run() {
  const startedAt = Date.now();
  step(`Using API ${API_URL}`);

  const merchant = await createMerchant('main');
  const storeId = await createStore(merchant, 'main');
  const otherMerchant = await createMerchant('other');
  const desk = await createOperator();

  const ctx = { merchant, otherMerchant, desk, storeId };

  await scenarioSwitch(ctx);
  await scenarioReads(ctx);
  await scenarioWrites(ctx);
  await scenarioBoundary(ctx);

  step(`Smoke flow completed: ${assertions} assertions in ${Date.now() - startedAt}ms`);
}

try {
  await run();
} catch (error) {
  console.error(`[smoke:environment] FAILED after ${assertions} assertions: ${formatError(error)}`);
  process.exitCode = 1;
}
