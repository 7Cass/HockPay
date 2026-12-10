import { spawn } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCpf, startWebhookReceiver } from './smoke/lib/smoke-utils.mjs';

/**
 * Cartao de credito pela API, ponta a ponta, contra a API, o worker e o banco
 * de verdade (spec #49, tickets #50 e #52). O checkout hospedado entra pela
 * API: sessao com Pix e cartao, uma Recusa que deixa a sessao aberta, e um
 * cartao aprovado que a fecha.
 *
 * O spec do core prova a autorizacao com o banco em memoria. Este smoke e o
 * unico lugar que passa pelo DTO, pelo mapa de erros, pela idempotencia, pela
 * coluna do Prisma, pela entrega de webhook e pela varredura do motor de risco
 * juntos.
 *
 * Os Cartoes de teste e os motivos de Recusa estao escritos aqui como
 * literais, copiados do catalogo publico do RUNBOOK, e nao importados do core:
 * se o catalogo mudar, o smoke tem que discordar. Os valores de dinheiro
 * tambem sao literais: a condicao default da loja e 1,5% + 15 centavos, entao
 * 10.000 deixam 165 de taxa e 9.835 de liquido.
 *
 * Nada aqui escreve direto no banco. O unico atalho e `operator-create.mjs`,
 * para a mesa aprovar a loja em LIVE, como no smoke:operator.
 */

const API_URL = process.env.HOCKPAY_API_URL ?? 'http://localhost:3000/api/v1';
const WEBHOOK_PORT = Number(process.env.HOCKPAY_SMOKE_WEBHOOK_PORT ?? 3999);
const WEBHOOK_WAIT_MS = Number(process.env.HOCKPAY_SMOKE_WEBHOOK_WAIT_MS ?? 30000);
const RISK_SWEEP_WAIT_MS = Number(process.env.HOCKPAY_SMOKE_RISK_SWEEP_WAIT_MS ?? 30000);
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const runId = `${Date.now()}-${randomInt(1000, 9999)}`;
const FUTURE_YEAR = new Date().getUTCFullYear() + 3;
const CVC = '123';
// Em caixa alta de proposito: o pagador e "Ana Ribeiro", e o titular nao pode vazar.
const HOLDER_NAME = 'ANA RIBEIRO';
let assertions = 0;

/** O catalogo publico, como o RUNBOOK o publica. */
const APPROVING_CARDS = [
  { number: '4242424242424242', brand: 'VISA' },
  { number: '5555555555554444', brand: 'MASTERCARD' },
];
const DECLINING_CARDS = [
  { number: '4000000000009995', brand: 'VISA', reason: 'insufficient_funds' },
  { number: '4000000000009979', brand: 'VISA', reason: 'stolen_card' },
  { number: '4000000000000127', brand: 'VISA', reason: 'incorrect_cvc' },
  { number: '4000000000000069', brand: 'VISA', reason: 'expired_card' },
  { number: '4000000000000002', brand: 'VISA', reason: 'generic_decline' },
];
const ALL_NUMBERS = [...APPROVING_CARDS, ...DECLINING_CARDS].map((card) => card.number);

class SmokeError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SmokeError';
  }
}

