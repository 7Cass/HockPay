import { randomInt } from 'node:crypto';
import { PrismaClient } from '@hockpay/database';
import {
  createSmokeKit,
  describeResponse as describe,
  errorCode,
  formatError,
  sleep,
  startWebhookReceiver,
} from './smoke/lib/smoke-utils.mjs';

/**
 * Disputa de cartao pela API, ponta a ponta, contra a API, o worker e o banco
 * de verdade (spec #58, tickets #59, #60 e #62): a abertura pela simulacao em
 * TEST, num cartao ainda a liberar e num ja liberado, as 409, a Evidencia com
 * replay, o ganho e a perda simulados com saldo, extrato e eventos, o estorno
 * depois de cada desfecho, o negativo compensado numa liberacao com o saque
 * recusado antes, a decisao da mesa com o motivo na Trilha e a recusa de
 * decidir uma Disputa OPEN, o isolamento entre TEST e LIVE, e o relogio do
 * DisputeJob: o Cartao de teste 4000000000000259 abrindo a Disputa sozinho e a
 * perda no prazo, em TEST e LIVE. Por fim, a Suspeita de Indice de Disputa que
 * essas Disputas levantam em LIVE (spec #69, ticket #74, docs/adr/0017).
 *
 * O spec do core prova as regras com o banco em memoria. Este smoke e o
 * unico lugar que passa pela rota, pelo DTO, pelo mapa de erros, pela
 * idempotencia, pela tabela do Prisma e pela entrega de webhook juntos.
 *
 * Os valores sao literais: a linha do cartao na condicao default da loja e
 * 3,99% + 39 centavos, entao um cartao de 10.000 deixa 438 de taxa e 9.562 de
 * liquido, e a Tarifa de Disputa e 1.500. Um estorno de 2.500 devolve 110 da
 * taxa (sai 2.390 do pendente); um de 4.000 devolve 175 (sai 3.825).
 *
 * Dois atalhos escrevem no banco do `DATABASE_URL`, o da stack:
 * `operator-create.mjs`, para a mesa aprovar a loja em LIVE, como nos smokes
 * do cartao e da mesa; e o relogio da Disputa, que volta o
 * `dispute_scheduled_at` (2 minutos) e o `respond_by` (7 dias) para agora,
 * para o DisputeJob agir em segundos. O worker roda com
 * `WORKER_CRON_DISPUTES` e `WORKER_CRON_RISK_SWEEP` a cada segundo no
 * smoke:docker.
 */

const API_URL = process.env.HOCKPAY_API_URL ?? 'http://localhost:3000/api/v1';
const WEBHOOK_PORT = Number(process.env.HOCKPAY_SMOKE_WEBHOOK_PORT ?? 3999);
const WEBHOOK_WAIT_MS = Number(process.env.HOCKPAY_SMOKE_WEBHOOK_WAIT_MS ?? 30000);
const JOB_WAIT_MS = Number(process.env.HOCKPAY_SMOKE_DISPUTE_JOB_WAIT_MS ?? 20000);
const RISK_SWEEP_WAIT_MS = Number(process.env.HOCKPAY_SMOKE_RISK_SWEEP_WAIT_MS ?? 30000);
/** O Cartao de teste que aprova e e contestado 2 minutos depois. */
const CONTESTED_CARD = '4000000000000259';
/** O motivo que o sistema grava ao perder uma Disputa no prazo. */
const DEADLINE_REASON = 'Prazo de resposta vencido sem Evidencia';
const DAY_MS = 24 * 60 * 60 * 1000;

const runId = `${Date.now()}-${randomInt(1000, 9999)}`;
const {
  step,
  check,
  assertions,
  Client,
  createMerchant,
  createStore,
  createApiKey,
  createOperator,
} = createSmokeKit({ suite: 'dispute', apiUrl: API_URL, runId, title: 'Dispute', slug: 'dispute' });
const FUTURE_YEAR = new Date().getUTCFullYear() + 3;
const DISPUTE_EVENTS = [
  'dispute.opened',
  'dispute.evidence_submitted',
  'dispute.won',
  'dispute.lost',
];

let prisma;
function db() {
  prisma ??= new PrismaClient();
  return prisma;
}

function cardBody(number) {
  return { number, expMonth: 12, expYear: FUTURE_YEAR, cvc: '123', holderName: 'ANA RIBEIRO' };
}

function withKey(apiKey) {
  return { Authorization: `Bearer ${apiKey}` };
}

/** Cobranca pela API key; devolve o pagamento criado. */
async function charge(apiKey, label, { number = '4242424242424242', paymentMethod } = {}) {
  const response = await new Client(`charge ${label}`).request('/payments', {
    method: 'POST',
    headers: { ...withKey(apiKey), 'Idempotency-Key': `dispute-${label}-${runId}` },
    body: {
      amount: 10000,
      description: `Dispute smoke ${label}`,
      paymentMethod: paymentMethod ?? 'CREDIT_CARD',
      ...(paymentMethod === 'PIX' ? {} : { card: cardBody(number) }),
      customer: { name: 'Ana Ribeiro', email: `dispute-payer-${label}-${runId}@hockpay.local` },
    },
  });
  check(response.status === 201, `Charge ${label} answered ${describe(response)}.`);
  return response.body.payment;
}

function openDispute(apiKey, paymentId, body = {}) {
  return new Client('simulate dispute').request(`/payments/${paymentId}/simulate/dispute`, {
    method: 'POST',
    headers: withKey(apiKey),
    body,
  });
}

function decide(apiKey, disputeId, outcome) {
  return new Client(`simulate ${outcome}`).request(`/disputes/${disputeId}/simulate/${outcome}`, {
    method: 'POST',
    headers: withKey(apiKey),
  });
}

function submitEvidence(apiKey, disputeId, body, key) {
  return new Client('evidence').request(`/disputes/${disputeId}/evidence`, {
    method: 'POST',
    headers: { ...withKey(apiKey), ...(key ? { 'Idempotency-Key': key } : {}) },
    body,
  });
}

function refund(merchant, paymentId, amount, label) {
  return merchant.client.request('/refunds', {
    method: 'POST',
    headers: { 'Idempotency-Key': `dispute-refund-${label}-${runId}` },
    body: { paymentId, amount, reason: `smoke dispute ${label}` },
  });
}

async function balance(merchant) {
  const { account } = await merchant.client.ok('/accounts/me');
  return { available: account.available, pending: account.pending, blocked: account.blocked };
}

async function checkBalance(merchant, expected, label) {
  const actual = await balance(merchant);
  check(
    JSON.stringify(actual) === JSON.stringify(expected),
    `${label}: balance is ${JSON.stringify(actual)}; expected ${JSON.stringify(expected)}.`,
  );
}

/** Os lancamentos do extrato de um tipo, mais recentes primeiro. */
async function ledger(merchant, type) {
  const page = await merchant.client.ok(`/transactions?type=${type}&limit=100`);
  return page.data;
}

async function readPayment(apiKey, paymentId) {
  const { payment } = await new Client('read payment').ok(`/payments/${paymentId}`, {
    headers: withKey(apiKey),
  });
  return payment;
}

// ---------------------------------------------------------------------------
// 1. Abertura num pagamento parcialmente estornado
// ---------------------------------------------------------------------------

