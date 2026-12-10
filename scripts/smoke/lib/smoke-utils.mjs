import { spawn } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { createServer } from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

export class SmokeError extends Error {
  constructor(message, details) {
    super(message);
    this.name = 'SmokeError';
    this.details = details;
  }
}

export function randomRunId() {
  return `${Date.now()}-${randomInt(1000, 9999)}`;
}

export function readEnvInt(name, fallback, minimum = 1) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;

  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < minimum) {
    throw new SmokeError(`${name} must be an integer >= ${minimum}. Received: ${raw}`);
  }

  return parsed;
}

export function assert(condition, message, details) {
  if (!condition) {
    throw new SmokeError(message, details);
  }
}

export function formatError(error) {
  return error instanceof Error ? error.message : String(error);
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function pollUntil(label, read, isReady, options = {}) {
  const timeoutMs = options.timeoutMs ?? 30000;
  const intervalMs = options.intervalMs ?? 500;
  const deadline = Date.now() + timeoutMs;
  let lastValue;

  while (Date.now() < deadline) {
    lastValue = await read();
    if (isReady(lastValue)) {
      return lastValue;
    }
    await sleep(intervalMs);
  }

  throw new SmokeError(
    `${label} was not observed within ${timeoutMs}ms. Last value: ${JSON.stringify(lastValue)}`,
  );
}

export function createCookieJar() {
  const cookies = new Map();

  return {
    has(name) {
      return cookies.has(name);
    },
    header() {
      const cookie = [...cookies.entries()]
        .map(([name, value]) => `${name}=${value}`)
        .join('; ');
      return cookie ? { Cookie: cookie } : {};
    },
    capture(headers) {
      for (const setCookie of getSetCookieHeaders(headers)) {
        const [cookiePair] = setCookie.split(';');
        const separatorIndex = cookiePair.indexOf('=');
        if (separatorIndex <= 0) continue;

        const name = cookiePair.slice(0, separatorIndex).trim();
        const value = cookiePair.slice(separatorIndex + 1).trim();
        if (value) cookies.set(name, value);
        else cookies.delete(name);
      }
    },
  };
}

export function createApiClient(baseUrl, options = {}) {
  const cookieJar = options.cookieJar ?? createCookieJar();
  const timeoutMs = options.timeoutMs ?? 30000;

  function path(pathname) {
    return `${baseUrl.replace(/\/$/, '')}${pathname}`;
  }

  async function requestJson(pathname, requestOptions = {}) {
    const {
      jwtCookie = false,
      body,
      headers: optionHeaders,
      timeoutMs: requestTimeoutMs = timeoutMs,
      ...fetchOptions
    } = requestOptions;
    const method = fetchOptions.method ?? 'GET';
    const headers = {
      Accept: 'application/json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(jwtCookie ? cookieJar.header() : {}),
      ...optionHeaders,
    };
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), requestTimeoutMs);

    let response;
    try {
      response = await fetch(path(pathname), {
        ...fetchOptions,
        body,
        headers,
        signal: controller.signal,
      });
    } catch (error) {
      throw new SmokeError(
        `Could not reach ${method} ${path(pathname)}. Confirm the target service is running. ${formatError(error)}`,
      );
    } finally {
      clearTimeout(timeout);
    }

    cookieJar.capture(response.headers);
    const text = await response.text();
    const responseBody = text ? parseJson(text, `${method} ${pathname}`) : undefined;

    if (!response.ok) {
      throw new SmokeError(
        `${method} ${pathname} failed with ${response.status}: ${text || 'empty response'}`,
      );
    }

    return responseBody;
  }

  return { requestJson, path, cookieJar };
}

export async function startWebhookReceiver({ port, path = '/webhook', label = 'webhook' }) {
  const deliveries = [];
  const receiver = createServer(async (request, response) => {
    if (request.method !== 'POST' || request.url !== path) {
      response.writeHead(404, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: 'not_found' }));
      return;
    }

    const chunks = [];
    for await (const chunk of request) {
      chunks.push(chunk);
    }

    const rawBody = Buffer.concat(chunks).toString('utf8');
    deliveries.push({
      headers: request.headers,
      body: rawBody ? parseJson(rawBody, `${label} receiver`) : undefined,
      rawBody,
    });

    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ received: true }));
  });

  await new Promise((resolve, reject) => {
    receiver.once('error', (error) => {
      reject(
        new SmokeError(
          `Could not start the local ${label} receiver on port ${port}. ${formatError(error)}`,
        ),
      );
    });
    receiver.listen(port, '127.0.0.1', resolve);
  });

  return {
    url: `http://127.0.0.1:${port}${path}`,
    deliveries,
    close: () =>
      new Promise((resolve, reject) => {
        if (!receiver.listening) {
          resolve();
          return;
        }
        receiver.close((error) => {
          if (error) reject(error);
          else resolve();
        });
      }),
  };
}

export function randomPassword() {
  return randomBytes(18).toString('base64url');
}