function step(message) {
  console.log(`[smoke:card] ${message}`);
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

function describe(response) {
  return `${response.status} ${JSON.stringify(response.body)}`;
}

function randomPassword() {
  return randomBytes(18).toString('base64url');
}

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

/** Um cliente HTTP com o proprio pote de cookies, como no smoke:operator. */
class Client {
  constructor(label) {
    this.label = label;
    this.cookies = new Map();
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
    return { status: response.status, body: parsed, text, headers: response.headers };
  }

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
  const email = `card-smoke-${label}-${runId}@hockpay.local`;
  const password = randomPassword();
  const document = buildCpf(`${Date.now()}${randomInt(1000, 9999)}`);

  await client.ok('/merchants', {
    method: 'POST',
    body: { name: `Card Smoke ${label} ${runId}`, email, password, document },
  });
  await client.ok('/auth/login', { method: 'POST', body: { email, password } });
  return { client, document };
}

/** Cria uma loja do lojista; o cookie novo ja vem escopado nela. */
async function createStore(merchant, label) {
  const slug = `card-${label}-${runId}`.replace(/[^a-z0-9-]/g, '-').slice(0, 50);
  const result = await merchant.client.ok('/stores', {
    method: 'POST',
    body: { name: `Card ${label} ${runId}`, slug },
  });
  const storeId = result?.store?.id;
  if (!storeId) throw new SmokeError(`Store creation for ${label} did not return an id.`);
  return storeId;
}

async function createApiKey(merchant, environment) {
  const apiKey = await merchant.client.ok('/api-keys', {
    method: 'POST',
    body: { name: `Card smoke ${environment} ${runId}`, environment },
  });
  if (!apiKey?.plainKey) throw new SmokeError(`API key (${environment}) did not return plainKey.`);
  return apiKey.plainKey;
}

/** Provisiona um operador pelo script do repo, no `DATABASE_URL` da stack. */
async function createOperator(label) {
  const email = `card-desk-${label}-${runId}@hockpay.local`;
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
        `Card Smoke Desk ${label} ${runId}`,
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

  const client = new Client(`operator ${label}`);
  await client.ok('/operator/auth/login', { method: 'POST', body: { email, password } });
  return client;
}

function cardBody(number, overrides = {}) {
  return {
    number,
    expMonth: 12,
    expYear: FUTURE_YEAR,
    cvc: CVC,
    holderName: HOLDER_NAME,
    ...overrides,
  };
}

/** Cobranca de cartao pela API key; devolve a resposta crua. */
async function chargeCard(
  apiKey,
  label,
  { card, amount = 10000, paymentMethod = 'CREDIT_CARD', key } = {},
) {
  return new Client(`card ${label}`).request('/payments', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Idempotency-Key': key ?? `card-${label}-${runId}`,
    },
    body: {
      amount,
      description: `Card smoke ${label}`,
      paymentMethod,
      ...(card === undefined ? {} : { card }),
      customer: { name: 'Ana Ribeiro', email: `card-payer-${label}-${runId}@hockpay.local` },
    },
  });
}

async function balance(merchant) {
  const { account } = await merchant.client.ok('/accounts/me');
  return { available: account.available, pending: account.pending };
}