async function scenarioOpen(ctx) {
  const { merchant, testKey } = ctx;

  step('1. Open: a card of 10.000 with 2.500 refunded');
  const card = await charge(testKey, 'partial');
  const refunded = await refund(merchant, card.id, 2500, 'partial');
  check(refunded.status === 201, `The partial refund answered ${describe(refunded)}.`);
  await checkBalance(merchant, { available: 0, pending: 7172, blocked: 0 }, 'Before the dispute');

  step('1. Open: simulate/dispute opens an OPEN Disputa on the gross not refunded');
  const opened = await openDispute(testKey, card.id);
  const dispute = opened.body?.dispute;
  check(
    opened.status === 200 &&
      dispute?.status === 'OPEN' &&
      dispute.amount === 7500 &&
      dispute.fee === 1500 &&
      dispute.reason === 'fraudulent' &&
      dispute.paymentId === card.id &&
      dispute.environment === 'TEST' &&
      dispute.evidence === null &&
      dispute.decision === null &&
      new Date(dispute.respondBy).getTime() - new Date(dispute.openedAt).getTime() === 7 * DAY_MS,
    `simulate/dispute answered ${describe(opened)}; expected 200 OPEN 7500, fee 1500, fraudulent, respondBy in 7 days.`,
  );
  check(
    opened.body.payment?.status === 'CONFIRMED' &&
      JSON.stringify(opened.body.payment.dispute) ===
        JSON.stringify({ id: dispute.id, status: 'OPEN', reason: 'fraudulent', amount: 7500 }),
    `The payment in the answer is ${JSON.stringify(opened.body.payment)}; expected CONFIRMED with the dispute summary.`,
  );

  step('1. Open: available pays the amount and the fee, and goes negative; blocked holds');
  await checkBalance(merchant, { available: -9000, pending: 7172, blocked: 7500 }, 'After opening');
  const [openedEntry] = await ledger(merchant, 'DISPUTE_OPENED');
  const [feeEntry] = await ledger(merchant, 'FEE_CHARGED');
  check(
    openedEntry?.amount === 7500 &&
      openedEntry.referenceType === 'DISPUTE' &&
      openedEntry.referenceId === dispute.id &&
      feeEntry?.amount === 1500 &&
      feeEntry.referenceType === 'DISPUTE' &&
      feeEntry.referenceId === dispute.id,
    `The statement has ${JSON.stringify({ openedEntry, feeEntry })}; expected DISPUTE_OPENED 7500 and FEE_CHARGED 1500 on ${dispute.id}.`,
  );
  const { summary } = await merchant.client.ok('/disputes?status=WON');
  check(
    summary?.heldCount === 1 && summary.heldAmount === 7500,
    `GET /disputes summary is ${JSON.stringify(summary)}; expected the 7500 held, whatever the filter.`,
  );

  step('1. Open: the payment keeps its status and reads the dispute summary');
  const read = await readPayment(testKey, card.id);
  check(
    read.status === 'CONFIRMED' &&
      read.dispute?.id === dispute.id &&
      read.dispute.status === 'OPEN',
    `GET /payments/:id reads ${JSON.stringify(read)}; expected CONFIRMED with dispute OPEN.`,
  );
  const plain = await readPayment(testKey, (await charge(testKey, 'plain')).id);
  check(plain.dispute === null, `A payment without dispute reads dispute ${plain.dispute}.`);
  ctx.extraPending = 9562;

  ctx.partial = { payment: card, dispute };
}

// ---------------------------------------------------------------------------
// 2. As 409
// ---------------------------------------------------------------------------

async function scenarioConflicts(ctx) {
  const { merchant, testKey } = ctx;
  const before = await balance(merchant);

  step('2. Conflicts: disputing the same payment again is 409');
  const again = await openDispute(testKey, ctx.partial.payment.id);
  check(
    again.status === 409 && errorCode(again) === 'PAYMENT_ALREADY_DISPUTED',
    `A second dispute answered ${describe(again)}; expected 409 PAYMENT_ALREADY_DISPUTED.`,
  );

  step('2. Conflicts: Pix, a declined card and a fully refunded card are not disputable');
  const pix = await charge(testKey, 'pix', { paymentMethod: 'PIX' });
  const declined = await charge(testKey, 'declined', { number: '4000000000000002' });
  const full = await charge(testKey, 'full');
  const fullRefund = await refund(merchant, full.id, 10000, 'full');
  check(fullRefund.status === 201, `The full refund answered ${describe(fullRefund)}.`);
  for (const [label, payment] of [
    ['Pix', pix],
    ['declined card', declined],
    ['fully refunded card', full],
  ]) {
    const response = await openDispute(testKey, payment.id);
    check(
      response.status === 409 && errorCode(response) === 'PAYMENT_NOT_DISPUTABLE',
      `Disputing a ${label} answered ${describe(response)}; expected 409 PAYMENT_NOT_DISPUTABLE.`,
    );
  }

  step('2. Conflicts: a reason outside the set is 400');
  const plain = await charge(testKey, 'bad-reason');
  const badReason = await openDispute(testKey, plain.id, { reason: 'chargeback' });
  check(
    badReason.status === 400 && errorCode(badReason) === 'INVALID_DISPUTE_REASON',
    `An unknown reason answered ${describe(badReason)}; expected 400 INVALID_DISPUTE_REASON.`,
  );
  ctx.extraPending += 9562;

  step('2. Conflicts: refunding a payment with an OPEN Disputa is 409');
  const blocked = await refund(merchant, ctx.partial.payment.id, 1000, 'open');
  check(
    blocked.status === 409 && errorCode(blocked) === 'PAYMENT_DISPUTED',
    `Refunding during the dispute answered ${describe(blocked)}; expected 409 PAYMENT_DISPUTED.`,
  );

  const after = await balance(merchant);
  check(
    after.available === before.available &&
      after.blocked === before.blocked &&
      after.pending === before.pending + 9562,
    `The refused requests moved money: ${JSON.stringify(before)} -> ${JSON.stringify(after)}.`,
  );
}

// ---------------------------------------------------------------------------
// 3. Evidencia, com replay
// ---------------------------------------------------------------------------

async function scenarioEvidence(ctx) {
  const { merchant, testKey } = ctx;
  const { dispute } = ctx.partial;
  const body = {
    text: 'Pedido entregue com assinatura do comprador.',
    trackingCode: 'BR123456789',
    deliveredAt: '2026-12-01T15:00:00.000Z',
    orderUrl: 'https://loja.example.com/pedidos/4471',
  };
  const key = `dispute-evidence-${runId}`;

  step('3. Evidence: the answer moves the Disputa to UNDER_REVIEW');
  const first = await submitEvidence(testKey, dispute.id, body, key);
  check(
    first.status === 200 &&
      first.body?.dispute?.status === 'UNDER_REVIEW' &&
      first.body.dispute.evidence?.text === body.text &&
      first.body.dispute.evidence.trackingCode === body.trackingCode &&
      first.body.dispute.evidence.deliveredAt === body.deliveredAt &&
      first.body.dispute.evidence.orderUrl === body.orderUrl &&
      typeof first.body.dispute.evidence.submittedAt === 'string',
    `The evidence answered ${describe(first)}; expected 200 UNDER_REVIEW with the evidence.`,
  );

  step('3. Evidence: a replay with the same Idempotency-Key returns the same answer');
  const replay = await submitEvidence(testKey, dispute.id, body, key);
  check(
    replay.status === 200 &&
      replay.headers.get('x-idempotency-replayed') === 'true' &&
      JSON.stringify(replay.body) === JSON.stringify(first.body),
    `The replay answered ${describe(replay)} (replayed=${replay.headers.get('x-idempotency-replayed')}); expected the first answer.`,
  );

  step('3. Evidence: a second answer is 409 DISPUTE_NOT_OPEN');
  const second = await submitEvidence(testKey, dispute.id, { text: 'Outra resposta.' });
  check(
    second.status === 409 && errorCode(second) === 'DISPUTE_NOT_OPEN',
    `A second evidence answered ${describe(second)}; expected 409 DISPUTE_NOT_OPEN.`,
  );

  step('3. Evidence: refunding a payment UNDER_REVIEW is 409');
  const blocked = await refund(merchant, ctx.partial.payment.id, 1000, 'review');
  check(
    blocked.status === 409 && errorCode(blocked) === 'PAYMENT_DISPUTED',
    `Refunding under review answered ${describe(blocked)}; expected 409 PAYMENT_DISPUTED.`,
  );
}

// ---------------------------------------------------------------------------
// 4. Perda e ganho
// ---------------------------------------------------------------------------