/**
 * O que os smokes de ponta a ponta (smoke:operator, smoke:card) dividem: o
 * log com o nome do smoke, o `check` que conta assercoes, um cliente HTTP por
 * principal e o setup de lojista, loja, API key e operador pela API.
 *
 * `title` entra nos nomes criados (`<title> <label> <runId>` na loja, que o
 * smoke:operator procura na fila da mesa), `slug` no comeco do slug da loja.
 */
export function createSmokeKit({ suite, apiUrl, runId, title, slug }) {
  let assertions = 0;

  function step(message) {
    console.log(`[smoke:${suite}] ${message}`);
  }

  function check(condition, message) {
    assertions += 1;
    if (!condition) {
      throw new SmokeError(message);
    }
  }

  /**
   * Um cliente HTTP com o proprio pote de cookies. Lojista e operador sao
   * principais diferentes, e mistura-los num pote so esconderia exatamente o
   * que a fronteira de autenticacao precisa provar. Devolve status e corpo em
   * vez de lancar: os smokes afirmam sobre os 4xx.
   */
  class Client {
    constructor(label) {
      this.label = label;
      this.cookies = new Map();
    }

    cookieHeader() {
      return [...this.cookies.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
    }

    async request(path, { method = 'GET', body, headers = {}, cookies = true } = {}) {
      const cookie = cookies ? this.cookieHeader() : '';
      let response;
      try {
        response = await fetch(`${apiUrl.replace(/\/$/, '')}${path}`, {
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
          `Could not reach ${apiUrl}${path}. Is the API up? ${formatError(error)}`,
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
      return { status: response.status, body: parsed, text, headers: response.headers };
    }

    /** Como `request`, mas so aceita 2xx: e o caminho feliz do setup. */
    async ok(path, options) {
      const response = await this.request(path, options);
      if (response.status < 200 || response.status >= 300) {
        throw new SmokeError(
          `[${this.label}] ${options?.method ?? 'GET'} ${path} failed with ${describeResponse(response)}`,
        );
      }
      return response.body;
    }
  }

  async function createMerchant(label) {
    const client = new Client(`merchant ${label}`);
    const email = `${suite}-smoke-${label}-${runId}@hockpay.local`;
    const password = randomPassword();
    const document = buildCpf(`${Date.now()}${randomInt(1000, 9999)}`);

    await client.ok('/merchants', {
      method: 'POST',
      body: { name: `${title} Smoke ${label} ${runId}`, email, password, document },
    });
    await client.ok('/auth/login', { method: 'POST', body: { email, password } });
    if (!client.cookies.has('hockpay_at')) {
      throw new SmokeError('Merchant login did not set the hockpay_at cookie.');
    }

    return { client, document };
  }

  /** Cria uma loja do lojista; o hockpay_at novo ja vem escopado nela. */
  async function createStore(merchant, label) {
    const storeSlug = `${slug}-${label}-${runId}`.replace(/[^a-z0-9-]/g, '-').slice(0, 50);
    const result = await merchant.client.ok('/stores', {
      method: 'POST',
      body: { name: `${title} ${label} ${runId}`, slug: storeSlug },
    });
    const storeId = result?.store?.id;
    if (!storeId) throw new SmokeError(`Store creation for ${label} did not return an id.`);
    return storeId;
  }

  async function createApiKey(merchant, environment) {
    const apiKey = await merchant.client.ok('/api-keys', {
      method: 'POST',
      body: { name: `${title} smoke ${environment} ${runId}`, environment },
    });
    if (!apiKey?.plainKey) {
      throw new SmokeError(`API key (${environment}) did not return plainKey.`);
    }
    return apiKey.plainKey;
  }

  /**
   * Provisiona um operador pelo script do repo, que grava no `DATABASE_URL` --
   * o mesmo banco da stack do smoke. Volta sem login: o smoke:operator afirma
   * sobre o proprio login.
   */
  async function createOperator(label) {
    const email = `${suite}-desk-${label}-${runId}@hockpay.local`;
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
          `${title} Smoke Desk ${label} ${runId}`,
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

    return { email, password, client: new Client(`operator ${label}`) };
  }

  return {
    step,
    check,
    assertions: () => assertions,
    Client,
    createMerchant,
    createStore,
    createApiKey,
    createOperator,
  };
}

/** `201 {"id":...}`: o status e o corpo de uma resposta do `Client`, para mensagem de erro. */
export function describeResponse(response) {
  return `${response.status} ${JSON.stringify(response.body)}`;
}

export function errorCode(response) {
  return response.body?.error?.code;
}

export function buildCpf(seed) {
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

function parseJson(text, context) {
  try {
    return JSON.parse(text);
  } catch {
    throw new SmokeError(`${context} returned non-JSON content: ${text.slice(0, 200)}`);
  }
}

function getSetCookieHeaders(headers) {
  if (typeof headers.getSetCookie === 'function') return headers.getSetCookie();
  if (typeof headers.raw === 'function') return headers.raw()['set-cookie'] ?? [];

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