async function paymentTotal(apiKey) {
  const page = await new Client('list').ok('/payments?limit=1', {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  return page.total;
}

/** Nada do que o Hockpay devolve pode ter o numero inteiro ou o CVV. */
function checkNoCardSecrets(label, text) {
  for (const number of ALL_NUMBERS) {
    check(!text.includes(number), `${label} carries the full card number ${number}: ${text}`);
  }
  check(!/"cvc"/.test(text), `${label} carries a cvc field: ${text}`);
  check(!text.includes(HOLDER_NAME), `${label} carries the card holder name: ${text}`);
}

/** O cartao aprovado como o integrador deve ver. */
function checkApproved(label, response, brand, last4) {
  const payment = response.body?.payment;
  check(
    response.status === 201 &&
      payment?.status === 'CONFIRMED' &&
      payment.paymentMethod === 'CREDIT_CARD' &&
      typeof payment.paidAt === 'string' &&
      payment.failedReason === undefined &&
      payment.failedAt === undefined &&
      payment.fee === 165 &&
      payment.netAmount === 9835,
    `${label} answered ${describe(response)}; expected 201 CONFIRMED with paidAt, fee 165, net 9835.`,
  );
  checkCardShape(label, payment, brand, last4);
}

function checkCardShape(label, payment, brand, last4) {
  check(
    JSON.stringify(payment.card) ===
      JSON.stringify({ brand, last4, expMonth: 12, expYear: FUTURE_YEAR }),
    `${label} card is ${JSON.stringify(payment.card)}; expected ${brand} ${last4} 12/${FUTURE_YEAR}.`,
  );
  check(
    payment.pixCharge === undefined &&
      payment.pixChargeId === undefined &&
      payment.expiresAt === undefined,
    `${label} has a Pix charge or an expiration: ${JSON.stringify(payment)}.`,
  );
}

// ---------------------------------------------------------------------------
// 1. TEST: o catalogo, o vencido e os 422
// ---------------------------------------------------------------------------

async function scenarioCatalog(ctx) {
  const { testKey, merchant } = ctx;

  step('1. TEST: the balance starts empty');
  const start = await balance(merchant);
  check(
    start.available === 0 && start.pending === 0,
    `A new store has balance ${JSON.stringify(start)}.`,
  );

  step('1. TEST: the two approving Test Cards answer 201 CONFIRMED');
  ctx.approved = [];
  for (const card of APPROVING_CARDS) {
    const response = await chargeCard(testKey, `approve-${card.brand}`, {
      card: cardBody(card.number),
    });
    checkApproved(`Approving ${card.brand}`, response, card.brand, card.number.slice(-4));
    checkNoCardSecrets(`Approving ${card.brand} response`, response.text);
    ctx.approved.push(response.body.payment);
  }

  const afterApproved = await balance(merchant);
  check(
    afterApproved.pending === 19670 && afterApproved.available === 0,
    `After two approved cards the balance is ${JSON.stringify(afterApproved)}; expected pending 19670.`,
  );

  step('1. TEST: each declining Test Card answers 201 FAILED with its reason');
  ctx.declined = [];
  for (const card of DECLINING_CARDS) {
    const response = await chargeCard(testKey, `decline-${card.reason}`, {
      card: cardBody(card.number),
    });
    const payment = response.body?.payment;
    check(
      response.status === 201 &&
        payment?.status === 'FAILED' &&
        payment.failedReason === card.reason &&
        typeof payment.failedAt === 'string' &&
        payment.paidAt === undefined &&
        payment.paymentMethod === 'CREDIT_CARD',
      `Declining ${card.reason} answered ${describe(response)}; expected 201 FAILED ${card.reason} with failedAt.`,
    );
    checkCardShape(`Declining ${card.reason}`, payment, card.brand, card.number.slice(-4));
    checkNoCardSecrets(`Declining ${card.reason} response`, response.text);
    ctx.declined.push(payment);
  }

  step('1. TEST: an approving number past its expiry is declined with expired_card');
  const expired = await chargeCard(testKey, 'expired-by-date', {
    card: cardBody('4242424242424242', { expMonth: 1, expYear: 2020 }),
  });
  check(
    expired.status === 201 &&
      expired.body?.payment?.status === 'FAILED' &&
      expired.body.payment.failedReason === 'expired_card' &&
      expired.body.payment.card?.expYear === 2020,
    `The expired card answered ${describe(expired)}; expected 201 FAILED expired_card.`,
  );
  ctx.declined.push(expired.body.payment);

  const afterDeclined = await balance(merchant);
  check(
    afterDeclined.pending === 19670 && afterDeclined.available === 0,
    `Declined cards moved money: ${JSON.stringify(afterDeclined)}.`,
  );

  step('1. TEST: a malformed card is 422 INVALID_CARD and creates nothing');
  const totalBefore = await paymentTotal(testKey);
  const malformed = [
    ['Luhn', cardBody('4242424242424241')],
    ['month 13', cardBody('4242424242424242', { expMonth: 13 })],
    ['cvc of 2 digits', cardBody('4242424242424242', { cvc: '12' })],
    ['missing holderName', cardBody('4242424242424242', { holderName: undefined })],
    ['missing card', undefined],
  ];
  for (const [label, card] of malformed) {
    const response = await chargeCard(testKey, `malformed-${label.replace(/\s+/g, '-')}`, {
      card,
    });
    check(
      response.status === 422 && errorCode(response) === 'INVALID_CARD',
      `Malformed card (${label}) answered ${describe(response)}; expected 422 INVALID_CARD.`,
    );
    checkNoCardSecrets(`Malformed card (${label}) response`, response.text);
  }

  step('1. TEST: a valid number outside the catalog is 422 UNKNOWN_TEST_CARD');
  const unknown = await chargeCard(testKey, 'unknown', { card: cardBody('4111111111111111') });
  check(
    unknown.status === 422 &&
      errorCode(unknown) === 'UNKNOWN_TEST_CARD' &&
      String(unknown.body?.error?.message).includes('use um Cartao de teste') &&
      !unknown.text.includes('4111111111111111'),
    `The unknown card answered ${describe(unknown)}; expected 422 UNKNOWN_TEST_CARD asking for a Test Card.`,
  );

  step('1. TEST: boleto and debit card stay refused with UNSUPPORTED_PAYMENT_METHOD');
  for (const method of ['BOLETO', 'DEBIT_CARD']) {
    const response = await chargeCard(testKey, `unsupported-${method}`, {
      paymentMethod: method,
      card: cardBody('4242424242424242'),
    });
    check(
      response.status === 422 && errorCode(response) === 'UNSUPPORTED_PAYMENT_METHOD',
      `${method} answered ${describe(response)}; expected 422 UNSUPPORTED_PAYMENT_METHOD.`,
    );
  }
  const totalAfter = await paymentTotal(testKey);
  check(
    totalAfter === totalBefore,
    `Refused requests created payments: total went from ${totalBefore} to ${totalAfter}.`,
  );
}

// ---------------------------------------------------------------------------
// 2. Replay, consulta e Pix com paymentMethod
// ---------------------------------------------------------------------------

async function scenarioReplayAndRead(ctx) {
  const { testKey, merchant } = ctx;
  const [visa] = ctx.approved;

  step('2. Replay: the same Idempotency-Key returns the same payment without authorizing again');
  const totalBefore = await paymentTotal(testKey);
  const balanceBefore = await balance(merchant);
  const replay = await chargeCard(testKey, 'approve-VISA', { card: cardBody('4242424242424242') });
  check(
    replay.status === 201 &&
      replay.headers.get('x-idempotency-replayed') === 'true' &&
      replay.body?.payment?.id === visa.id &&
      replay.body.payment.status === 'CONFIRMED',
    `The replay answered ${describe(replay)} (replayed=${replay.headers.get('x-idempotency-replayed')}); expected the same payment ${visa.id}.`,
  );
  const balanceAfter = await balance(merchant);
  check(
    (await paymentTotal(testKey)) === totalBefore &&
      JSON.stringify(balanceAfter) === JSON.stringify(balanceBefore),
    `The replay created a payment or moved money: ${JSON.stringify({ balanceBefore, balanceAfter })}.`,
  );

  step('2. Read: GET /payments/:id brings paymentMethod and card, never the number');
  const read = await new Client('read').request(`/payments/${visa.id}`, {
    headers: { Authorization: `Bearer ${testKey}` },
  });
  check(
    read.status === 200 &&
      read.body?.payment?.paymentMethod === 'CREDIT_CARD' &&
      read.body.payment.card?.brand === 'VISA' &&
      read.body.payment.card?.last4 === '4242',
    `GET /payments/${visa.id} answered ${describe(read)}.`,
  );
  checkNoCardSecrets('GET /payments/:id', read.text);
  const declinedRead = await new Client('read').ok(`/payments/${ctx.declined[0].id}`, {
    headers: { Authorization: `Bearer ${testKey}` },
  });
  check(
    declinedRead.payment.failedReason === 'insufficient_funds' &&
      typeof declinedRead.payment.failedAt === 'string',
    `The declined payment reads back as ${JSON.stringify(declinedRead.payment)}.`,
  );
  const listed = await new Client('list').request('/payments?limit=100', {
    headers: { Authorization: `Bearer ${testKey}` },
  });
  checkNoCardSecrets('GET /payments', listed.text);

  step('2. Receipt: the approved card receipt says the method, the brand and the last 4');
  const receipt = await new Client('receipt').request(`/receipts/payment/${visa.id}`, {
    headers: { Authorization: `Bearer ${testKey}` },
  });
  check(
    receipt.status === 200 &&
      receipt.body?.receipt?.paymentMethod === 'CREDIT_CARD' &&
      receipt.body.receipt.card?.brand === 'VISA' &&
      receipt.body.receipt.card?.last4 === '4242',
    `GET /receipts/payment/${visa.id} answered ${describe(receipt)}.`,
  );
  checkNoCardSecrets('GET /receipts/payment/:paymentId', receipt.text);

  step('2. Pix: a Pix payment says paymentMethod PIX, and a failed Pix records failedAt');
  const pix = await chargeCard(testKey, 'pix', { paymentMethod: 'PIX' });
  check(
    pix.status === 201 &&
      pix.body?.payment?.paymentMethod === 'PIX' &&
      pix.body.payment.card === undefined &&
      typeof pix.body.payment.expiresAt === 'string',
    `The Pix charge answered ${describe(pix)}; expected paymentMethod PIX with expiresAt.`,
  );
  const failedPix = await new Client('fail pix').request(
    `/dev/simulate/${pix.body.payment.id}/fail`,
    { method: 'POST', headers: { Authorization: `Bearer ${testKey}` } },
  );
  check(
    failedPix.status === 200 &&
      failedPix.body?.payment?.status === 'FAILED' &&
      typeof failedPix.body.payment.failedAt === 'string',
    `Failing the Pix answered ${describe(failedPix)}; expected FAILED with failedAt.`,
  );
  ctx.failedPixId = pix.body.payment.id;
}

// ---------------------------------------------------------------------------
// 3. Simulacao: 409 e release
// ---------------------------------------------------------------------------

async function scenarioSimulation(ctx) {
  const { testKey, merchant } = ctx;
  const [visa, mastercard] = ctx.approved;
  const simulate = (paymentId, action) =>
    new Client(`simulate ${action}`).request(`/dev/simulate/${paymentId}/${action}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${testKey}` },
    });

  step('3. Simulation: confirm, fail and expire answer 409 on approved and declined cards');
  for (const payment of [visa, ctx.declined[0]]) {
    for (const action of ['confirm', 'fail', 'expire']) {
      const response = await simulate(payment.id, action);
      check(
        response.status === 409 && errorCode(response) === 'CARD_PAYMENT_ALREADY_DECIDED',
        `${action} on card ${payment.status} answered ${describe(response)}; expected 409 CARD_PAYMENT_ALREADY_DECIDED.`,
      );
    }
  }
  const unchanged = await balance(merchant);
  check(
    unchanged.pending === 19670 && unchanged.available === 0,
    `A refused simulation moved money: ${JSON.stringify(unchanged)}.`,
  );

  step('3. Simulation: release moves the approved card to available, like Pix');
  const released = await simulate(mastercard.id, 'release');
  check(
    released.status === 200 && released.body?.payment?.status === 'RELEASED',
    `release answered ${describe(released)}; expected 200 RELEASED.`,
  );
  const afterRelease = await balance(merchant);
  check(
    afterRelease.pending === 9835 && afterRelease.available === 9835,
    `After release the balance is ${JSON.stringify(afterRelease)}; expected pending 9835, available 9835.`,
  );
}