async function scenarioOutcomes(ctx) {
  const { merchant, testKey } = ctx;
  const pending = 7172 + ctx.extraPending;

  step('4. Lose: the held amount leaves blocked for good, and the fee stays charged');
  const lost = await decide(testKey, ctx.partial.dispute.id, 'lose');
  check(
    lost.status === 200 &&
      lost.body?.dispute?.status === 'LOST' &&
      lost.body.dispute.decision?.by === 'SIMULATION' &&
      typeof lost.body.dispute.closedAt === 'string' &&
      lost.body.payment?.status === 'CONFIRMED' &&
      lost.body.payment.dispute?.status === 'LOST',
    `simulate/lose answered ${describe(lost)}; expected 200 LOST by SIMULATION, payment CONFIRMED.`,
  );
  await checkBalance(merchant, { available: -9000, pending, blocked: 0 }, 'After losing');
  const [lostEntry] = await ledger(merchant, 'DISPUTE_LOST');
  check(
    lostEntry?.amount === 7500 && lostEntry.referenceId === ctx.partial.dispute.id,
    `The statement has DISPUTE_LOST ${JSON.stringify(lostEntry)}; expected 7500.`,
  );

  step('4. Lose: a closed Disputa refuses another outcome, and the payment refuses a refund');
  for (const outcome of ['win', 'lose']) {
    const response = await decide(testKey, ctx.partial.dispute.id, outcome);
    check(
      response.status === 409 && errorCode(response) === 'INVALID_DISPUTE_TRANSITION',
      `${outcome} on a LOST dispute answered ${describe(response)}; expected 409 INVALID_DISPUTE_TRANSITION.`,
    );
  }
  const afterLost = await refund(merchant, ctx.partial.payment.id, 1000, 'lost');
  check(
    afterLost.status === 409 && errorCode(afterLost) === 'PAYMENT_DISPUTED',
    `Refunding after losing answered ${describe(afterLost)}; expected 409 PAYMENT_DISPUTED.`,
  );

  step('4. Win: a second card disputed with product_not_received');
  const card = await charge(testKey, 'win');
  const opened = await openDispute(testKey, card.id, { reason: 'product_not_received' });
  const dispute = opened.body?.dispute;
  check(
    opened.status === 200 && dispute?.reason === 'product_not_received' && dispute.amount === 10000,
    `The second dispute answered ${describe(opened)}; expected product_not_received on 10000.`,
  );
  await checkBalance(
    merchant,
    { available: -20500, pending: pending + 9562, blocked: 10000 },
    'After the second opening',
  );

  step('4. Win: evidence text over 2.000 characters is 400');
  const tooLong = await submitEvidence(testKey, dispute.id, { text: 'x'.repeat(2001) });
  check(
    tooLong.status === 400 && errorCode(tooLong) === 'INVALID_DISPUTE_EVIDENCE',
    `Evidence of 2001 characters answered ${describe(tooLong)}; expected 400 INVALID_DISPUTE_EVIDENCE.`,
  );

  step('4. Win: winning straight from OPEN gives the amount back, not the fee');
  const won = await decide(testKey, dispute.id, 'win');
  check(
    won.status === 200 && won.body?.dispute?.status === 'WON' && won.body.dispute.evidence === null,
    `simulate/win answered ${describe(won)}; expected 200 WON.`,
  );
  await checkBalance(
    merchant,
    { available: -10500, pending: pending + 9562, blocked: 0 },
    'After winning',
  );
  const [wonEntry] = await ledger(merchant, 'DISPUTE_WON');
  check(
    wonEntry?.amount === 10000 && wonEntry.referenceId === dispute.id,
    `The statement has DISPUTE_WON ${JSON.stringify(wonEntry)}; expected 10000.`,
  );

  step('4. Win: the payment can be refunded again');
  const refundAfterWin = await refund(merchant, card.id, 4000, 'won');
  check(
    refundAfterWin.status === 201 &&
      refundAfterWin.body?.payment?.totalRefunded === 4000 &&
      refundAfterWin.body.payment.dispute?.status === 'WON',
    `Refunding after winning answered ${describe(refundAfterWin)}; expected 201 with dispute WON.`,
  );
  await checkBalance(
    merchant,
    { available: -10500, pending: pending + 9562 - 3825, blocked: 0 },
    'After the refund of the won payment',
  );

  ctx.won = { payment: card, dispute };
}

// ---------------------------------------------------------------------------
// 5. Saque barrado e negativo compensado
// ---------------------------------------------------------------------------

async function scenarioCompensation(ctx) {
  const { merchant, testKey } = ctx;

  step('5. Negative: a withdrawal is refused while available is negative');
  const bankAccount = await merchant.client.ok('/bank-accounts', {
    method: 'POST',
    body: {
      pixKey: merchant.document,
      pixKeyType: 'CPF',
      holderName: `Dispute Smoke main ${runId}`,
      holderDocument: merchant.document,
      isDefault: true,
    },
  });
  const withdraw = (label) =>
    merchant.client.request('/withdrawals', {
      method: 'POST',
      headers: { 'Idempotency-Key': `dispute-withdrawal-${label}-${runId}` },
      body: { bankAccountId: bankAccount.id, amount: 1000 },
    });
  const refused = await withdraw('negative');
  check(
    refused.status === 422 && errorCode(refused) === 'INSUFFICIENT_WITHDRAWAL_BALANCE',
    `The withdrawal with available negative answered ${describe(refused)}; expected 422 INSUFFICIENT_WITHDRAWAL_BALANCE.`,
  );

  const release = (paymentId) =>
    new Client('release').ok(`/dev/simulate/${paymentId}/release`, {
      method: 'POST',
      headers: withKey(testKey),
    });

  step('5. Negative: a release smaller than the negative covers part of it');
  // O pagamento da Disputa perdida libera o liquido que restou: 7.500 - 328.
  await release(ctx.partial.payment.id);
  const before = await balance(merchant);
  check(
    before.available === -10500 + 7172,
    `After the first release available is ${before.available}; expected ${-10500 + 7172}.`,
  );
  let compensations = await ledger(merchant, 'NEGATIVE_COMPENSATED');
  check(
    compensations.length === 1 &&
      compensations[0].amount === 7172 &&
      compensations[0].referenceId === ctx.partial.payment.id,
    `NEGATIVE_COMPENSATED is ${JSON.stringify(compensations)}; expected one of 7172.`,
  );

  step('5. Negative: the next release covers the rest, and only the rest is compensated');
  // O pagamento da Disputa ganha libera 6.000 - 263 = 5.737; o negativo era 3.328.
  await release(ctx.won.payment.id);
  const after = await balance(merchant);
  check(
    after.available === -3328 + 5737 && after.blocked === 0,
    `After the second release the balance is ${JSON.stringify(after)}; expected available 2409.`,
  );
  compensations = await ledger(merchant, 'NEGATIVE_COMPENSATED');
  check(
    compensations.length === 2 &&
      compensations[0].amount === 3328 &&
      compensations[0].referenceId === ctx.won.payment.id,
    `NEGATIVE_COMPENSATED is ${JSON.stringify(compensations)}; expected 3328 on top.`,
  );

  step('5. Negative: with available positive again the withdrawal goes through');
  const accepted = await withdraw('positive');
  check(accepted.status === 201, `The withdrawal answered ${describe(accepted)}; expected 201.`);
}

// ---------------------------------------------------------------------------
// 6. Leitura
// ---------------------------------------------------------------------------

async function scenarioRead(ctx) {
  const { testKey } = ctx;
  const read = (path) => new Client('read disputes').request(path, { headers: withKey(testKey) });

  step('6. Read: the list shows both Disputas, newest first, and filters by status');
  const all = await read('/disputes');
  check(
    all.status === 200 &&
      all.body.total === 2 &&
      all.body.page === 1 &&
      all.body.totalPages === 1 &&
      all.body.disputes.map((dispute) => dispute.id).join() ===
        [ctx.won.dispute.id, ctx.partial.dispute.id].join(),
    `GET /disputes answered ${describe(all)}; expected the two disputes, newest first.`,
  );
  check(
    all.body.summary?.heldCount === 0 && all.body.summary?.heldAmount === 0,
    `GET /disputes summary was ${JSON.stringify(all.body.summary)}; both are closed, so nothing is held.`,
  );
  const lost = await read('/disputes?status=LOST');
  check(
    lost.status === 200 &&
      lost.body.total === 1 &&
      lost.body.disputes[0]?.id === ctx.partial.dispute.id &&
      lost.body.disputes[0].payment?.id === ctx.partial.payment.id,
    `GET /disputes?status=LOST answered ${describe(lost)}; expected the lost one with its payment.`,
  );
  const page = await read('/disputes?limit=1&page=2');
  check(
    page.status === 200 &&
      page.body.totalPages === 2 &&
      page.body.disputes.length === 1 &&
      page.body.disputes[0].id === ctx.partial.dispute.id,
    `GET /disputes?limit=1&page=2 answered ${describe(page)}; expected the older dispute.`,
  );
  const one = await read(`/disputes/${ctx.won.dispute.id}`);
  check(
    one.status === 200 &&
      one.body.dispute?.status === 'WON' &&
      one.body.dispute.payment?.totalRefunded === 4000,
    `GET /disputes/:id answered ${describe(one)}; expected WON with the payment summary.`,
  );
}

// ---------------------------------------------------------------------------
// 7. Webhooks
// ---------------------------------------------------------------------------

async function scenarioWebhooks(ctx) {
  const { receiver } = ctx;
  const expected = [
    ['dispute.opened', ctx.partial.dispute.id, 'OPEN'],
    ['dispute.evidence_submitted', ctx.partial.dispute.id, 'UNDER_REVIEW'],
    ['dispute.lost', ctx.partial.dispute.id, 'LOST'],
    ['dispute.opened', ctx.won.dispute.id, 'OPEN'],
    ['dispute.won', ctx.won.dispute.id, 'WON'],
  ];
  const find = (type, id) =>
    receiver.deliveries.find((item) => item.body?.type === type && item.body?.data?.id === id);

  step('7. Webhooks: the four dispute.* events arrive with the Disputa and its payment');
  const deadline = Date.now() + WEBHOOK_WAIT_MS;
  // Os webhooks do pagamento lidos abaixo entram na espera tambem: o
  // payment.released sai pelo mesmo outbox e pode chegar depois dos dispute.*.
  const awaited = [
    ...expected,
    ['payment.released', ctx.partial.payment.id],
    ['payment.refunded', ctx.won.payment.id],
  ];
  const missing = () => awaited.filter(([type, id]) => !find(type, id));
  while (missing().length > 0 && Date.now() < deadline) {
    await sleep(500);
  }
  check(
    missing().length === 0,
    `After ${WEBHOOK_WAIT_MS}ms these dispute webhooks did not arrive: ${JSON.stringify(missing())}. Got ${JSON.stringify(receiver.deliveries.map((d) => [d.body?.type, d.body?.data?.id]))}.`,
  );
  for (const [type, id, status] of expected) {
    const { body } = find(type, id);
    check(
      body.version === 1 &&
        body.data.status === status &&
        body.data.environment === 'TEST' &&
        typeof body.data.storeId === 'string' &&
        body.data.payment?.paymentMethod === 'CREDIT_CARD' &&
        typeof body.data.respondBy === 'string',
      `${type} for ${id} is ${JSON.stringify(body)}; expected version 1, status ${status}, the payment summary.`,
    );
  }

  step('7. Webhooks: the payment webhooks carry the dispute summary');
  const released = receiver.deliveries.find(
    (item) =>
      item.body?.type === 'payment.released' && item.body?.data?.id === ctx.partial.payment.id,
  );
  check(
    released?.body?.data?.status === 'RELEASED' &&
      released.body.data.dispute?.id === ctx.partial.dispute.id &&
      released.body.data.dispute.status === 'LOST',
    `payment.released of the lost payment is ${JSON.stringify(released?.body)}; expected dispute LOST.`,
  );
  const refunded = receiver.deliveries.find(
    (item) => item.body?.type === 'payment.refunded' && item.body?.data?.id === ctx.won.payment.id,
  );
  check(
    refunded?.body?.data?.dispute?.status === 'WON',
    `payment.refunded of the won payment is ${JSON.stringify(refunded?.body)}; expected dispute WON.`,
  );
}

// ---------------------------------------------------------------------------
// 7b. Pagamento ja liberado, numa loja propria para nao mexer nas contas acima
// ---------------------------------------------------------------------------

async function scenarioReleased() {
  step('7b. Released: two cards released before the dispute, in a store of their own');
  const merchant = await createMerchant('released');
  await createStore(merchant, 'released');
  const key = await createApiKey(merchant, 'TEST');
  const won = await charge(key, 'released-win');
  const lost = await charge(key, 'released-lose');
  for (const payment of [won, lost]) {
    await new Client('release').ok(`/dev/simulate/${payment.id}/release`, {
      method: 'POST',
      headers: withKey(key),
    });
  }
  await checkBalance(merchant, { available: 19124, pending: 0, blocked: 0 }, 'After releasing');

  step('7b. Released: the dispute retains from available and the payment stays RELEASED');
  const openedWon = await openDispute(key, won.id);
  const openedLost = await openDispute(key, lost.id, { reason: 'duplicate' });
  for (const [label, opened, payment] of [
    ['win', openedWon, won],
    ['lose', openedLost, lost],
  ]) {
    check(
      opened.status === 200 &&
        opened.body?.dispute?.status === 'OPEN' &&
        opened.body.dispute.amount === 10000 &&
        opened.body.payment?.id === payment.id &&
        opened.body.payment.status === 'RELEASED' &&
        opened.body.payment.dispute?.status === 'OPEN',
      `Disputing the released card (${label}) answered ${describe(opened)}; expected 200 OPEN 10000 with the payment RELEASED.`,
    );
  }
  // 19.124 - 2 x (10.000 + 1.500): o segundo ja deixa o disponivel negativo.
  await checkBalance(
    merchant,
    { available: -3876, pending: 0, blocked: 20000 },
    'After disputing two released cards',
  );
  const refusedOpen = await refund(merchant, won.id, 1000, 'released-open');
  check(
    refusedOpen.status === 409 && errorCode(refusedOpen) === 'PAYMENT_DISPUTED',
    `Refunding a released card in dispute answered ${describe(refusedOpen)}; expected 409 PAYMENT_DISPUTED.`,
  );

  step('7b. Released: winning gives back to available, losing leaves blocked, both stay RELEASED');
  const winResult = await decide(key, openedWon.body.dispute.id, 'win');
  const loseResult = await decide(key, openedLost.body.dispute.id, 'lose');
  check(
    winResult.status === 200 &&
      winResult.body.dispute.status === 'WON' &&
      winResult.body.payment.status === 'RELEASED' &&
      loseResult.status === 200 &&
      loseResult.body.dispute.status === 'LOST' &&
      loseResult.body.payment.status === 'RELEASED',
    `The outcomes answered ${describe(winResult)} and ${describe(loseResult)}; expected WON and LOST on RELEASED payments.`,
  );
  await checkBalance(merchant, { available: 6124, pending: 0, blocked: 0 }, 'After the outcomes');

  step('7b. Released: the won card refunds from available again; the lost one refuses');
  const refundWon = await refund(merchant, won.id, 4000, 'released-won');
  check(
    refundWon.status === 201 &&
      refundWon.body?.payment?.totalRefunded === 4000 &&
      refundWon.body.payment.dispute?.status === 'WON',
    `Refunding the won released card answered ${describe(refundWon)}; expected 201.`,
  );
  // 4.000 de 10.000 devolvem 175 da taxa de 438: saem 3.825 do disponivel.
  await checkBalance(
    merchant,
    { available: 2299, pending: 0, blocked: 0 },
    'After refunding the won released card',
  );
  const refundLost = await refund(merchant, lost.id, 1000, 'released-lost');
  check(
    refundLost.status === 409 && errorCode(refundLost) === 'PAYMENT_DISPUTED',
    `Refunding the lost released card answered ${describe(refundLost)}; expected 409 PAYMENT_DISPUTED.`,
  );
}

// ---------------------------------------------------------------------------
// 7c. A mesa decide, numa loja propria para nao mexer nas contas acima
// ---------------------------------------------------------------------------