// ---------------------------------------------------------------------------
// 4. Estorno
// ---------------------------------------------------------------------------

async function scenarioRefund(ctx) {
  const { merchant, testKey } = ctx;
  const [visa] = ctx.approved;

  step('4. Refund: the approved card is refunded through the usual flow');
  const refund = await merchant.client.request('/refunds', {
    method: 'POST',
    headers: { 'Idempotency-Key': `card-refund-${runId}` },
    body: { paymentId: visa.id, amount: 10000, reason: 'smoke card refund' },
  });
  check(refund.status === 201, `The card refund answered ${describe(refund)}; expected 201.`);
  const after = await new Client('read').ok(`/payments/${visa.id}`, {
    headers: { Authorization: `Bearer ${testKey}` },
  });
  check(
    after.payment.status === 'REFUNDED' && after.payment.totalRefunded === 10000,
    `After the refund the card reads ${JSON.stringify(after.payment)}; expected REFUNDED 10000.`,
  );
  // Estorno total antes da liberacao: o liquido de 9.835 sai do pendente.
  const afterBalance = await balance(merchant);
  check(
    afterBalance.pending === 0 && afterBalance.available === 9835,
    `After the refund the balance is ${JSON.stringify(afterBalance)}; expected pending 0, available 9835.`,
  );
}