async function scenarioDesk(ctx) {
  const { receiver } = ctx;

  step('7c. Desk: one Disputa answered (UNDER_REVIEW) and one still OPEN, in a store of its own');
  const merchant = await createMerchant('desk');
  const storeId = await createStore(merchant, 'desk');
  const key = await createApiKey(merchant, 'TEST');
  await new Client('desk webhook').ok('/webhooks', {
    method: 'POST',
    headers: withKey(key),
    body: { url: receiver.url, events: ['dispute.won'] },
  });
  const answered = (await openDispute(key, (await charge(key, 'desk-answered')).id)).body.dispute;
  const waiting = (await openDispute(key, (await charge(key, 'desk-waiting')).id)).body.dispute;
  const evidence = await submitEvidence(key, answered.id, {
    text: 'Entregue e assinado pela compradora.',
    trackingCode: 'BR998877',
  });
  check(
    evidence.status === 200 && evidence.body.dispute.status === 'UNDER_REVIEW',
    `The evidence answered ${describe(evidence)}; expected UNDER_REVIEW.`,
  );
  await checkBalance(
    merchant,
    { available: -23000, pending: 19124, blocked: 20000 },
    'Two Disputas open in the desk store',
  );

  step('7c. Desk: the operator logs in');
  const operator = await createOperator('dispute');
  const desk = operator.client;
  const { operator: me } = await desk.ok('/operator/auth/login', {
    method: 'POST',
    body: { email: operator.email, password: operator.password },
  });
  check(typeof me?.id === 'string', `The operator login answered ${JSON.stringify(me)}.`);

  step('7c. Desk: the queue filters by store, status and environment, and counts the open ones');
  const byStore = await desk.ok(`/operator/disputes?storeId=${storeId}`);
  check(
    byStore.total === 2 &&
      JSON.stringify(byStore.data.map((item) => item.id)) ===
        JSON.stringify([waiting.id, answered.id]) &&
      byStore.data.every(
        (item) => item.store?.id === storeId && item.environment === 'TEST' && item.payment?.id,
      ),
    `The desk queue of the store is ${JSON.stringify(byStore)}; expected the two Disputas, newest first, with store and payment.`,
  );
  const underReview = await desk.ok(`/operator/disputes?storeId=${storeId}&status=UNDER_REVIEW`);
  check(
    underReview.total === 1 && underReview.data[0]?.id === answered.id,
    `The UNDER_REVIEW filter is ${JSON.stringify(underReview)}; expected only ${answered.id}.`,
  );
  const live = await desk.ok(`/operator/disputes?storeId=${storeId}&environment=LIVE`);
  check(live.total === 0, `The LIVE filter of a TEST-only store counted ${live.total}.`);
  const openCount = await desk.ok(
    `/operator/disputes?storeId=${storeId}&environment=TEST&status=OPEN,UNDER_REVIEW&limit=1`,
  );
  check(
    openCount.total === 2 && openCount.data.length === 1,
    `The store count of open Disputas is ${JSON.stringify(openCount)}; expected total 2 on a page of 1.`,
  );
  const everyStore = await desk.ok('/operator/disputes?status=UNDER_REVIEW&limit=100');
  check(
    everyStore.data.some((item) => item.id === answered.id) &&
      everyStore.data.every((item) => item.status === 'UNDER_REVIEW'),
    `The unfiltered UNDER_REVIEW queue does not hold ${answered.id}: ${JSON.stringify(everyStore.data.map((item) => item.id))}.`,
  );

  step('7c. Desk: the detail shows the payment, the raw reason, the deadline and the Evidencia');
  const { dispute: detail } = await desk.ok(`/operator/disputes/${answered.id}`);
  check(
    detail.reason === 'fraudulent' &&
      detail.status === 'UNDER_REVIEW' &&
      detail.respondBy === answered.respondBy &&
      detail.evidence?.text === 'Entregue e assinado pela compradora.' &&
      detail.evidence.trackingCode === 'BR998877' &&
      detail.payment?.id === answered.paymentId &&
      detail.store?.id === storeId,
    `GET /operator/disputes/:id read ${JSON.stringify(detail)}; expected the payment, fraudulent, the deadline and the evidence.`,
  );

  step('7c. Desk: deciding an OPEN Disputa is 409, and nothing moves');
  const early = await desk.request(`/operator/disputes/${waiting.id}/decision`, {
    method: 'POST',
    body: { outcome: 'LOST', environment: 'TEST', reason: `smoke dispute early ${runId}` },
  });
  check(
    early.status === 409 && errorCode(early) === 'DISPUTE_NOT_UNDER_REVIEW',
    `Deciding the OPEN Disputa answered ${describe(early)}; expected 409 DISPUTE_NOT_UNDER_REVIEW.`,
  );

  step('7c. Desk: deciding without a reason is 422, and in the other environment is refused');
  const noReason = await desk.request(`/operator/disputes/${answered.id}/decision`, {
    method: 'POST',
    body: { outcome: 'WON', environment: 'TEST', reason: '   ' },
  });
  check(
    noReason.status === 422 && errorCode(noReason) === 'OPERATOR_DECISION_REASON_REQUIRED',
    `Deciding without a reason answered ${describe(noReason)}; expected 422.`,
  );
  const otherLedger = await desk.request(`/operator/disputes/${answered.id}/decision`, {
    method: 'POST',
    body: { outcome: 'WON', environment: 'LIVE', reason: `smoke dispute ledger ${runId}` },
  });
  check(
    otherLedger.status === 422 && errorCode(otherLedger) === 'LIVE_ENVIRONMENT_NOT_ALLOWED',
    `Deciding with the wrong environment answered ${describe(otherLedger)}; expected 422.`,
  );
  await checkBalance(
    merchant,
    { available: -23000, pending: 19124, blocked: 20000 },
    'After the refused decisions',
  );

  step('7c. Desk: deciding WON with a reason gives the amount back, with the operator as author');
  const reason = `smoke dispute desk won ${runId}`;
  const decided = await desk.request(`/operator/disputes/${answered.id}/decision`, {
    method: 'POST',
    body: { outcome: 'WON', environment: 'TEST', reason },
  });
  check(
    decided.status === 200 &&
      decided.body.dispute?.status === 'WON' &&
      decided.body.dispute.decision?.by === 'OPERATOR' &&
      decided.body.dispute.decision.operatorId === me.id &&
      decided.body.dispute.decision.reason === reason &&
      decided.body.payment?.dispute?.status === 'WON',
    `The desk decision answered ${describe(decided)}; expected 200 WON by OPERATOR ${me.id} with the reason.`,
  );
  await checkBalance(
    merchant,
    { available: -13000, pending: 19124, blocked: 10000 },
    'After the desk decided WON',
  );
  const [wonEntry] = await ledger(merchant, 'DISPUTE_WON');
  check(
    wonEntry?.amount === 10000 && wonEntry.referenceId === answered.id,
    `The statement has ${JSON.stringify(wonEntry)}; expected DISPUTE_WON 10000 on ${answered.id}.`,
  );
  const merchantRead = await new Client('desk merchant read').ok(`/disputes/${answered.id}`, {
    headers: withKey(key),
  });
  check(
    merchantRead.dispute.status === 'WON' && merchantRead.dispute.decision?.by === 'OPERATOR',
    `The merchant reads ${JSON.stringify(merchantRead.dispute)}; expected WON by OPERATOR.`,
  );

  step('7c. Desk: a second decision is 409');
  const again = await desk.request(`/operator/disputes/${answered.id}/decision`, {
    method: 'POST',
    body: { outcome: 'LOST', environment: 'TEST', reason: `smoke dispute again ${runId}` },
  });
  check(
    again.status === 409 && errorCode(again) === 'DISPUTE_NOT_UNDER_REVIEW',
    `A second decision answered ${describe(again)}; expected 409 DISPUTE_NOT_UNDER_REVIEW.`,
  );

  step('7c. Desk: the decision is on the trail, with operator, outcome, reason and Disputa');
  const trail = await desk.ok(`/operator/audit-logs?operatorId=${me.id}&limit=100`);
  const lines = trail.data.filter((line) => line.action.startsWith('store.dispute_'));
  check(
    lines.length === 1 &&
      lines[0].action === 'store.dispute_won' &&
      lines[0].operatorId === me.id &&
      lines[0].targetType === 'store' &&
      lines[0].targetId === storeId &&
      lines[0].reason === reason &&
      lines[0].before?.disputeStatus === 'UNDER_REVIEW' &&
      lines[0].after?.disputeId === answered.id &&
      lines[0].after.disputeStatus === 'WON' &&
      lines[0].after.amount === 10000 &&
      lines[0].after.environment === 'TEST',
    `The trail has ${JSON.stringify(lines)}; expected one store.dispute_won line with the reason and the Disputa.`,
  );

  step('7c. Desk: dispute.won arrives with the operator as author');
  const deadline = Date.now() + WEBHOOK_WAIT_MS;
  const find = () =>
    receiver.deliveries.find(
      (item) => item.body?.type === 'dispute.won' && item.body?.data?.id === answered.id,
    );
  while (!find() && Date.now() < deadline) {
    await sleep(500);
  }
  const won = find();
  check(
    won?.body?.data?.decision?.by === 'OPERATOR' && won.body.data.decision.reason === reason,
    `dispute.won of the desk decision is ${JSON.stringify(won?.body)}; expected the operator decision.`,
  );
}

// ---------------------------------------------------------------------------
// 8. Isolamento entre TEST e LIVE, e entre lojas
// ---------------------------------------------------------------------------

async function scenarioIsolation(ctx) {
  const { merchant, storeId, testKey } = ctx;

  step('8. Isolation: the desk approves the store in LIVE');
  const operator = await createOperator('live');
  const desk = operator.client;
  await desk.ok('/operator/auth/login', {
    method: 'POST',
    body: { email: operator.email, password: operator.password },
  });
  await merchant.client.ok(`/stores/${storeId}/live-request`, { method: 'POST' });
  await desk.ok(`/operator/stores/${storeId}/live-status`, {
    method: 'POST',
    body: { decision: 'approve', reason: `smoke dispute approve ${runId}` },
  });
  const liveKey = await createApiKey(merchant, 'LIVE');

  step('8. Isolation: a LIVE key does not see the TEST Disputas');
  const liveList = await new Client('live list').request('/disputes', {
    headers: withKey(liveKey),
  });
  check(
    liveList.status === 200 && liveList.body.total === 0,
    `GET /disputes with the LIVE key answered ${describe(liveList)}; expected an empty list.`,
  );
  const liveRead = await new Client('live read').request(`/disputes/${ctx.won.dispute.id}`, {
    headers: withKey(liveKey),
  });
  check(
    liveRead.status === 404 && errorCode(liveRead) === 'DISPUTE_NOT_FOUND',
    `GET /disputes/:id of a TEST dispute with the LIVE key answered ${describe(liveRead)}; expected 404.`,
  );
  const liveDecide = await decide(liveKey, ctx.won.dispute.id, 'lose');
  check(
    liveDecide.status === 404 && errorCode(liveDecide) === 'DISPUTE_NOT_FOUND',
    `simulate/lose on a TEST dispute with the LIVE key answered ${describe(liveDecide)}; expected 404.`,
  );

  step('8. Isolation: the dispute simulation is refused in LIVE, and across environments');
  const liveCard = await charge(liveKey, 'live');
  check(liveCard.environment === 'LIVE', `The LIVE card was created in ${liveCard.environment}.`);
  const inLive = await openDispute(liveKey, liveCard.id);
  check(
    inLive.status === 422 && errorCode(inLive) === 'LIVE_ENVIRONMENT_NOT_ALLOWED',
    `simulate/dispute in LIVE answered ${describe(inLive)}; expected 422 LIVE_ENVIRONMENT_NOT_ALLOWED.`,
  );
  const crossed = await openDispute(testKey, liveCard.id);
  check(
    crossed.status === 422 && errorCode(crossed) === 'LIVE_ENVIRONMENT_NOT_ALLOWED',
    `simulate/dispute with the TEST key on a LIVE card answered ${describe(crossed)}; expected 422.`,
  );
  const liveBalance = await new Client('live account').ok('/accounts/me', {
    headers: withKey(liveKey),
  });
  check(
    liveBalance.account.blocked === 0 && liveBalance.account.available === 0,
    `The LIVE balance moved: ${JSON.stringify(liveBalance.account)}.`,
  );

  step('8. Isolation: another store does not see this store Disputas');
  const other = await createMerchant('other');
  await createStore(other, 'other');
  const otherKey = await createApiKey(other, 'TEST');
  const otherRead = await new Client('other read').request(`/disputes/${ctx.won.dispute.id}`, {
    headers: withKey(otherKey),
  });
  const otherEvidence = await submitEvidence(otherKey, ctx.won.dispute.id, {
    text: 'Nao e minha.',
  });
  check(
    otherRead.status === 404 && otherEvidence.status === 404,
    `Another store answered ${describe(otherRead)} and ${describe(otherEvidence)}; expected 404 for both.`,
  );
}

// ---------------------------------------------------------------------------
// 9. O Cartao de teste que contesta, aberto pelo DisputeJob
// ---------------------------------------------------------------------------

/** O checkout publico, sem credencial, como o navegador do comprador. */
async function checkoutCard(apiKey, label, number) {
  const session = await new Client(`checkout ${label}`).request('/checkout-sessions', {
    method: 'POST',
    headers: { ...withKey(apiKey), 'Idempotency-Key': `dispute-checkout-${label}-${runId}` },
    body: { amount: 10000, customerCollectionMode: 'GUEST', paymentMethods: ['CREDIT_CARD'] },
  });
  check(
    session.status === 201 && typeof session.body?.checkoutToken === 'string',
    `Checkout session ${label} answered ${describe(session)}.`,
  );
  const fulfilled = await new Client(`buyer ${label}`).request(
    `/checkout-sessions/${encodeURIComponent(session.body.checkoutToken)}/fulfill`,
    {
      method: 'POST',
      body: {
        customer: { name: 'Ana Ribeiro' },
        paymentMethod: 'CREDIT_CARD',
        card: cardBody(number),
      },
    },
  );
  check(
    fulfilled.status === 200 && fulfilled.body?.sessionStatus === 'COMPLETED',
    `The checkout card ${label} answered ${describe(fulfilled)}; expected 200 COMPLETED.`,
  );
  return fulfilled.body.payment;
}

async function scheduleOf(paymentId) {
  return db().payment.findUnique({
    where: { id: paymentId },
    select: { paidAt: true, disputeScheduledAt: true },
  });
}

/** O atalho do smoke: o marcador vence agora, em vez de daqui a 2 minutos. */
async function makeScheduleDue(paymentId) {
  await db().payment.update({
    where: { id: paymentId },
    data: { disputeScheduledAt: new Date(Date.now() - 1000) },
  });
}

/** O atalho do smoke: o Prazo de resposta vence agora, em vez de daqui a 7 dias. */
async function makeDeadlineDue(disputeId) {
  await db().dispute.update({
    where: { id: disputeId },
    data: { respondBy: new Date(Date.now() - 1000) },
  });
}

/** Espera um job agir: o `probe` devolve o resultado, ou nada enquanto nao. */
async function waitForJob(
  label,
  probe,
  { job = 'DisputeJob', cron = 'WORKER_CRON_DISPUTES', waitMs = JOB_WAIT_MS } = {},
) {
  const deadline = Date.now() + waitMs;
  let result = await probe();
  while (!result && Date.now() < deadline) {
    await sleep(500);
    result = await probe();
  }
  check(
    Boolean(result),
    `After ${waitMs}ms the ${job} did not ${label}. Is the worker up with ${cron}?`,
  );
  return result;
}

async function readDispute(apiKey, disputeId) {
  const { dispute } = await new Client('read dispute').ok(`/disputes/${disputeId}`, {
    headers: withKey(apiKey),
  });
  return dispute;
}