// ---------------------------------------------------------------------------
// 5. Checkout hospedado pela API: tentativas na mesma sessao
// ---------------------------------------------------------------------------

/** O checkout publico, sem credencial, como o navegador do comprador. */
function buyer(label) {
  return new Client(`buyer ${label}`);
}

async function createCheckoutSession(apiKey, label, body) {
  const response = await new Client(`checkout ${label}`).request('/checkout-sessions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Idempotency-Key': `checkout-${label}-${runId}`,
    },
    body: { amount: 10000, customerCollectionMode: 'GUEST', ...body },
  });
  check(
    response.status === 201 && typeof response.body?.checkoutToken === 'string',
    `Checkout session ${label} answered ${describe(response)}; expected 201 with a checkoutToken.`,
  );
  return response.body;
}

function fulfill(token, label, body) {
  return buyer(label).request(`/checkout-sessions/${encodeURIComponent(token)}/fulfill`, {
    method: 'POST',
    body: { customer: { name: 'Ana Ribeiro' }, ...body },
  });
}

async function scenarioCheckout(ctx) {
  const { testKey, merchant } = ctx;

  step('5. Checkout: a session without paymentMethods stays Pix only');
  const pixOnly = await createCheckoutSession(testKey, 'pix-only', {});
  check(
    JSON.stringify(pixOnly.paymentMethods) === JSON.stringify(['PIX']),
    `The session without paymentMethods accepts ${JSON.stringify(pixOnly.paymentMethods)}; expected ["PIX"].`,
  );
  const cardOnPixOnly = await fulfill(pixOnly.checkoutToken, 'pix-only', {
    paymentMethod: 'CREDIT_CARD',
    card: cardBody('4242424242424242'),
  });
  check(
    cardOnPixOnly.status === 422 && errorCode(cardOnPixOnly) === 'PAYMENT_METHOD_NOT_ACCEPTED',
    `A card on a Pix only session answered ${describe(cardOnPixOnly)}; expected 422 PAYMENT_METHOD_NOT_ACCEPTED.`,
  );
  const pixOnlyRead = await buyer('pix-only').ok(`/checkout-sessions/${pixOnly.checkoutToken}`);
  check(
    pixOnlyRead.status === 'OPEN' && pixOnlyRead.paymentId === null,
    `The Pix only session after the refused card is ${JSON.stringify(pixOnlyRead)}; expected OPEN without payment.`,
  );

  step('5. Checkout: paymentMethods outside PIX and CREDIT_CARD is 422');
  const boleto = await new Client('checkout boleto').request('/checkout-sessions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${testKey}`, 'Idempotency-Key': `checkout-boleto-${runId}` },
    body: { amount: 10000, paymentMethods: ['PIX', 'BOLETO'] },
  });
  check(
    boleto.status === 422 && errorCode(boleto) === 'INVALID_CHECKOUT_PAYMENT_METHODS',
    `paymentMethods with BOLETO answered ${describe(boleto)}; expected 422 INVALID_CHECKOUT_PAYMENT_METHODS.`,
  );

  step('5. Checkout: a session with Pix and card shows both to the buyer');
  const before = await balance(merchant);
  const session = await createCheckoutSession(testKey, 'both', {
    paymentMethods: ['PIX', 'CREDIT_CARD'],
  });
  const opened = await buyer('both').ok(`/checkout-sessions/${session.checkoutToken}`);
  check(
    JSON.stringify(opened.paymentMethods) === JSON.stringify(['PIX', 'CREDIT_CARD']) &&
      opened.environment === 'TEST' &&
      opened.status === 'OPEN',
    `The public session is ${JSON.stringify(opened)}; expected OPEN in TEST with PIX and CREDIT_CARD.`,
  );

  step('5. Checkout: a declined card is recorded, linked to the session, and leaves it OPEN');
  const declined = await fulfill(session.checkoutToken, 'declined', {
    paymentMethod: 'CREDIT_CARD',
    card: cardBody('4000000000009995'),
  });
  const attempt = declined.body?.payment;
  check(
    declined.status === 200 &&
      declined.body?.sessionStatus === 'OPEN' &&
      attempt?.status === 'FAILED' &&
      attempt.paymentMethod === 'CREDIT_CARD' &&
      attempt.declineReason === 'insufficient_funds' &&
      JSON.stringify(attempt.card) ===
        JSON.stringify({ brand: 'VISA', last4: '9995', expMonth: 12, expYear: FUTURE_YEAR }),
    `The declined checkout card answered ${describe(declined)}; expected 200, session OPEN, FAILED insufficient_funds, VISA 9995.`,
  );
  checkNoCardSecrets('The declined checkout answer', declined.text);
  const afterDecline = await buyer('declined').ok(`/checkout-sessions/${session.checkoutToken}`);
  check(
    afterDecline.status === 'OPEN' && afterDecline.paymentId === null,
    `After the decline the session is ${JSON.stringify(afterDecline)}; expected OPEN without paymentId.`,
  );
  const attemptRead = await new Client('read').ok(`/payments/${attempt.id}`, {
    headers: { Authorization: `Bearer ${testKey}` },
  });
  check(
    attemptRead.payment.status === 'FAILED' &&
      attemptRead.payment.failedReason === 'insufficient_funds' &&
      attemptRead.payment.checkoutSessionId === session.id,
    `The declined attempt reads ${JSON.stringify(attemptRead.payment)}; expected FAILED, linked to ${session.id}.`,
  );

  step('5. Checkout: an approved card closes the session and paymentId points to it');
  const approved = await fulfill(session.checkoutToken, 'approved', {
    paymentMethod: 'CREDIT_CARD',
    card: cardBody('4242424242424242'),
  });
  const closing = approved.body?.payment;
  check(
    approved.status === 200 &&
      approved.body?.sessionStatus === 'COMPLETED' &&
      closing?.status === 'CONFIRMED' &&
      closing.id !== attempt.id &&
      closing.card?.last4 === '4242' &&
      closing.pixCharge === undefined &&
      closing.expiresAt === undefined,
    `The approved checkout card answered ${describe(approved)}; expected 200, session COMPLETED, CONFIRMED VISA 4242 without Pix.`,
  );
  checkNoCardSecrets('The approved checkout answer', approved.text);
  const completed = await buyer('approved').ok(`/checkout-sessions/${session.checkoutToken}`);
  check(
    completed.status === 'COMPLETED' &&
      completed.paymentId === closing.id &&
      completed.payment?.status === 'CONFIRMED' &&
      completed.payment?.paymentMethod === 'CREDIT_CARD' &&
      completed.payment?.card?.last4 === '4242',
    `The completed session is ${JSON.stringify(completed)}; expected COMPLETED pointing to ${closing.id}.`,
  );
  checkNoCardSecrets('The public completed session', JSON.stringify(completed));
  const closingRead = await new Client('read').ok(`/payments/${closing.id}`, {
    headers: { Authorization: `Bearer ${testKey}` },
  });
  check(
    closingRead.payment.checkoutSessionId === session.id,
    `The closing payment reads ${JSON.stringify(closingRead.payment)}; expected linked to ${session.id}.`,
  );
  const after = await balance(merchant);
  check(
    after.pending - before.pending === 9835 && after.available === before.available,
    `Pending moved from ${before.pending} to ${after.pending}; expected +9835 only for the approved card.`,
  );

  step('5. Checkout: a second card on the closed session returns the same payment');
  const again = await fulfill(session.checkoutToken, 'again', {
    paymentMethod: 'CREDIT_CARD',
    card: cardBody('5555555555554444'),
  });
  check(
    again.status === 200 &&
      again.body?.paymentId === closing.id &&
      again.body?.sessionStatus === 'COMPLETED',
    `A second card on the closed session answered ${describe(again)}; expected the same payment ${closing.id}.`,
  );

  ctx.declined.push(attempt);
  ctx.approved.push(closing);
  ctx.checkoutSessionId = session.id;
  ctx.checkoutAttemptIds = [attempt.id, closing.id];
}