async function scenarioScheduled(ctx) {
  const { receiver } = ctx;

  step('9. Scheduled: a store of its own, enabled in LIVE, with a dispute webhook in TEST');
  const merchant = await createMerchant('clock');
  const storeId = await createStore(merchant, 'clock');
  const testKey = await createApiKey(merchant, 'TEST');
  await new Client('clock webhook').ok('/webhooks', {
    method: 'POST',
    headers: withKey(testKey),
    body: { url: receiver.url, events: DISPUTE_EVENTS },
  });
  const operator = await createOperator('clock');
  const desk = operator.client;
  await desk.ok('/operator/auth/login', {
    method: 'POST',
    body: { email: operator.email, password: operator.password },
  });
  await merchant.client.ok(`/stores/${storeId}/live-request`, { method: 'POST' });
  await desk.ok(`/operator/stores/${storeId}/live-status`, {
    method: 'POST',
    body: { decision: 'approve', reason: `smoke dispute clock ${runId}` },
  });
  const liveKey = await createApiKey(merchant, 'LIVE');

  step('9. Scheduled: 4000000000000259 approves in TEST and LIVE, by the API and the checkout');
  const approved = {
    apiTest: await charge(testKey, 'clock-api-test', { number: CONTESTED_CARD }),
    apiLive: await charge(liveKey, 'clock-api-live', { number: CONTESTED_CARD }),
    checkoutTest: await checkoutCard(testKey, 'clock-test', CONTESTED_CARD),
    checkoutLive: await checkoutCard(liveKey, 'clock-live', CONTESTED_CARD),
    refunded: await charge(testKey, 'clock-refunded', { number: CONTESTED_CARD }),
  };
  for (const [label, payment] of Object.entries(approved)) {
    check(
      payment?.status === 'CONFIRMED' &&
        payment.card?.brand === 'VISA' &&
        payment.card.last4 === '0259' &&
        !payment.dispute &&
        payment.environment === (label.endsWith('Live') ? 'LIVE' : 'TEST'),
      `The contested card (${label}) is ${JSON.stringify(payment)}; expected CONFIRMED VISA 0259 without dispute.`,
    );
    const row = await scheduleOf(payment.id);
    check(
      row?.disputeScheduledAt instanceof Date &&
        row.disputeScheduledAt.getTime() - row.paidAt.getTime() === 2 * 60 * 1000,
      `The contested card (${label}) stored ${JSON.stringify(row)}; expected disputeScheduledAt 2 minutes after paidAt.`,
    );
  }
  const plain = await charge(testKey, 'clock-plain');
  check(
    (await scheduleOf(plain.id))?.disputeScheduledAt === null,
    'A 4242 card stored a disputeScheduledAt; only the contested card schedules a Dispute.',
  );

  step('9. Scheduled: one TEST card is refunded in part, another in full, before the issuer');
  const partial = await refund(merchant, approved.apiTest.id, 2500, 'clock-partial');
  const full = await refund(merchant, approved.refunded.id, 10000, 'clock-full');
  check(
    partial.status === 201 && full.status === 201,
    `The refunds answered ${describe(partial)} and ${describe(full)}.`,
  );
  // 7.172 + 9.562 do checkout + 9.562 da 4242; o totalmente estornado zera.
  await checkBalance(
    merchant,
    { available: 0, pending: 26296, blocked: 0 },
    'Before the scheduled disputes',
  );

  step('9. Scheduled: with the marker due, the DisputeJob opens the Disputas, in TEST and LIVE');
  for (const payment of Object.values(approved)) {
    await makeScheduleDue(payment.id);
  }
  const opened = {};
  for (const [label, key] of [
    ['apiTest', testKey],
    ['apiLive', liveKey],
    ['checkoutTest', testKey],
    ['checkoutLive', liveKey],
  ]) {
    const payment = await waitForJob(`open the Dispute of ${label}`, async () => {
      const read = await readPayment(key, approved[label].id);
      return read.dispute ? read : null;
    });
    opened[label] = await readDispute(key, payment.dispute.id);
  }
  const expectedAmount = {
    apiTest: 7500,
    apiLive: 10000,
    checkoutTest: 10000,
    checkoutLive: 10000,
  };
  for (const [label, dispute] of Object.entries(opened)) {
    check(
      dispute.status === 'OPEN' &&
        dispute.reason === 'fraudulent' &&
        dispute.amount === expectedAmount[label] &&
        dispute.fee === 1500 &&
        dispute.environment === (label.endsWith('Live') ? 'LIVE' : 'TEST') &&
        dispute.payment?.status === 'CONFIRMED',
      `The scheduled Dispute (${label}) is ${JSON.stringify(dispute)}; expected OPEN fraudulent ${expectedAmount[label]} with fee 1500.`,
    );
    check(
      (await scheduleOf(approved[label].id))?.disputeScheduledAt === null,
      `The marker of ${label} is still set after the Dispute opened.`,
    );
  }

  step('9. Scheduled: the same money as the simulation, on the balance and the statement');
  // 27.046 pendentes ficam; saem do disponivel 7.500 + 10.000 e duas tarifas.
  await checkBalance(
    merchant,
    { available: -20500, pending: 26296, blocked: 17500 },
    'After the scheduled disputes in TEST',
  );
  const liveAccount = await new Client('clock live account').ok('/accounts/me', {
    headers: withKey(liveKey),
  });
  check(
    liveAccount.account.available === -23000 &&
      liveAccount.account.pending === 19124 &&
      liveAccount.account.blocked === 20000,
    `The LIVE balance is ${JSON.stringify(liveAccount.account)}; expected available -23000, pending 19124, blocked 20000.`,
  );
  const openedEntries = await ledger(merchant, 'DISPUTE_OPENED');
  const feeEntries = await ledger(merchant, 'FEE_CHARGED');
  for (const label of ['apiTest', 'checkoutTest']) {
    const dispute = opened[label];
    const entry = openedEntries.find((item) => item.referenceId === dispute.id);
    const fee = feeEntries.find((item) => item.referenceId === dispute.id);
    check(
      entry?.amount === dispute.amount &&
        entry.referenceType === 'DISPUTE' &&
        fee?.amount === 1500 &&
        fee.referenceType === 'DISPUTE',
      `The statement of ${label} has ${JSON.stringify({ entry, fee })}; expected DISPUTE_OPENED ${dispute.amount} and FEE_CHARGED 1500.`,
    );
  }

  step('9. Scheduled: the fully refunded card only loses the marker');
  await waitForJob('clear the marker of the fully refunded card', async () => {
    const row = await scheduleOf(approved.refunded.id);
    return row?.disputeScheduledAt === null;
  });
  const refundedRead = await readPayment(testKey, approved.refunded.id);
  check(
    refundedRead.status === 'REFUNDED' && refundedRead.dispute === null,
    `The fully refunded card reads ${JSON.stringify(refundedRead)}; expected REFUNDED without dispute.`,
  );

  ctx.clock = { merchant, testKey, liveKey, opened };
}

// ---------------------------------------------------------------------------
// 10. Perda no prazo, com o respondBy voltado no banco
// ---------------------------------------------------------------------------

async function scenarioDeadline(ctx) {
  const { merchant, testKey, liveKey, opened } = ctx.clock;
  const { receiver } = ctx;

  step('10. Deadline: one TEST Disputa answers, the other does not; both deadlines pass');
  const answered = await submitEvidence(testKey, opened.checkoutTest.id, {
    text: 'Entregue no endereco do comprador.',
  });
  check(
    answered.status === 200 && answered.body?.dispute?.status === 'UNDER_REVIEW',
    `The evidence answered ${describe(answered)}; expected UNDER_REVIEW.`,
  );
  for (const dispute of [opened.apiTest, opened.checkoutTest, opened.apiLive]) {
    await makeDeadlineDue(dispute.id);
  }

  step('10. Deadline: late evidence is 409 DISPUTE_NOT_OPEN, whether or not the job ran');
  const late = await submitEvidence(testKey, opened.apiTest.id, { text: 'Tarde demais.' });
  check(
    late.status === 409 && errorCode(late) === 'DISPUTE_NOT_OPEN',
    `Evidence past the deadline answered ${describe(late)}; expected 409 DISPUTE_NOT_OPEN.`,
  );

  step('10. Deadline: the DisputeJob loses the OPEN ones, by the system, in TEST and LIVE');
  for (const [label, key] of [
    ['apiTest', testKey],
    ['apiLive', liveKey],
  ]) {
    const lost = await waitForJob(`lose the overdue Dispute ${label}`, async () => {
      const dispute = await readDispute(key, opened[label].id);
      return dispute.status === 'LOST' ? dispute : null;
    });
    check(
      lost.decision?.by === 'SYSTEM' &&
        lost.decision.operatorId === null &&
        lost.decision.reason === DEADLINE_REASON &&
        typeof lost.closedAt === 'string' &&
        lost.evidence === null,
      `The overdue Dispute (${label}) is ${JSON.stringify(lost)}; expected LOST by SYSTEM with "${DEADLINE_REASON}".`,
    );
  }
  // Uma volta a mais do job: a UNDER_REVIEW continua com a mesa.
  await sleep(2000);
  const underReview = await readDispute(testKey, opened.checkoutTest.id);
  check(
    underReview.status === 'UNDER_REVIEW' && underReview.decision === null,
    `The answered Dispute past its deadline is ${JSON.stringify(underReview)}; expected UNDER_REVIEW untouched.`,
  );

  step('10. Deadline: the lost amount leaves blocked for good, with DISPUTE_LOST');
  await checkBalance(
    merchant,
    { available: -20500, pending: 26296, blocked: 10000 },
    'After losing at the deadline',
  );
  const [lostEntry] = (await ledger(merchant, 'DISPUTE_LOST')).filter(
    (item) => item.referenceId === opened.apiTest.id,
  );
  check(
    lostEntry?.amount === 7500 && lostEntry.referenceType === 'DISPUTE',
    `The statement has ${JSON.stringify(lostEntry)}; expected DISPUTE_LOST 7500.`,
  );
  const liveAccount = await new Client('clock live account').ok('/accounts/me', {
    headers: withKey(liveKey),
  });
  check(
    liveAccount.account.blocked === 10000 && liveAccount.account.available === -23000,
    `The LIVE balance after the deadline is ${JSON.stringify(liveAccount.account)}; expected blocked 10000.`,
  );

  step('10. Deadline: dispute.opened and dispute.lost arrive for the scheduled TEST Disputa');
  const find = (type, id) =>
    receiver.deliveries.find((item) => item.body?.type === type && item.body?.data?.id === id);
  const deadline = Date.now() + WEBHOOK_WAIT_MS;
  const awaited = [
    ['dispute.opened', opened.apiTest.id],
    ['dispute.lost', opened.apiTest.id],
  ];
  const missing = () => awaited.filter(([type, id]) => !find(type, id));
  while (missing().length > 0 && Date.now() < deadline) {
    await sleep(500);
  }
  check(
    missing().length === 0,
    `After ${WEBHOOK_WAIT_MS}ms these webhooks did not arrive: ${JSON.stringify(missing())}.`,
  );
  const lostEvent = find('dispute.lost', opened.apiTest.id)?.body;
  check(
    lostEvent?.data?.status === 'LOST' &&
      lostEvent.data.decision?.by === 'SYSTEM' &&
      lostEvent.data.decision.reason === DEADLINE_REASON,
    `dispute.lost is ${JSON.stringify(lostEvent)}; expected LOST by SYSTEM.`,
  );
}

// ---------------------------------------------------------------------------
// 11. Suspeita de Indice de Disputa (docs/adr/0017)
// ---------------------------------------------------------------------------

/** Uma loja LIVE com `count` cartoes contestados, ja com as Disputas abertas. */
async function contestedStore(desk, label, count) {
  const merchant = await createMerchant(label);
  const storeId = await createStore(merchant, label);
  await merchant.client.ok(`/stores/${storeId}/live-request`, { method: 'POST' });
  await desk.ok(`/operator/stores/${storeId}/live-status`, {
    method: 'POST',
    body: { decision: 'approve', reason: `smoke dispute ${label} ${runId}` },
  });
  const liveKey = await createApiKey(merchant, 'LIVE');

  const paymentIds = [];
  for (let index = 1; index <= count; index += 1) {
    const payment = await charge(liveKey, `${label}-${index}`, { number: CONTESTED_CARD });
    check(
      payment.status === 'CONFIRMED' && payment.environment === 'LIVE',
      `The contested card ${label}-${index} is ${payment.status} in ${payment.environment}; expected CONFIRMED in LIVE.`,
    );
    paymentIds.push(payment.id);
  }
  for (const paymentId of paymentIds) {
    await makeScheduleDue(paymentId);
  }
  await waitForJob(`open the ${count} Disputes of ${label}`, async () => {
    const list = await new Client(`${label} disputes`).ok('/disputes', {
      headers: withKey(liveKey),
    });
    return list.total === count;
  });
  return { storeId, paymentIds };
}

async function scenarioDisputeRate() {
  step('11. Risk: the desk approves two stores in LIVE, with 2 and with 3 contested cards');
  const operator = await createOperator('risk');
  const desk = operator.client;
  const { operator: me } = await desk.ok('/operator/auth/login', {
    method: 'POST',
    body: { email: operator.email, password: operator.password },
  });
  // A de 2 vem antes: quando a de 3 levanta, a varredura ja viu as duas Disputas dela.
  const two = await contestedStore(desk, 'risk-two', 2);
  const three = await contestedStore(desk, 'risk-three', 3);
  const suspicionsOf = async (storeId) =>
    (await desk.ok(`/operator/stores/${storeId}/suspicions`)).data;

  step('11. Risk: 3 Disputas over 3 approved cards raise a DISPUTE_RATE Suspicion');
  const suspicion = await waitForJob(
    'raise the DISPUTE_RATE Suspicion',
    async () => (await suspicionsOf(three.storeId))[0],
    { job: 'RiskSweepJob', cron: 'WORKER_CRON_RISK_SWEEP', waitMs: RISK_SWEEP_WAIT_MS },
  );
  const { evidence } = suspicion;
  check(
    suspicion.type === 'DISPUTE_RATE' &&
      suspicion.status === 'OPEN' &&
      evidence.measure === 10000 &&
      evidence.storeAverage === 0 &&
      evidence.floor === 150 &&
      evidence.threshold === 150 &&
      evidence.reference === 'FLOOR' &&
      evidence.sampleSize === 3 &&
      Date.parse(evidence.windowEnd) - Date.parse(evidence.windowStart) === 30 * DAY_MS &&
      JSON.stringify([...evidence.paymentIds].sort()) ===
        JSON.stringify([...three.paymentIds].sort()),
    `The Suspicion is ${JSON.stringify(suspicion)}; expected OPEN DISPUTE_RATE, 10000 of 3 cards against the floor 150, in 30 days, with ${JSON.stringify(three.paymentIds)}.`,
  );

  step('11. Risk: the desk dismisses it, and the trail says the type');
  const reason = `smoke dispute rate dismissed ${runId}`;
  const dismissed = await desk.ok(`/operator/suspicions/${suspicion.id}/decision`, {
    method: 'POST',
    body: { verdict: 'dismissed', reason },
  });
  check(
    dismissed.suspicion?.status === 'DISMISSED' && dismissed.suspicion.reason === reason,
    `The decision answered ${JSON.stringify(dismissed)}; expected DISMISSED with the reason.`,
  );
  const trail = await desk.ok(`/operator/audit-logs?operatorId=${me.id}&limit=100`);
  const line = trail.data.find((item) => item.action === 'store.suspicion_dismissed');
  check(
    line?.after?.suspicionId === suspicion.id &&
      line.after.type === 'DISPUTE_RATE' &&
      line.targetId === three.storeId &&
      line.reason === reason,
    `The trail has ${JSON.stringify(line)}; expected store.suspicion_dismissed of DISPUTE_RATE.`,
  );

  step('11. Risk: the same Disputas do not raise it again, and 2 Disputas raise nothing');
  await sleep(3000);
  const after = await suspicionsOf(three.storeId);
  check(
    after.length === 1 && after[0].id === suspicion.id && after[0].status === 'DISMISSED',
    `After more sweeps the store has ${JSON.stringify(after.map((item) => [item.type, item.id, item.status]))}; expected only ${suspicion.id}, DISMISSED.`,
  );
  const ofTwo = await suspicionsOf(two.storeId);
  check(
    ofTwo.length === 0,
    `The store with 2 Disputas has ${JSON.stringify(ofTwo.map((item) => [item.type, item.evidence]))}; expected no Suspicion.`,
  );
}

async function run() {
  const startedAt = Date.now();
  step(`Using API ${API_URL}`);

  const receiver = await startWebhookReceiver({ port: WEBHOOK_PORT, label: 'dispute webhook' });
  try {
    const merchant = await createMerchant('main');
    const storeId = await createStore(merchant, 'main');
    const testKey = await createApiKey(merchant, 'TEST');
    await new Client('webhook').ok('/webhooks', {
      method: 'POST',
      headers: withKey(testKey),
      body: {
        url: receiver.url,
        events: [...DISPUTE_EVENTS, 'payment.released', 'payment.refunded'],
      },
    });

    const ctx = { merchant, storeId, testKey, receiver };
    await scenarioOpen(ctx);
    await scenarioConflicts(ctx);
    await scenarioEvidence(ctx);
    await scenarioOutcomes(ctx);
    await scenarioCompensation(ctx);
    await scenarioRead(ctx);
    await scenarioWebhooks(ctx);
    await scenarioReleased();
    await scenarioDesk(ctx);
    await scenarioIsolation(ctx);
    await scenarioScheduled(ctx);
    await scenarioDeadline(ctx);
    await scenarioDisputeRate();
  } finally {
    await receiver.close();
    await prisma?.$disconnect();
  }

  step(`Smoke flow completed: ${assertions()} assertions in ${Date.now() - startedAt}ms`);
}

try {
  await run();
} catch (error) {
  console.error(`[smoke:dispute] FAILED after ${assertions()} assertions: ${formatError(error)}`);
  process.exitCode = 1;
}