// ---------------------------------------------------------------------------
// 6. Webhooks
// ---------------------------------------------------------------------------

async function scenarioWebhooks(ctx) {
  const { receiver } = ctx;

  step('6. Webhooks: payment.confirmed and payment.failed carry paymentMethod and card');
  const expected = [
    ...ctx.approved.map((payment) => ['payment.confirmed', payment.id]),
    ...ctx.declined.map((payment) => ['payment.failed', payment.id]),
  ];
  const deadline = Date.now() + WEBHOOK_WAIT_MS;
  const found = () =>
    expected.filter(([type, id]) =>
      receiver.deliveries.some(
        (delivery) => delivery.body?.type === type && delivery.body?.data?.id === id,
      ),
    );
  while (found().length < expected.length && Date.now() < deadline) {
    await sleep(500);
  }
  check(
    found().length === expected.length,
    `After ${WEBHOOK_WAIT_MS}ms got ${found().length} of ${expected.length} card webhooks: ${JSON.stringify(receiver.deliveries.map((d) => [d.body?.type, d.body?.data?.id]))}.`,
  );

  for (const [type, id] of expected) {
    const delivery = receiver.deliveries.find(
      (item) => item.body?.type === type && item.body?.data?.id === id,
    );
    const data = delivery.body.data;
    check(
      data.paymentMethod === 'CREDIT_CARD' &&
        typeof data.card?.brand === 'string' &&
        /^\d{4}$/.test(data.card?.last4 ?? '') &&
        data.card?.expMonth !== undefined &&
        data.card?.expYear !== undefined,
      `${type} for ${id} has data ${JSON.stringify(data)}; expected paymentMethod CREDIT_CARD and card.`,
    );
    if (type === 'payment.failed') {
      check(
        typeof data.failedReason === 'string' && typeof data.failedAt === 'string',
        `payment.failed for ${id} has no failedReason or failedAt: ${JSON.stringify(data)}.`,
      );
    }
  }
  const pixFailed = receiver.deliveries.find(
    (item) => item.body?.type === 'payment.failed' && item.body?.data?.id === ctx.failedPixId,
  );
  check(
    pixFailed?.body?.data?.paymentMethod === 'PIX',
    `The failed Pix webhook is ${JSON.stringify(pixFailed?.body)}; expected paymentMethod PIX.`,
  );

  for (const id of ctx.checkoutAttemptIds) {
    const delivery = receiver.deliveries.find((item) => item.body?.data?.id === id);
    check(
      delivery?.body?.data?.checkoutSessionId === ctx.checkoutSessionId,
      `The ${delivery?.body?.type} of checkout attempt ${id} has checkoutSessionId ${delivery?.body?.data?.checkoutSessionId}; expected ${ctx.checkoutSessionId}.`,
    );
  }

  for (const delivery of receiver.deliveries) {
    checkNoCardSecrets(`Webhook ${delivery.body?.type}`, delivery.rawBody);
  }
}

// ---------------------------------------------------------------------------
// 7. LIVE: loja nao aprovada, aprovada, e o Valor atipico
// ---------------------------------------------------------------------------

async function scenarioLive() {
  step('7. LIVE: a desk and a merchant with LIVE keys');
  const desk = await createOperator('live');
  const owner = await createMerchant('live');
  const approve = async (storeId) => {
    await owner.client.ok(`/stores/${storeId}/live-request`, { method: 'POST' });
    await desk.ok(`/operator/stores/${storeId}/live-status`, {
      method: 'POST',
      body: { decision: 'approve', reason: `smoke card approve ${runId}` },
    });
  };

  const liveStoreId = await createStore(owner, 'live');
  const liveKey = await createApiKey(owner, 'LIVE');

  step('7. LIVE: a card on a store not approved gets the usual LIVE refusal');
  const refused = await chargeCard(liveKey, 'live-not-approved', {
    card: cardBody('4242424242424242'),
  });
  check(
    refused.status === 422 && errorCode(refused) === 'STORE_LIVE_NOT_ENABLED',
    `The LIVE card before approval answered ${describe(refused)}; expected 422 STORE_LIVE_NOT_ENABLED.`,
  );

  step('7. LIVE: the same Test Card is approved once the desk opens LIVE');
  await approve(liveStoreId);
  const approved = await chargeCard(liveKey, 'live-approved', {
    card: cardBody('4242424242424242'),
  });
  checkApproved('The LIVE card', approved, 'VISA', '4242');
  check(
    approved.body.payment.environment === 'LIVE',
    `The LIVE card was created in ${approved.body.payment.environment}.`,
  );
  const declined = await chargeCard(liveKey, 'live-declined', {
    card: cardBody('4000000000000002'),
  });
  check(
    declined.status === 201 && declined.body?.payment?.failedReason === 'generic_decline',
    `The LIVE declining card answered ${describe(declined)}; expected 201 FAILED generic_decline.`,
  );

  step('7. Risk: a LIVE card of R$ 3.000 on an approved store without history');
  const atypicalStoreId = await createStore(owner, 'atypical');
  const atypicalKey = await createApiKey(owner, 'LIVE');
  await approve(atypicalStoreId);
  const atypical = await chargeCard(atypicalKey, 'live-atypical', {
    amount: 300000,
    card: cardBody('5555555555554444'),
  });
  check(
    atypical.status === 201 && atypical.body?.payment?.status === 'CONFIRMED',
    `The R$ 3.000 LIVE card answered ${describe(atypical)}; expected 201 CONFIRMED.`,
  );
  const atypicalPaymentId = atypical.body.payment.id;

  step('7. Risk: the sweep raises an atypical amount Suspicion with the card payment');
  let suspicion;
  let polls = 0;
  for (const deadline = Date.now() + RISK_SWEEP_WAIT_MS; Date.now() < deadline;) {
    polls += 1;
    const page = await desk.ok(`/operator/stores/${atypicalStoreId}/suspicions?limit=100`);
    suspicion = page.data.find((item) => item.type === 'ATYPICAL_AMOUNT');
    if (suspicion) break;
    await sleep(500);
  }
  check(
    suspicion !== undefined,
    `After ${RISK_SWEEP_WAIT_MS}ms (${polls} polls) the store has no ATYPICAL_AMOUNT Suspicion. Is the worker up with WORKER_CRON_RISK_SWEEP?`,
  );
  // Loja sem historico: ticket medio 0, e o piso de R$ 3.000 vence.
  check(
    suspicion.status === 'OPEN' &&
      suspicion.evidence.measure === 300000 &&
      suspicion.evidence.reference === 'FLOOR' &&
      JSON.stringify(suspicion.evidence.paymentIds) === JSON.stringify([atypicalPaymentId]),
    `The atypical Suspicion is ${JSON.stringify(suspicion)}; expected OPEN, 300000 against the FLOOR, with ${atypicalPaymentId}.`,
  );
}

async function run() {
  const startedAt = Date.now();
  step(`Using API ${API_URL}`);

  const receiver = await startWebhookReceiver({ port: WEBHOOK_PORT, label: 'card webhook' });
  try {
    const merchant = await createMerchant('main');
    await createStore(merchant, 'main');
    const testKey = await createApiKey(merchant, 'TEST');
    await new Client('webhook').ok('/webhooks', {
      method: 'POST',
      headers: { Authorization: `Bearer ${testKey}` },
      body: { url: receiver.url, events: ['payment.confirmed', 'payment.failed'] },
    });

    const ctx = { merchant, testKey, receiver };
    await scenarioCatalog(ctx);
    await scenarioReplayAndRead(ctx);
    await scenarioSimulation(ctx);
    await scenarioRefund(ctx);
    await scenarioCheckout(ctx);
    await scenarioWebhooks(ctx);
    await scenarioLive();
  } finally {
    await receiver.close();
  }

  step(`Smoke flow completed: ${assertions} assertions in ${Date.now() - startedAt}ms`);
}

try {
  await run();
} catch (error) {
  console.error(`[smoke:card] FAILED after ${assertions} assertions: ${formatError(error)}`);
  process.exitCode = 1;
}
