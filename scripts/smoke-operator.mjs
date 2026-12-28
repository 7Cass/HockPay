import { randomInt } from 'node:crypto';
import {
  SmokeError,
  buildCpf,
  createSmokeKit,
  describeResponse as describe,
  errorCode,
  formatError,
  pollUntil,
  sleep,
} from './smoke/lib/smoke-utils.mjs';

/**
 * A mesa do operador, ponta a ponta, contra a API e o banco de verdade.
 *
 * A mesa escreve no ledger e decide quem opera em LIVE; os specs dela usam
 * repositorio em memoria ou Prisma isolado. Este smoke e o unico lugar que
 * exercita a rota, o guard, o use case, a query do Prisma e a trilha juntos.
 *
 * Nada aqui escreve direto no banco. O unico atalho e `operator-create.mjs`,
 * porque a mesa nao tem cadastro publico -- o operador nasce por script, como
 * nasce em qualquer ambiente.
 *
 * Os valores esperados sao literais tirados dos dados que o proprio smoke cria
 * (taxa de 2,5% + 50 centavos sobre 10.000 sao 300, nao "o que a FeePolicy
 * disser"). O operador A nasce aqui, entao a trilha dele e exatamente a lista
 * de acoes deste script, na ordem.
 */

const API_URL = process.env.HOCKPAY_API_URL ?? 'http://localhost:3000/api/v1';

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
} = createSmokeKit({ suite: 'operator', apiUrl: API_URL, runId, title: 'Operator', slug: 'op' });

// ---------------------------------------------------------------------------
// 1. Fronteira de autenticacao
// ---------------------------------------------------------------------------

async function scenarioAuthBoundary(ctx) {
  step('1. Auth boundary: operator login sets its own cookies');
  const { operatorA, merchant, storeId, testKey } = ctx;

  const login = await operatorA.client.request('/operator/auth/login', {
    method: 'POST',
    body: { email: operatorA.email, password: operatorA.password },
  });
  check(login.status === 200, `Operator login answered ${describe(login)}`);
  check(
    operatorA.client.cookies.has('hockpay_op_at') && operatorA.client.cookies.has('hockpay_op_rt'),
    `Operator login set ${[...operatorA.client.cookies.keys()].join(', ')}; expected hockpay_op_at and hockpay_op_rt.`,
  );
  check(
    !operatorA.client.cookies.has('hockpay_at'),
    'Operator login set the merchant cookie hockpay_at.',
  );
  check(
    login.body?.operator?.email === operatorA.email,
    `Operator login returned ${JSON.stringify(login.body?.operator)}.`,
  );
  operatorA.id = login.body.operator.id;

  const me = await operatorA.client.request('/operator/me');
  check(
    me.status === 200 && me.body?.id === operatorA.id,
    `GET /operator/me with the operator session answered ${describe(me)}`,
  );

  step('1. Auth boundary: merchant session, merchant token and API key are refused');
  const merchantToken = merchant.client.cookies.get('hockpay_at');
  const operatorRoutes = [
    ['GET', '/operator/me'],
    ['GET', '/operator/stores'],
    ['GET', '/operator/audit-logs'],
    ['GET', '/operator/suspicions'],
    ['GET', `/operator/stores/${storeId}`],
    ['GET', `/operator/stores/${storeId}/payments?environment=TEST`],
    ['GET', `/operator/stores/${storeId}/suspicions`],
    ['POST', `/operator/stores/${storeId}/live-status`, { decision: 'approve', reason: 'x' }],
    [
      'POST',
      '/operator/suspicions/00000000-0000-0000-0000-000000000000/decision',
      { verdict: 'confirmed', reason: 'x' },
    ],
  ];
  const outsiders = [
    ['merchant session cookie', { Cookie: `hockpay_at=${merchantToken}` }],
    ['merchant token as Bearer', { Authorization: `Bearer ${merchantToken}` }],
    // O token do lojista no cookie do operador: o nome certo nao basta, o
    // segredo e outro.
    ['merchant token in the operator cookie', { Cookie: `hockpay_op_at=${merchantToken}` }],
    ['TEST API key', { Authorization: `Bearer ${testKey}` }],
    ['no session at all', {}],
  ];
  for (const [label, headers] of outsiders) {
    for (const [method, path, body] of operatorRoutes) {
      const response = await new Client(label).request(path, { method, headers, body });
      check(
        response.status === 401,
        `${label} on ${method} ${path} answered ${describe(response)}; expected 401.`,
      );
    }
  }
}

/** Cobranca pela API key; devolve a resposta crua para o chamador decidir. */
async function charge(apiKey, label, amount) {
  return new Client(`charge ${label}`).request('/payments', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Idempotency-Key': `op-${label}-${runId}` },
    body: {
      amount,
      description: `Operator smoke ${label}`,
      customer: {
        name: `Operator Payer ${label}`,
        email: `op-payer-${label}-${runId}@hockpay.local`,
        document: buildCpf(`${randomInt(100000, 999999)}${randomInt(100, 999)}`),
      },
    },
  });
}

/**
 * Percorre todas as paginas de uma listagem `{ data, total, limit, offset }`
 * da mesa, com o filtro dado. Devolve os itens na ordem e o `total` de cada
 * pagina, para o chamador comparar com a contagem feita na mao.
 */
async function collectPages(client, path, params, limit) {
  const items = [];
  const totals = [];
  let pages = 0;
  for (let offset = 0; ; offset += limit) {
    const query = new URLSearchParams({ ...params, limit: String(limit), offset: String(offset) });
    const page = await client.ok(`${path}?${query}`);
    pages += 1;
    totals.push(page.total);
    items.push(...page.data);
    if (page.data.length < limit) break;
    if (pages > 1000) throw new SmokeError(`${path} did not end after 1000 pages.`);
  }
  return { items, totals, pages };
}

// ---------------------------------------------------------------------------
// 2. Habilitacao LIVE
// ---------------------------------------------------------------------------

async function scenarioLiveEnablement(ctx) {
  const { operatorA, merchant, storeId } = ctx;
  const desk = operatorA.client;

  step('2. LIVE: a LIVE charge is refused before the desk opens LIVE');
  ctx.liveKey = await createApiKey(merchant, 'LIVE');
  const beforeRequest = await charge(ctx.liveKey, 'live-before', 10000);
  check(
    beforeRequest.status === 422 && errorCode(beforeRequest) === 'STORE_LIVE_NOT_ENABLED',
    `LIVE charge before any decision answered ${describe(beforeRequest)}; expected 422 STORE_LIVE_NOT_ENABLED.`,
  );

  step('2. LIVE: merchant asks, the store shows up in the PENDING queue');
  const requested = await merchant.client.ok(`/stores/${storeId}/live-request`, { method: 'POST' });
  check(
    requested?.store?.liveStatus === 'PENDING',
    `live-request returned ${JSON.stringify(requested?.store)}.`,
  );
  const pending = await collectPages(desk, '/operator/stores', { liveStatus: 'PENDING' }, 100);
  check(
    pending.items.some((store) => store.id === storeId),
    `Store ${storeId} is not in the PENDING queue.`,
  );

  step('2. LIVE: an invalid decision is a 400 that lists the accepted values');
  const invalid = await desk.request(`/operator/stores/${storeId}/live-status`, {
    method: 'POST',
    body: { decision: 'maybe', reason: 'smoke' },
  });
  const invalidMessage = invalid.body?.error?.message ?? '';
  check(
    invalid.status === 400 &&
      ['approve', 'reject', 'suspend'].every((value) => invalidMessage.includes(value)),
    `Invalid decision answered ${describe(invalid)}; expected 400 naming approve, reject, suspend.`,
  );
  const noReason = await desk.request(`/operator/stores/${storeId}/live-status`, {
    method: 'POST',
    body: { decision: 'approve', reason: '' },
  });
  check(noReason.status === 400, `Decision without reason answered ${describe(noReason)}.`);

  step('2. LIVE: approve opens LIVE on the next charge');
  const approved = await desk.ok(`/operator/stores/${storeId}/live-status`, {
    method: 'POST',
    body: { decision: 'approve', reason: `smoke approve ${runId}` },
  });
  check(
    approved?.store?.liveStatus === 'APPROVED',
    `Approve returned ${JSON.stringify(approved?.store)}.`,
  );
  const liveCharge = await charge(ctx.liveKey, 'live-approved', 10000);
  // Linha do Pix na condicao default da loja: 1,19%, sem taxa fixa. 10.000 -> 119.
  check(
    liveCharge.status === 201 &&
      liveCharge.body?.payment?.environment === 'LIVE' &&
      liveCharge.body?.payment?.fee === 119 &&
      liveCharge.body?.payment?.netAmount === 9881,
    `LIVE charge after approval answered ${describe(liveCharge)}; expected 201 LIVE fee 119 net 9881.`,
  );
  ctx.livePaymentId = liveCharge.body.payment.id;

  step('2. LIVE: suspend closes LIVE on the very next charge, TEST keeps working');
  const suspended = await desk.ok(`/operator/stores/${storeId}/live-status`, {
    method: 'POST',
    body: { decision: 'suspend', reason: `smoke suspend ${runId}` },
  });
  check(
    suspended?.store?.liveStatus === 'SUSPENDED',
    `Suspend returned ${JSON.stringify(suspended?.store)}.`,
  );
  const afterSuspend = await charge(ctx.liveKey, 'live-suspended', 10000);
  check(
    afterSuspend.status === 422 && errorCode(afterSuspend) === 'STORE_LIVE_NOT_ENABLED',
    `LIVE charge on a suspended store answered ${describe(afterSuspend)}; expected 422 STORE_LIVE_NOT_ENABLED.`,
  );
  const testCharge = await charge(ctx.testKey, 'test-while-suspended', 10000);
  check(
    testCharge.status === 201 && testCharge.body?.payment?.environment === 'TEST',
    `TEST charge on a suspended store answered ${describe(testCharge)}; TEST must not depend on LIVE.`,
  );
  ctx.oldTermsPaymentId = testCharge.body.payment.id;

  step('2. LIVE: a decision the state does not allow is refused and changes nothing');
  const rejectSuspended = await desk.request(`/operator/stores/${storeId}/live-status`, {
    method: 'POST',
    body: { decision: 'reject', reason: 'smoke reject from suspended' },
  });
  check(
    rejectSuspended.status === 422 &&
      errorCode(rejectSuspended) === 'INVALID_STORE_LIVE_STATUS_TRANSITION',
    `Reject on a SUSPENDED store answered ${describe(rejectSuspended)}.`,
  );
  const suspendedQueue = await collectPages(
    desk,
    '/operator/stores',
    { liveStatus: 'SUSPENDED' },
    100,
  );
  check(
    suspendedQueue.items.some((store) => store.id === storeId),
    `Store ${storeId} left SUSPENDED after a refused reject.`,
  );

  step('2. LIVE: reject takes a second store out of the PENDING queue');
  // Outro lojista: criar loja reescopa o hockpay_at, e o lojista principal
  // precisa continuar olhando para a loja principal.
  ctx.rejectedStoreId = await createStore(ctx.otherMerchant, 'rejected');
  await ctx.otherMerchant.client.ok(`/stores/${ctx.rejectedStoreId}/live-request`, {
    method: 'POST',
  });
  const rejected = await desk.ok(`/operator/stores/${ctx.rejectedStoreId}/live-status`, {
    method: 'POST',
    body: { decision: 'reject', reason: `smoke reject ${runId}` },
  });
  check(
    rejected?.store?.liveStatus === 'REJECTED',
    `Reject returned ${JSON.stringify(rejected?.store)}.`,
  );
  const pendingAfter = await collectPages(desk, '/operator/stores', { liveStatus: 'PENDING' }, 100);
  const rejectedQueue = await collectPages(
    desk,
    '/operator/stores',
    { liveStatus: 'REJECTED' },
    100,
  );
  check(
    !pendingAfter.items.some((store) => store.id === ctx.rejectedStoreId) &&
      rejectedQueue.items.some((store) => store.id === ctx.rejectedStoreId),
    `Rejected store ${ctx.rejectedStoreId} should be in the REJECTED queue and out of PENDING.`,
  );
  check(
    rejectedQueue.items.every((store) => store.liveStatus === 'REJECTED'),
    'The REJECTED queue returned a store in another state.',
  );
}

// ---------------------------------------------------------------------------
// 3. Condicao comercial
// ---------------------------------------------------------------------------

// A tabela com que toda loja nova nasce, escrita a mao.
const DEFAULT_TERMS = {
  PIX: { feePercent: 1.19, feeFixed: 0, releaseDays: 2 },
  CREDIT_CARD: { feePercent: 3.99, feeFixed: 39, releaseDays: 30 },
};
// Uma linha diferente da outra em todos os campos: linha trocada aparece.
const NEW_TERMS = {
  PIX: { feePercent: 2.5, feeFixed: 50, releaseDays: 7 },
  CREDIT_CARD: { feePercent: 4, feeFixed: 100, releaseDays: 14 },
};

/**
 * A condicao inteira, metodo a metodo e campo a campo: JSONB nao guarda a
 * ordem das chaves, e um metodo ou campo a mais tambem e erro.
 */
function sameTerms(actual, expected) {
  const sameKeys = (left, right) =>
    JSON.stringify(Object.keys(left ?? {}).sort()) === JSON.stringify(Object.keys(right).sort());
  return (
    sameKeys(actual, expected) &&
    Object.entries(expected).every(
      ([method, line]) =>
        sameKeys(actual[method], line) &&
        Object.entries(line).every(([field, value]) => actual[method][field] === value),
    )
  );
}

async function scenarioCommercialTerms(ctx) {
  const { operatorA, storeId, testKey } = ctx;
  const desk = operatorA.client;
  const path = `/operator/stores/${storeId}/commercial-terms`;

  step('3. Terms: the Pix line and the card line change together, with one reason');
  const updated = await desk.ok(path, {
    method: 'POST',
    body: { commercialTerms: NEW_TERMS, reason: `smoke terms ${runId}` },
  });
  check(
    sameTerms(updated?.store?.commercialTerms, NEW_TERMS),
    `Commercial terms update returned ${JSON.stringify(updated?.store)}.`,
  );

  step('3. Terms: out of range in either line is INVALID_COMMERCIAL_TERMS');
  for (const method of ['PIX', 'CREDIT_CARD']) {
    for (const [field, value] of [
      ['feePercent', 10.5],
      ['feePercent', -1],
      ['feeFixed', 1001],
      ['releaseDays', 91],
    ]) {
      const label = `${method} ${field} ${value}`;
      const refused = await desk.request(path, {
        method: 'POST',
        body: {
          commercialTerms: { ...NEW_TERMS, [method]: { ...NEW_TERMS[method], [field]: value } },
          reason: `smoke out of range ${label}`,
        },
      });
      check(
        refused.status === 422 && errorCode(refused) === 'INVALID_COMMERCIAL_TERMS',
        `Terms with ${label} answered ${describe(refused)}; expected 422 INVALID_COMMERCIAL_TERMS.`,
      );
    }
  }

  step('3. Terms: without a method, without a field or with an unknown method is a 400');
  const { PIX, CREDIT_CARD } = NEW_TERMS;
  const withoutDays = { feePercent: 3, feeFixed: 60 };
  for (const [label, body] of [
    ['no CREDIT_CARD', { commercialTerms: { PIX } }],
    ['no PIX', { commercialTerms: { CREDIT_CARD } }],
    ['no releaseDays in PIX', { commercialTerms: { PIX: withoutDays, CREDIT_CARD } }],
    ['no releaseDays in CREDIT_CARD', { commercialTerms: { PIX, CREDIT_CARD: withoutDays } }],
    ['an unknown method', { commercialTerms: { ...NEW_TERMS, BOLETO: PIX } }],
    ['no commercialTerms', {}],
  ]) {
    const refused = await desk.request(path, {
      method: 'POST',
      body: { ...body, reason: `smoke ${label}` },
    });
    check(
      refused.status === 400,
      `Terms with ${label} answered ${describe(refused)}; expected 400.`,
    );
  }

  step('3. Terms: a session that accepts the card needs an amount above the card fee');
  // R$ 1,00: o Pix custa 3 + 50 = 53 e cabe; o cartao custa 4 + 100 = 104.
  const session = (label, paymentMethods) =>
    new Client(`session ${label}`).request('/checkout-sessions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${testKey}`,
        'Idempotency-Key': `op-session-${label}-${runId}`,
      },
      body: { amount: 100, customerCollectionMode: 'GUEST', paymentMethods },
    });
  const withCard = await session('with-card', ['PIX', 'CREDIT_CARD']);
  check(
    withCard.status === 400 &&
      errorCode(withCard) === 'INVALID_PAYMENT_AMOUNT' &&
      withCard.body.error.message.includes('CREDIT_CARD'),
    `The R$ 1.00 session with card answered ${describe(withCard)}; expected 400 INVALID_PAYMENT_AMOUNT naming CREDIT_CARD.`,
  );
  const pixOnly = await session('pix-only', ['PIX']);
  check(
    pixOnly.status === 201,
    `The R$ 1.00 session with only Pix answered ${describe(pixOnly)}; expected 201.`,
  );

  step('3. Terms: the next Pix pays the Pix line, the old one keeps its snapshot');
  const next = await charge(testKey, 'test-new-terms', 10000);
  // 2,5% de 10.000 = 250, + 50 fixos = 300. Os recusados acima nao valeram.
  check(
    next.status === 201 &&
      next.body?.payment?.fee === 300 &&
      next.body?.payment?.netAmount === 9700,
    `Charge after the new terms answered ${describe(next)}; expected fee 300 net 9700.`,
  );
  ctx.newTermsPayment = next.body.payment;
  const old = await new Client('old payment').ok(`/payments/${ctx.oldTermsPaymentId}`, {
    headers: { Authorization: `Bearer ${testKey}` },
  });
  check(
    old?.payment?.fee === 119,
    `The payment charged before the change now has fee ${old?.payment?.fee}; expected the 119 snapshot.`,
  );
}

// ---------------------------------------------------------------------------
// 3b. Liberacao automatica: a data prevista e fixada na confirmacao
// ---------------------------------------------------------------------------

/**
 * A virada do dia em Brasilia, `days` dias corridos depois de `paidAt`. A conta
 * e refeita aqui de proposito, com o -03:00 escrito a mao, para nao afirmar "o
 * que o core disser".
 */
function releaseDateAfter(paidAt, days) {
  const brasilia = new Date(Date.parse(paidAt) - 3 * 60 * 60 * 1000);
  return new Date(
    Date.UTC(
      brasilia.getUTCFullYear(),
      brasilia.getUTCMonth(),
      brasilia.getUTCDate() + days,
      3, // 00:00 em Brasilia
    ),
  ).toISOString();
}

async function scenarioAutomaticRelease() {
  step('3b. Release: a store and a desk of its own, with the default Pix in 2 days and card in 30');
  // Loja e operador proprios: o saldo da loja principal e a trilha do operador
  // A sao contados linha a linha nas secoes seguintes.
  const operator = await createOperator('release');
  const desk = operator.client;
  await desk.ok('/operator/auth/login', {
    method: 'POST',
    body: { email: operator.email, password: operator.password },
  });
  const merchant = await createMerchant('release');
  const storeId = await createStore(merchant, 'release');
  const apiKey = await createApiKey(merchant, 'TEST');
  const read = async (paymentId) => {
    const { payment } = await new Client('read payment').ok(`/payments/${paymentId}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    return payment;
  };
  const checkWaiting = (payment, label, { fee, days }) =>
    check(
      payment.status === 'CONFIRMED' &&
        payment.fee === fee &&
        payment.expectedReleaseAt === releaseDateAfter(payment.paidAt, days) &&
        payment.releasedAt === undefined,
      `${label} is ${JSON.stringify(payment)}; expected CONFIRMED with fee ${fee} and expectedReleaseAt ${releaseDateAfter(payment.paidAt, days)}.`,
    );

  // A linha do Pix de antes da mudanca e a do cartao de depois.
  const defaultPix = { fee: 119, days: 2 };
  const newCard = { fee: 395, days: 30 };

  step('3b. Release: a confirmed Pix gets its date, a pending one has none yet');
  const oldId = await confirmedPix(apiKey, 'release-old', 10000);
  const before = await read(oldId);
  checkWaiting(before, 'The Pix confirmed under the default', defaultPix);
  const pending = await charge(apiKey, 'release-pending', 10000);
  check(
    pending.status === 201 &&
      pending.body.payment.status === 'PENDING' &&
      pending.body.payment.expectedReleaseAt === undefined,
    `The pending charge answered ${describe(pending)}; expected 201 PENDING without expectedReleaseAt.`,
  );

  step('3b. Release: the desk sets Pix to 0 days and keeps the card at 30');
  const terms = {
    PIX: { feePercent: 2, feeFixed: 20, releaseDays: 0 },
    CREDIT_CARD: { feePercent: 3.5, feeFixed: 45, releaseDays: 30 },
  };
  const updated = await desk.ok(`/operator/stores/${storeId}/commercial-terms`, {
    method: 'POST',
    body: { commercialTerms: terms, reason: `smoke release ${runId}` },
  });
  check(
    sameTerms(updated?.store?.commercialTerms, terms),
    `Commercial terms update returned ${JSON.stringify(updated?.store)}; expected ${JSON.stringify(terms)}.`,
  );

  // Confirmado antes do Pix de 0 dias: a execucao do job que liberar aquele ja
  // tera encontrado este confirmado.
  step('3b. Release: the Pix born before the change keeps 2 days when confirmed after it');
  const pendingId = pending.body.payment.id;
  await new Client('confirm release-pending').ok(`/dev/simulate/${pendingId}/confirm`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  checkWaiting(await read(pendingId), 'The Pix born under the default', defaultPix);

  // Tambem antes do Pix de 0 dias, pelo mesmo motivo. 3,5% de 10.000 = 350,
  // + 45 fixos = 395.
  step('3b. Release: a new card pays the card line and waits 30 days');
  const card = await chargeCard(apiKey, 'release-card', APPROVING_CARDS[0]);
  check(card.status === 201, `The release card answered ${describe(card)}; expected 201.`);
  const cardId = card.body.payment.id;
  checkWaiting(await read(cardId), 'The new card', newCard);

  step('3b. Release: the worker alone releases a new Pix, without the release simulation');
  const newId = await confirmedPix(apiKey, 'release-new', 10000);
  const released = await pollUntil(
    'The automatic release of a 0-day Pix (is the worker up with WORKER_CRON_SETTLEMENT?)',
    () => read(newId),
    (payment) => payment.status === 'RELEASED',
  );
  check(
    // 2% de 10.000 = 200, + 20 fixos = 220.
    released.fee === 220 &&
      released.netAmount === 9780 &&
      released.expectedReleaseAt === released.paidAt &&
      Date.parse(released.releasedAt) >= Date.parse(released.expectedReleaseAt),
    `The 0-day Pix is ${JSON.stringify(released)}; expected fee 220, net 9780, expectedReleaseAt equal to paidAt, and releasedAt not before it.`,
  );

  step('3b. Release: the card and the payments from before the change stay pending');
  checkWaiting(await read(cardId), 'The card after the Pix was released', newCard);
  const after = await read(oldId);
  checkWaiting(after, 'The Pix confirmed before the change', defaultPix);
  check(
    after.expectedReleaseAt === before.expectedReleaseAt,
    `The change of terms moved expectedReleaseAt from ${before.expectedReleaseAt} to ${after.expectedReleaseAt}.`,
  );
  checkWaiting(await read(pendingId), 'The Pix born before the change', defaultPix);
  // Liberado: o Pix novo, 9.780. Pendentes: os dois Pix de antes, a 1,19%
  // (9.881 cada), e o cartao, 9.605. 9.881 + 9.881 + 9.605 = 29.367.
  const balance = await merchantBalance(merchant);
  check(
    balance.available === 9780 && balance.pending === 29367 && balance.blocked === 0,
    `The balance is ${JSON.stringify(balance)}; expected available 9780, pending 29367, blocked 0.`,
  );

  step('3b. Release: what stayed confirmed is the next release of the balance');
  // O mais antigo manda na data. O outro so soma se for do mesmo dia: a virada
  // em Brasilia pode cair entre as duas confirmacoes.
  const sameDay = (await read(pendingId)).expectedReleaseAt === before.expectedReleaseAt;
  const other = sameDay ? 9835 : 0;
  const checkNextRelease = async (amount) => {
    const expected = JSON.stringify({ at: before.expectedReleaseAt, amount });
    const bySession = await merchant.client.ok('/accounts/me');
    const byKey = await new Client('balance by key').ok('/accounts/me', {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    const overview = await merchant.client.ok(
      '/dashboard/overview?startDate=2020-01-01T00:00:00.000Z&endDate=2020-01-02T00:00:00.000Z',
    );
    for (const [label, found] of [
      ['balance by session', bySession.nextRelease],
      ['balance by API key', byKey.nextRelease],
      ['overview of an old period', overview.balance.nextRelease],
    ]) {
      check(
        JSON.stringify({ at: found?.at, amount: found?.amount }) === expected,
        `The next release in the ${label} is ${JSON.stringify(found)}; expected ${expected}.`,
      );
    }
  };
  await checkNextRelease(9835 + other);

  step('3b. Release: a partial refund comes off the next release, with its part of the fee');
  await merchant.client.ok('/refunds', {
    method: 'POST',
    headers: { 'Idempotency-Key': `smoke-release-refund-${runId}` },
    body: { paymentId: oldId, amount: 4000 },
  });
  // Dos 165 de taxa voltam 66: o liquido cai 3.934.
  await checkNextRelease(9835 - 3934 + other);
}

// ---------------------------------------------------------------------------
// 4. Leitura para investigar
// ---------------------------------------------------------------------------

/** Total da trilha de um operador, pela propria rota da trilha. */
async function trailTotal(desk, operatorId) {
  const page = await desk.ok(`/operator/audit-logs?operatorId=${operatorId}&limit=1`);
  return page.total;
}

async function createWebhookWithTestLog(apiKey, environment) {
  const hooks = new Client(`webhook ${environment}`);
  const headers = { Authorization: `Bearer ${apiKey}` };
  // Porta sem ninguem ouvindo: a entrega de teste falha, e a falha tambem e
  // um log. O que interessa aqui e o log existir, nao ele dar 200.
  const created = await hooks.ok('/webhooks', {
    method: 'POST',
    headers,
    body: { url: `http://127.0.0.1:9/${environment.toLowerCase()}`, events: ['payment.created'] },
  });
  if (!created?.secret) throw new SmokeError(`Webhook (${environment}) did not return its secret.`);
  await hooks.ok(`/webhooks/${created.id}/test`, { method: 'POST', headers });
  return { id: created.id, secret: created.secret };
}

async function scenarioInvestigation(ctx) {
  const { operatorA, storeId } = ctx;
  const desk = operatorA.client;
  const base = `/operator/stores/${storeId}`;

  step('4. Read: a TEST and a LIVE webhook, each with one delivery log');
  const hooks = {
    TEST: await createWebhookWithTestLog(ctx.testKey, 'TEST'),
    LIVE: await createWebhookWithTestLog(ctx.liveKey, 'LIVE'),
  };
  const secrets = [hooks.TEST.secret, hooks.LIVE.secret, ctx.testKey, ctx.liveKey];
  const leaks = (label, body) => {
    const text = JSON.stringify(body);
    const leaked = secrets.filter((secret) => text.includes(secret));
    check(leaked.length === 0, `${label} leaked ${leaked.length} secret(s) to the desk.`);
  };

  const trailBefore = await trailTotal(desk, operatorA.id);

  step('4. Read: payments per environment, each carrying its environment');
  const testPayments = await desk.ok(`${base}/payments?environment=TEST`);
  const livePayments = await desk.ok(`${base}/payments?environment=LIVE`);
  const testIds = testPayments.payments.map((payment) => payment.id);
  const liveIds = livePayments.payments.map((payment) => payment.id);
  check(
    testIds.includes(ctx.oldTermsPaymentId) &&
      testIds.includes(ctx.newTermsPayment.id) &&
      !testIds.includes(ctx.livePaymentId),
    `TEST payments for the desk were ${JSON.stringify(testIds)}.`,
  );
  check(
    liveIds.length === 1 && liveIds[0] === ctx.livePaymentId,
    `LIVE payments for the desk were ${JSON.stringify(liveIds)}; expected only ${ctx.livePaymentId}.`,
  );
  check(
    testPayments.payments.every((payment) => payment.environment === 'TEST') &&
      livePayments.payments.every((payment) => payment.environment === 'LIVE'),
    'A payment read by the desk carried the wrong environment.',
  );
  const noEnvironment = await desk.request(`${base}/payments`);
  check(
    noEnvironment.status === 400,
    `Payments without environment answered ${describe(noEnvironment)}; the desk has no default.`,
  );

  step('4. Read: timeline, account and ledger of the store');
  const timeline = await desk.ok(
    `${base}/payments/${ctx.newTermsPayment.id}/timeline?environment=TEST`,
  );
  check(
    timeline?.payment?.id === ctx.newTermsPayment.id && timeline.payment.fee === 300,
    `Timeline returned ${JSON.stringify(timeline?.payment?.id)} fee ${timeline?.payment?.fee}.`,
  );
  const account = await desk.ok(`${base}/account?environment=TEST`);
  check(
    account?.account?.storeId === storeId && account.account.environment === 'TEST',
    `Account read returned ${JSON.stringify(account?.account)}.`,
  );
  const transactions = await desk.ok(`${base}/transactions?environment=TEST`);
  check(
    Array.isArray(transactions?.data),
    `Transactions read returned ${JSON.stringify(transactions)}.`,
  );

  step('4. Read: webhooks of both environments, secret only as a prefix');
  const webhooks = await desk.ok(`${base}/webhooks`);
  for (const environment of ['TEST', 'LIVE']) {
    const hook = webhooks.webhooks.find((item) => item.id === hooks[environment].id);
    check(
      hook?.environment === environment,
      `Webhook ${hooks[environment].id} came back as ${hook?.environment}.`,
    );
    check(
      hook?.prefix === hooks[environment].secret.slice(0, 12) && !('secret' in hook),
      `Webhook ${environment} exposed ${JSON.stringify(hook)}; expected the 12-char prefix and no secret.`,
    );
  }
  leaks('GET webhooks', webhooks);

  const logs = await desk.ok(`${base}/webhooks/logs`);
  for (const environment of ['TEST', 'LIVE']) {
    // Com o worker de pe (desde a varredura de risco), entregas de payment.*
    // podem chegar antes do webhook.test na lista mais nova primeiro: procure o
    // teste pelo tipo, nao pela primeira linha do config.
    const log = logs.logs.find(
      (item) => item.configId === hooks[environment].id && item.eventType === 'webhook.test',
    );
    check(
      log?.environment === environment,
      `Delivery log of the ${environment} webhook came back as ${JSON.stringify(log?.environment)}.`,
    );
  }
  leaks('GET webhooks/logs', logs);
  for (const [label, body] of [
    ['payments', [testPayments, livePayments]],
    ['timeline', timeline],
    ['account', account],
    ['transactions', transactions],
  ]) {
    leaks(`GET ${label}`, body);
  }

  step('4. Read: the sub-reads write nothing on the trail, opening the store writes one line');
  check(
    (await trailTotal(desk, operatorA.id)) === trailBefore,
    'A sub-read of the investigation wrote a line on the trail.',
  );
  const opened = await desk.ok(base);
  check(
    opened?.store?.id === storeId &&
      opened.store.liveStatus === 'SUSPENDED' &&
      sameTerms(opened.store.commercialTerms, NEW_TERMS),
    `Opening the store returned ${JSON.stringify(opened?.store)}.`,
  );
  leaks('GET store', opened);
  check(
    (await trailTotal(desk, operatorA.id)) === trailBefore + 1,
    'Opening the store did not write exactly one trail line.',
  );
}

// ---------------------------------------------------------------------------
// 5. Mover dinheiro pela loja
// ---------------------------------------------------------------------------

async function merchantBalance(merchant) {
  const { account } = await merchant.client.ok('/accounts/me');
  return { available: account.available, pending: account.pending, blocked: account.blocked };
}

/** Linhas da trilha do operador mais novas que `sinceTotal`, a mais nova primeiro. */
async function newTrailLines(desk, operatorId, sinceTotal) {
  const page = await desk.ok(`/operator/audit-logs?operatorId=${operatorId}&limit=100`);
  return page.data.slice(0, page.total - sinceTotal);
}

async function scenarioMoney(ctx) {
  const { operatorA, merchant, storeId, testKey } = ctx;
  const desk = operatorA.client;
  const base = `/operator/stores/${storeId}`;
  const simulate = (paymentId, action) =>
    new Client('simulate').ok(`/dev/simulate/${paymentId}/${action}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${testKey}` },
    });

  step('5. Money: fund the TEST ledger (one released, one only confirmed)');
  // 10.000 a 2,5% + 50 -> liquido 9.700, liberado. 10.000 a 1,19% ->
  // liquido 9.881, confirmado e ainda pendente.
  await simulate(ctx.newTermsPayment.id, 'confirm');
  await simulate(ctx.newTermsPayment.id, 'release');
  await simulate(ctx.oldTermsPaymentId, 'confirm');
  const funded = await merchantBalance(merchant);
  check(
    funded.available === 9700 && funded.pending === 9881 && funded.blocked === 0,
    `Funded balance is ${JSON.stringify(funded)}; expected available 9700, pending 9881, blocked 0.`,
  );

  step('5. Money: the desk sees the Pix destination the merchant registered');
  const bankAccount = await merchant.client.ok('/bank-accounts', {
    method: 'POST',
    body: {
      pixKey: merchant.document,
      pixKeyType: 'CPF',
      holderName: `Operator Smoke main ${runId}`,
      holderDocument: merchant.document,
      isDefault: true,
    },
  });
  check(
    bankAccount?.isVerified === true,
    `Bank account is not verified: ${JSON.stringify(bankAccount)}`,
  );
  const destinations = await desk.ok(`${base}/bank-accounts`);
  check(
    destinations.bankAccounts.some((item) => item.id === bankAccount.id),
    `The desk does not see bank account ${bankAccount.id}.`,
  );

  const trailBeforeMoney = await trailTotal(desk, operatorA.id);

  step('5. Money: refusals move nothing and write nothing');
  const withdrawalBody = {
    bankAccountId: bankAccount.id,
    amount: 5000,
    environment: 'TEST',
    reason: `smoke withdrawal ${runId}`,
  };
  const noKey = await desk.request(`${base}/withdrawals`, { method: 'POST', body: withdrawalBody });
  check(
    noKey.status === 400 && errorCode(noKey) === 'IDEMPOTENCY_KEY_REQUIRED',
    `Withdrawal without Idempotency-Key answered ${describe(noKey)}.`,
  );
  const noReason = await desk.request(`${base}/withdrawals`, {
    method: 'POST',
    headers: { 'Idempotency-Key': `op-wd-noreason-${runId}` },
    body: { ...withdrawalBody, reason: '' },
  });
  check(noReason.status === 400, `Withdrawal without reason answered ${describe(noReason)}.`);
  const wrongLedger = await desk.request(`${base}/refunds`, {
    method: 'POST',
    headers: { 'Idempotency-Key': `op-rf-wrong-${runId}` },
    body: {
      paymentId: ctx.oldTermsPaymentId,
      amount: 10000,
      environment: 'LIVE',
      reason: 'smoke refund in the wrong ledger',
    },
  });
  check(
    wrongLedger.status === 422 && errorCode(wrongLedger) === 'LIVE_ENVIRONMENT_NOT_ALLOWED',
    `Refund of a TEST payment stated as LIVE answered ${describe(wrongLedger)}.`,
  );
  const unchanged = await merchantBalance(merchant);
  check(
    unchanged.available === 9700 && unchanged.pending === 9881 && unchanged.blocked === 0,
    `A refused desk action moved money: ${JSON.stringify(unchanged)}.`,
  );
  check(
    (await trailTotal(desk, operatorA.id)) === trailBeforeMoney,
    'A refused desk action wrote a line on the trail.',
  );

  step('5. Money: withdrawal by the desk blocks the merchant balance and is idempotent');
  const withdrawalKey = `op-wd-${runId}`;
  const withdrawal = await desk.request(`${base}/withdrawals`, {
    method: 'POST',
    headers: { 'Idempotency-Key': withdrawalKey },
    body: withdrawalBody,
  });
  // Saque de 5.000 com a tarifa fixa de 1,99: liquido 4.801.
  check(
    withdrawal.status === 201 &&
      withdrawal.body?.withdrawal?.amount === 5000 &&
      withdrawal.body.withdrawal.fee === 199 &&
      withdrawal.body.withdrawal.netAmount === 4801,
    `Desk withdrawal answered ${describe(withdrawal)}; expected 201, 5000 - 199 = 4801.`,
  );
  ctx.withdrawalId = withdrawal.body.withdrawal.id;
  ctx.bankAccountId = bankAccount.id;
  const replay = await desk.request(`${base}/withdrawals`, {
    method: 'POST',
    headers: { 'Idempotency-Key': withdrawalKey },
    body: withdrawalBody,
  });
  check(
    replay.status === 201 &&
      replay.body?.withdrawal?.id === ctx.withdrawalId &&
      replay.headers.get('x-idempotency-replayed') === 'true',
    `Replayed desk withdrawal answered ${describe(replay)}; expected the same withdrawal, replayed.`,
  );
  const afterWithdrawal = await merchantBalance(merchant);
  check(
    afterWithdrawal.available === 4700 &&
      afterWithdrawal.blocked === 5000 &&
      afterWithdrawal.pending === 9881,
    `After the desk withdrawal the merchant sees ${JSON.stringify(afterWithdrawal)}; expected available 4700, blocked 5000.`,
  );

  step('5. Money: refund by the desk takes the confirmed payment out of pending');
  const refund = await desk.request(`${base}/refunds`, {
    method: 'POST',
    headers: { 'Idempotency-Key': `op-rf-${runId}` },
    body: {
      paymentId: ctx.oldTermsPaymentId,
      amount: 10000,
      environment: 'TEST',
      reason: `smoke refund ${runId}`,
    },
  });
  // Estorno total: a taxa de 119 volta inteira, e sai do pendente o liquido 9.881.
  check(
    refund.status === 201 &&
      refund.body?.refund?.amount === 10000 &&
      refund.body.refund.feeRefunded === 119 &&
      refund.body?.payment?.status === 'REFUNDED',
    `Desk refund answered ${describe(refund)}; expected 201, fee 119 refunded, payment REFUNDED.`,
  );
  ctx.refundId = refund.body.refund.id;
  const afterRefund = await merchantBalance(merchant);
  check(
    afterRefund.available === 4700 && afterRefund.blocked === 5000 && afterRefund.pending === 0,
    `After the desk refund the merchant sees ${JSON.stringify(afterRefund)}; expected pending 0.`,
  );

  step('5. Money: the merchant statement shows both movements');
  const statement = await merchant.client.ok('/transactions?limit=50');
  const reserved = statement.data.find(
    (item) => item.type === 'WITHDRAWAL_RESERVED' && item.referenceId === ctx.withdrawalId,
  );
  const deducted = statement.data.find(
    (item) => item.type === 'REFUND_DEDUCTED' && item.referenceId === ctx.refundId,
  );
  check(
    reserved?.amount === 5000 && reserved.fee === 199 && reserved.netAmount === 4801,
    `Merchant statement WITHDRAWAL_RESERVED is ${JSON.stringify(reserved)}.`,
  );
  check(
    deducted?.amount === 10000 && deducted.fee === 119 && deducted.netAmount === 9881,
    `Merchant statement REFUND_DEDUCTED is ${JSON.stringify(deducted)}.`,
  );

  step('5. Money: one trail line per movement, with reason and before/after');
  const lines = await newTrailLines(desk, operatorA.id, trailBeforeMoney);
  check(
    lines.length === 2,
    `Money wrote ${lines.length} trail lines; expected 2 (replay writes none).`,
  );
  const [refundLine, withdrawalLine] = lines;
  check(
    withdrawalLine?.action === 'store.withdrawal_created' &&
      withdrawalLine.targetId === storeId &&
      withdrawalLine.reason === `smoke withdrawal ${runId}` &&
      withdrawalLine.before?.available === 9700 &&
      withdrawalLine.before?.blocked === 0 &&
      withdrawalLine.after?.available === 4700 &&
      withdrawalLine.after?.blocked === 5000 &&
      withdrawalLine.after?.withdrawalId === ctx.withdrawalId &&
      withdrawalLine.after?.environment === 'TEST',
    `Withdrawal trail line is ${JSON.stringify(withdrawalLine)}.`,
  );
  check(
    refundLine?.action === 'store.refund_created' &&
      refundLine.targetId === storeId &&
      refundLine.reason === `smoke refund ${runId}` &&
      refundLine.before?.status === 'CONFIRMED' &&
      refundLine.before?.totalRefunded === 0 &&
      refundLine.after?.status === 'REFUNDED' &&
      refundLine.after?.totalRefunded === 10000 &&
      refundLine.after?.refundId === ctx.refundId &&
      refundLine.after?.feeRefunded === 119,
    `Refund trail line is ${JSON.stringify(refundLine)}.`,
  );
}

// ---------------------------------------------------------------------------
// 6. Trilha
// ---------------------------------------------------------------------------

async function scenarioTrail(ctx) {
  const { operatorA, storeId, rejectedStoreId } = ctx;

  step('6. Trail: operator A has exactly the lines of the actions above, in order');
  // O operador A nasceu neste script: a trilha dele e esta lista e nada mais.
  // As recusas (decisao invalida, sem motivo, transicao proibida, condicao
  // fora da faixa, condicao parcial, saque sem chave, estorno no ledger
  // errado) e o replay do saque nao aparecem. Mais nova primeiro, como a rota.
  const expected = [
    ['store.refund_created', storeId, `smoke refund ${runId}`],
    ['store.withdrawal_created', storeId, `smoke withdrawal ${runId}`],
    ['store.investigated', storeId, null],
    ['store.commercial_terms_changed', storeId, `smoke terms ${runId}`],
    ['store.live_rejected', rejectedStoreId, `smoke reject ${runId}`],
    ['store.live_suspended', storeId, `smoke suspend ${runId}`],
    ['store.live_approved', storeId, `smoke approve ${runId}`],
    ['operator.login', operatorA.id, null],
  ];
  const trail = await collectPages(
    operatorA.client,
    '/operator/audit-logs',
    { operatorId: operatorA.id },
    100,
  );
  const actual = trail.items.map((line) => [line.action, line.targetId, line.reason]);
  check(
    JSON.stringify(actual) === JSON.stringify(expected),
    `Operator A trail is ${JSON.stringify(actual)}; expected ${JSON.stringify(expected)}.`,
  );
  check(
    trail.items.every((line) => line.operatorId === operatorA.id),
    'The trail filtered by operator A returned a line of another operator.',
  );

  const byAction = Object.fromEntries(trail.items.map((line) => [line.action, line]));
  const liveStatusChange = (action) => [
    byAction[action].before?.liveStatus,
    byAction[action].after?.liveStatus,
  ];
  check(
    JSON.stringify([
      liveStatusChange('store.live_approved'),
      liveStatusChange('store.live_suspended'),
      liveStatusChange('store.live_rejected'),
    ]) ===
      JSON.stringify([
        ['PENDING', 'APPROVED'],
        ['APPROVED', 'SUSPENDED'],
        ['PENDING', 'REJECTED'],
      ]),
    'The LIVE decisions do not carry the expected before/after on the trail.',
  );
  const terms = byAction['store.commercial_terms_changed'];
  check(
    sameTerms(terms.before, DEFAULT_TERMS) && sameTerms(terms.after, NEW_TERMS),
    `Commercial terms trail line is ${JSON.stringify(terms)}.`,
  );
}

// ---------------------------------------------------------------------------
// 7. Paginacao com total
// ---------------------------------------------------------------------------

/**
 * Prova que `total` e o numero de itens que a mesma consulta devolve
 * percorrendo as paginas -- contado aqui, item a item, e nao lido do servidor.
 * Um `count` sem o filtro da pagina passa em qualquer teste que so olha a
 * primeira pagina; percorrendo todas, ele aparece.
 */
function checkWalk(label, walk, limit) {
  const ids = walk.items.map((item) => item.id);
  check(
    new Set(ids).size === ids.length,
    `${label}: walking the pages returned ${ids.length - new Set(ids).size} repeated item(s); the page order is not stable.`,
  );
  check(
    walk.totals.every((total) => total === ids.length),
    `${label}: total per page was ${JSON.stringify(walk.totals)}, but walking ${walk.pages} page(s) of ${limit} found ${ids.length} item(s).`,
  );
}

async function scenarioPagination(ctx) {
  const { operatorA, otherMerchant, storeId, rejectedStoreId } = ctx;
  const desk = operatorA.client;
  const PAGE = 2;
  const NEW_PENDING = 5;

  step(`7. Queue: ${NEW_PENDING} new PENDING stores and one that never asked`);
  const before = await desk.ok('/operator/stores?liveStatus=PENDING&limit=1');
  const pendingIds = [];
  for (let index = 0; index < NEW_PENDING; index += 1) {
    const id = await createStore(otherMerchant, `queue-${index}`);
    await otherMerchant.client.ok(`/stores/${id}/live-request`, { method: 'POST' });
    pendingIds.push(id);
  }
  const notRequestedId = await createStore(otherMerchant, 'queue-never');

  step(`7. Queue: walking liveStatus=PENDING ${PAGE} by ${PAGE}`);
  const pending = await collectPages(desk, '/operator/stores', { liveStatus: 'PENDING' }, PAGE);
  checkWalk('PENDING queue', pending, PAGE);
  check(
    pending.pages >= 3,
    `PENDING queue fit in ${pending.pages} page(s) of ${PAGE}; the smoke needs more than one.`,
  );
  check(
    pending.items.every((store) => store.liveStatus === 'PENDING'),
    'The PENDING queue returned a store in another state.',
  );
  const pendingSeen = new Set(pending.items.map((store) => store.id));
  check(
    pendingIds.every((id) => pendingSeen.has(id)) &&
      ![storeId, rejectedStoreId, notRequestedId].some((id) => pendingSeen.has(id)),
    'The PENDING queue is missing one of the 5 new stores or holds one that is not PENDING.',
  );
  check(
    pending.totals[0] === before.total + NEW_PENDING,
    `PENDING total went from ${before.total} to ${pending.totals[0]}; expected +${NEW_PENDING}.`,
  );

  step('7. Queue: the unfiltered total counts the other states too');
  const all = await collectPages(desk, '/operator/stores', {}, 100);
  checkWalk('Unfiltered queue', all, 100);
  const allSeen = new Set(all.items.map((store) => store.id));
  // Tres lojas deste smoke fora de PENDING: SUSPENDED, REJECTED e NOT_REQUESTED.
  check(
    [storeId, rejectedStoreId, notRequestedId, ...pendingIds].every((id) => allSeen.has(id)) &&
      all.totals[0] >= pending.totals[0] + 3,
    `Unfiltered total ${all.totals[0]} should exceed the PENDING total ${pending.totals[0]} by at least 3.`,
  );

  step('7. Trail: operator A walked 3 by 3 against operator B');
  const operatorB = await createOperator('b');
  await operatorB.client.ok('/operator/auth/login', {
    method: 'POST',
    body: { email: operatorB.email, password: operatorB.password },
  });
  const meB = await operatorB.client.ok('/operator/me');
  ctx.operatorB = { ...operatorB, id: meB.id };
  const trailA = await collectPages(desk, '/operator/audit-logs', { operatorId: operatorA.id }, 3);
  checkWalk('Trail of operator A', trailA, 3);
  // As 8 linhas da secao 6, em 3 paginas de 3.
  check(
    trailA.items.length === 8 && trailA.pages === 3,
    `Trail of operator A walked to ${trailA.items.length} line(s) in ${trailA.pages} page(s); expected 8 in 3.`,
  );
  const trailB = await collectPages(desk, '/operator/audit-logs', { operatorId: meB.id }, 3);
  checkWalk('Trail of operator B', trailB, 3);
  check(
    trailB.items.length === 1 && trailB.items[0].action === 'operator.login',
    `Trail of operator B is ${JSON.stringify(trailB.items.map((line) => line.action))}; expected only its login.`,
  );
  const trailAll = await collectPages(desk, '/operator/audit-logs', {}, 100);
  checkWalk('Unfiltered trail', trailAll, 100);
  check(
    trailAll.totals[0] >= 8 + 1 && trailAll.totals[0] > trailA.totals[0],
    `Unfiltered trail total ${trailAll.totals[0]} should exceed operator A's 8 by B's line at least.`,
  );
  const nobody = await desk.ok(
    '/operator/audit-logs?operatorId=00000000-0000-0000-0000-000000000000',
  );
  check(
    nobody.total === 0 && nobody.data.length === 0,
    `Trail of an operator that does not exist is ${JSON.stringify(nobody)}.`,
  );

  step('7. Pagination: a limit that is not a number is a 400, not a 500');
  for (const path of [
    '/operator/stores?limit=abc',
    '/operator/stores?liveStatus=PENDING&limit=abc',
    '/operator/audit-logs?limit=abc',
    `/operator/audit-logs?operatorId=${operatorA.id}&limit=abc`,
    '/operator/stores?limit=0',
    '/operator/audit-logs?limit=101',
    '/operator/stores?offset=-1',
    '/operator/stores?liveStatus=xyz',
  ]) {
    const refused = await desk.request(path);
    check(refused.status === 400, `GET ${path} answered ${describe(refused)}; expected 400.`);
  }
}

// ---------------------------------------------------------------------------
// Fim da sessao: o logout tambem e linha da trilha
// ---------------------------------------------------------------------------

async function scenarioLogout(ctx) {
  const { operatorA, operatorB } = ctx;

  step('1/6. Logout: clears the operator cookies and writes its own line');
  const logout = await operatorA.client.request('/operator/auth/logout', { method: 'POST' });
  check(logout.status === 204, `Operator logout answered ${describe(logout)}.`);
  check(
    !operatorA.client.cookies.has('hockpay_op_at') &&
      !operatorA.client.cookies.has('hockpay_op_rt'),
    'Operator logout did not clear hockpay_op_at and hockpay_op_rt.',
  );
  const after = await operatorA.client.request('/operator/me');
  check(after.status === 401, `GET /operator/me after logout answered ${describe(after)}.`);
  const trail = await operatorB.client.ok(
    `/operator/audit-logs?operatorId=${operatorA.id}&limit=1`,
  );
  check(
    trail.total === 9 && trail.data[0]?.action === 'operator.logout',
    `After logout operator A has ${trail.total} line(s), newest ${trail.data[0]?.action}; expected 9, operator.logout.`,
  );
}

// ---------------------------------------------------------------------------
// 8. Motor de risco: as receitas de Volume, Valor atipico, Transacoes rapidas e
//    Taxa de Recusa
// ---------------------------------------------------------------------------

/** Quanto o smoke espera a varredura do worker, que na stack roda a cada segundo. */
const RISK_SWEEP_WAIT_MS = Number(process.env.HOCKPAY_SMOKE_RISK_SWEEP_WAIT_MS ?? 30000);

/**
 * A receita documentada: cria e confirma 5 Pix de R$ 1.000 pela API key, 10
 * chamadas. Em LIVE quem confirma e o proprio lojista, por /dev/simulate.
 */
async function fivePixOfOneThousand(apiKey, label) {
  const ids = [];
  for (let index = 1; index <= 5; index += 1) {
    ids.push(await confirmedPix(apiKey, `${label}-${index}`, 100000));
  }
  return ids;
}

/** Cria e confirma um Pix pela API key: 2 chamadas. */
async function confirmedPix(apiKey, label, amount) {
  const created = await charge(apiKey, label, amount);
  check(created.status === 201, `${label} charge answered ${describe(created)}.`);
  const paymentId = created.body.payment.id;
  const confirmed = await new Client(`confirm ${label}`).request(
    `/dev/simulate/${paymentId}/confirm`,
    { method: 'POST', headers: { Authorization: `Bearer ${apiKey}` } },
  );
  check(
    confirmed.status >= 200 && confirmed.status < 300,
    `${label} confirm answered ${describe(confirmed)}.`,
  );
  return paymentId;
}

/**
 * A receita de Transacoes rapidas: cria 20 Pix de R$ 10 pela API key e nao
 * confirma nenhum, 20 chamadas. Pendente conta: a regra le `createdAt`.
 */
async function twentyPixUnconfirmed(apiKey, label) {
  const ids = [];
  for (let index = 1; index <= 20; index += 1) {
    const created = await charge(apiKey, `${label}-${index}`, 1000);
    check(created.status === 201, `${label}-${index} charge answered ${describe(created)}.`);
    ids.push(created.body.payment.id);
  }
  return ids;
}

/** Os Cartoes de teste da receita de Taxa de Recusa, como o RUNBOOK os publica. */
const APPROVING_CARDS = ['4242424242424242', '5555555555554444'];
const DECLINING_CARDS = [
  '4000000000009995',
  '4000000000009979',
  '4000000000000127',
  '4000000000000069',
  '4000000000000002',
];

/** Cobranca de cartao pela API key: aprovada ou recusada na hora (docs/adr/0013). */
async function chargeCard(apiKey, label, number) {
  return new Client(`card ${label}`).request('/payments', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Idempotency-Key': `op-${label}-${runId}` },
    body: {
      amount: 10000,
      description: `Operator smoke ${label}`,
      paymentMethod: 'CREDIT_CARD',
      card: {
        number,
        expMonth: 12,
        expYear: new Date().getUTCFullYear() + 3,
        cvc: '123',
        holderName: 'OPERATOR PAYER',
      },
      customer: {
        name: `Operator Payer ${label}`,
        email: `op-payer-${label}-${runId}@hockpay.local`,
      },
    },
  });
}

/**
 * A receita de Taxa de Recusa: `declined` cartoes de R$ 100 com os Cartoes de
 * teste que recusam, girando pelos cinco motivos, e depois `approved` com os
 * que aprovam. Uma chamada por cartao. Devolve os ids das Recusas.
 */
async function cardAttempts(apiKey, label, { declined, approved = 0 }) {
  const declinedIds = [];
  for (let index = 0; index < declined; index += 1) {
    const response = await chargeCard(
      apiKey,
      `${label}-declined-${index + 1}`,
      DECLINING_CARDS[index % DECLINING_CARDS.length],
    );
    check(
      response.status === 201 && response.body?.payment?.status === 'FAILED',
      `${label} declining card ${index + 1} answered ${describe(response)}; expected 201 FAILED.`,
    );
    declinedIds.push(response.body.payment.id);
  }
  for (let index = 0; index < approved; index += 1) {
    const response = await chargeCard(
      apiKey,
      `${label}-approved-${index + 1}`,
      APPROVING_CARDS[index % APPROVING_CARDS.length],
    );
    check(
      response.status === 201 && response.body?.payment?.status === 'CONFIRMED',
      `${label} approving card ${index + 1} answered ${describe(response)}; expected 201 CONFIRMED.`,
    );
  }
  return declinedIds;
}

/** Cria um Pix e o falha por /dev/simulate: 2 chamadas. */
async function failedPix(apiKey, label) {
  const created = await charge(apiKey, label, 10000);
  check(created.status === 201, `${label} charge answered ${describe(created)}.`);
  const failed = await new Client(`fail ${label}`).request(
    `/dev/simulate/${created.body.payment.id}/fail`,
    { method: 'POST', headers: { Authorization: `Bearer ${apiKey}` } },
  );
  check(
    failed.status === 200 && failed.body?.payment?.status === 'FAILED',
    `${label} fail answered ${describe(failed)}; expected 200 FAILED.`,
  );
}

/**
 * As abertas de uma loja, todos os tipos; `ofType` filtra um tipo.
 *
 * A varredura roda a cada segundo enquanto o smoke le: uma Suspeita levantada
 * entre a pagina e a contagem faz o `total` passar dos itens uma vez. Le de
 * novo antes de cobrar a contagem; uma diferenca que persiste e defeito.
 */
async function openSuspicionsOf(desk, storeId) {
  let walk;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    walk = await collectPages(desk, '/operator/suspicions', {}, 100);
    if (walk.totals.every((total) => total === walk.items.length)) break;
    await sleep(300);
  }
  checkWalk('Open Suspicions', walk, 100);
  const mine = walk.items.filter((item) => item.store?.id === storeId);
  return { walk, mine, ofType: (type) => mine.filter((item) => item.type === type) };
}

/** Espera a varredura do worker levantar uma Suspeita do tipo na loja. */
async function waitForOpen(desk, storeId, type) {
  let found;
  let polls = 0;
  for (const deadline = Date.now() + RISK_SWEEP_WAIT_MS; Date.now() < deadline;) {
    polls += 1;
    found = await openSuspicionsOf(desk, storeId);
    if (found.ofType(type).length > 0) break;
    await sleep(500);
  }
  check(
    found?.ofType(type).length === 1,
    `After ${RISK_SWEEP_WAIT_MS}ms (${polls} polls) the store has ${found?.ofType(type).length ?? 0} open ${type} Suspicion(s); expected 1. Is the worker up with WORKER_CRON_RISK_SWEEP?`,
  );
  return found;
}

async function scenarioRisk() {
  step(
    '8. Risk: a desk of its own and nine stores approved for LIVE, one per recipe and environment and one under the sample',
  );
  // Operador proprio: a trilha do operador A e contada linha a linha acima.
  const operator = await createOperator('risk');
  await operator.client.ok('/operator/auth/login', {
    method: 'POST',
    body: { email: operator.email, password: operator.password },
  });
  const { id: operatorId } = await operator.client.ok('/operator/me');
  const desk = operator.client;

  const owner = await createMerchant('risk');
  const approve = async (storeId) => {
    await owner.client.ok(`/stores/${storeId}/live-request`, { method: 'POST' });
    await desk.ok(`/operator/stores/${storeId}/live-status`, {
      method: 'POST',
      body: { decision: 'approve', reason: `smoke risk approve ${runId}` },
    });
  };
  /**
   * Uma loja nova do lojista, aprovada para LIVE pela mesa, com a API key do
   * ambiente em que a receita roda. A ordem importa: a key sai escopada na
   * loja que acabou de ser criada.
   */
  const approvedStore = async (label, environment) => {
    const storeId = await createStore(owner, label);
    const apiKey = await createApiKey(owner, environment);
    await approve(storeId);
    return { storeId, apiKey };
  };
  // A loja que so movimenta TEST tambem esta aprovada: o que o smoke prova e
  // que o motor soma so LIVE, e nao apenas que pula loja sem LIVE.
  const { storeId: testStoreId, apiKey: testStoreKey } = await approvedStore('risk-test', 'TEST');
  const { storeId: liveStoreId, apiKey: liveStoreKey } = await approvedStore('risk-live', 'LIVE');
  // Valor atipico: lojas proprias e sem historico, para a medida e o id
  // sairem exatos e nenhuma receita contaminar a outra.
  const { storeId: atypicalTestStoreId, apiKey: atypicalTestKey } = await approvedStore(
    'risk-atypical-test',
    'TEST',
  );
  const { storeId: atypicalStoreId, apiKey: atypicalKey } = await approvedStore(
    'risk-atypical-live',
    'LIVE',
  );
  // Transacoes rapidas: o mesmo, com a contagem de criados no lugar do valor.
  const { storeId: rapidTestStoreId, apiKey: rapidTestKey } = await approvedStore(
    'risk-rapid-test',
    'TEST',
  );
  const { storeId: rapidStoreId, apiKey: rapidKey } = await approvedStore(
    'risk-rapid-live',
    'LIVE',
  );
  // Taxa de Recusa: uma loja por ambiente, e uma terceira que fica uma
  // tentativa de cartao abaixo da amostra minima.
  const { storeId: declineTestStoreId, apiKey: declineTestKey } = await approvedStore(
    'risk-decline-test',
    'TEST',
  );
  const { storeId: declineStoreId, apiKey: declineKey } = await approvedStore(
    'risk-decline-live',
    'LIVE',
  );
  const { storeId: declineShortStoreId, apiKey: declineShortKey } = await approvedStore(
    'risk-decline-short',
    'LIVE',
  );

  step('8. Risk: the TEST store confirms 5 Pix of R$ 1.000 in TEST');
  await fivePixOfOneThousand(testStoreKey, `risk-test-${runId}`);

  step('8. Risk: the LIVE store confirms 5 Pix of R$ 1.000 in LIVE (the documented recipe)');
  const livePaymentIds = await fivePixOfOneThousand(liveStoreKey, `risk-live-${runId}`);
  const recipeDoneAt = Date.now();

  step('8. Risk: another TEST store confirms 1 Pix of R$ 3.000 in TEST');
  await confirmedPix(atypicalTestKey, `risk-atypical-test-${runId}`, 300000);

  step(
    '8. Risk: another LIVE store confirms 1 Pix of R$ 3.000 in LIVE (the atypical amount recipe)',
  );
  const atypicalPaymentId = await confirmedPix(atypicalKey, `risk-atypical-live-${runId}`, 300000);

  step('8. Risk: another TEST store creates 20 Pix in TEST and confirms none');
  await twentyPixUnconfirmed(rapidTestKey, `risk-rapid-test-${runId}`);

  step(
    '8. Risk: another LIVE store creates 20 Pix in LIVE and confirms none (the rapid payments recipe)',
  );
  const rapidPaymentIds = await twentyPixUnconfirmed(rapidKey, `risk-rapid-live-${runId}`);

  step('8. Risk: another TEST store makes 10 cards in TEST, 7 of them declined');
  await cardAttempts(declineTestKey, `risk-decline-test-${runId}`, { declined: 7, approved: 3 });

  step(
    '8. Risk: another LIVE store makes 10 cards in LIVE, 7 declined and 3 approved (the decline rate recipe)',
  );
  const declinedPaymentIds = await cardAttempts(declineKey, `risk-decline-live-${runId}`, {
    declined: 7,
    approved: 3,
  });

  step('8. Risk: another LIVE store makes 9 cards in LIVE, all declined, and fails one Pix');
  await cardAttempts(declineShortKey, `risk-decline-short-${runId}`, { declined: 9 });
  // Se o Pix contasse como tentativa, seriam 10 de 10.
  await failedPix(declineShortKey, `risk-decline-short-pix-${runId}`);

  step('8. Risk: the sweep raises a volume Suspicion against the floor');
  const found = await waitForOpen(desk, liveStoreId, 'VOLUME');
  check(
    found.mine.length === 1,
    `The volume store has ${JSON.stringify(found.mine.map((item) => item.type))} open; expected only VOLUME.`,
  );
  const [suspicion] = found.mine;
  const { evidence } = suspicion;
  check(
    suspicion.type === 'VOLUME' &&
      suspicion.status === 'OPEN' &&
      suspicion.storeId === liveStoreId &&
      suspicion.store.name === `Operator risk-live ${runId}` &&
      suspicion.resolvedBy === null &&
      suspicion.reason === null,
    `The Suspicion is ${JSON.stringify({ ...suspicion, evidence: undefined })}.`,
  );
  // Loja sem historico: media 0, e o piso de R$ 5.000 vence. A soma e a dos 5
  // Pix, contados pelo paidAt.
  check(
    evidence.measure === 500000 &&
      evidence.storeAverage === 0 &&
      evidence.floor === 500000 &&
      evidence.threshold === 500000 &&
      evidence.reference === 'FLOOR' &&
      evidence.sampleSize === null,
    `The evidence is ${JSON.stringify(evidence)}; expected 500000 against the FLOOR of 500000, with no sampleSize.`,
  );
  check(
    JSON.stringify([...evidence.paymentIds].sort()) === JSON.stringify([...livePaymentIds].sort()),
    `The evidence holds ${JSON.stringify(evidence.paymentIds)}; expected the 5 LIVE payments ${JSON.stringify(livePaymentIds)}.`,
  );
  const windowStart = Date.parse(evidence.windowStart);
  const windowEnd = Date.parse(evidence.windowEnd);
  check(
    windowEnd - windowStart === 60 * 60 * 1000 &&
      windowEnd >= recipeDoneAt - 1000 &&
      Date.parse(suspicion.createdAt) === windowEnd,
    `The window is ${evidence.windowStart} to ${evidence.windowEnd}, raised at ${suspicion.createdAt}; expected one hour ending at the sweep, after the recipe.`,
  );
  const raisedAt = found.walk.items.map((item) => Date.parse(item.createdAt));
  check(
    raisedAt.every((value, index) => index === 0 || raisedAt[index - 1] <= value),
    'The open Suspicions are not listed oldest first.',
  );

  step('8. Risk: the TEST volume of an approved store raises nothing');
  check(
    !found.walk.items.some((item) => item.store?.id === testStoreId),
    'A store that only moved TEST has an open Suspicion.',
  );

  step('8. Risk: the sweep raises an atypical amount Suspicion against the floor');
  const foundAtypical = await waitForOpen(desk, atypicalStoreId, 'ATYPICAL_AMOUNT');
  const [atypical] = foundAtypical.ofType('ATYPICAL_AMOUNT');
  check(
    atypical.status === 'OPEN' &&
      atypical.storeId === atypicalStoreId &&
      atypical.store.name === `Operator risk-atypical-live ${runId}`,
    `The atypical amount Suspicion is ${JSON.stringify({ ...atypical, evidence: undefined })}.`,
  );
  // Loja sem historico: ticket medio 0, e o piso de R$ 3.000 vence. A medida
  // e o maior pagamento da hora, e a evidencia e o unico pagamento dela.
  check(
    atypical.evidence.measure === 300000 &&
      atypical.evidence.storeAverage === 0 &&
      atypical.evidence.floor === 300000 &&
      atypical.evidence.threshold === 300000 &&
      atypical.evidence.reference === 'FLOOR' &&
      atypical.evidence.sampleSize === null &&
      JSON.stringify(atypical.evidence.paymentIds) === JSON.stringify([atypicalPaymentId]),
    `The atypical evidence is ${JSON.stringify(atypical.evidence)}; expected 300000 against the FLOOR of 300000 with ${atypicalPaymentId}.`,
  );
  check(
    Date.parse(atypical.evidence.windowEnd) - Date.parse(atypical.evidence.windowStart) ===
      60 * 60 * 1000,
    `The atypical window is ${atypical.evidence.windowStart} to ${atypical.evidence.windowEnd}; expected one hour.`,
  );

  step('8. Risk: the sweep raises a rapid payments Suspicion against the floor');
  const foundRapid = await waitForOpen(desk, rapidStoreId, 'RAPID_PAYMENTS');
  const [rapid] = foundRapid.ofType('RAPID_PAYMENTS');
  check(
    rapid.status === 'OPEN' &&
      rapid.storeId === rapidStoreId &&
      rapid.store.name === `Operator risk-rapid-live ${runId}`,
    `The rapid payments Suspicion is ${JSON.stringify({ ...rapid, evidence: undefined })}.`,
  );
  // Centesimos de pagamento (docs/adr/0012): 2000 sao 20 pagamentos. Loja sem
  // historico: media 0, e o piso de 20 vence. Os 20 Pix pendentes contam.
  check(
    rapid.evidence.measure === 2000 &&
      rapid.evidence.storeAverage === 0 &&
      rapid.evidence.floor === 2000 &&
      rapid.evidence.threshold === 2000 &&
      rapid.evidence.reference === 'FLOOR' &&
      rapid.evidence.sampleSize === null,
    `The rapid payments evidence is ${JSON.stringify(rapid.evidence)}; expected 2000 against the FLOOR of 2000, with no sampleSize.`,
  );
  check(
    JSON.stringify([...rapid.evidence.paymentIds].sort()) ===
      JSON.stringify([...rapidPaymentIds].sort()),
    `The rapid payments evidence holds ${JSON.stringify(rapid.evidence.paymentIds)}; expected the 20 LIVE payments ${JSON.stringify(rapidPaymentIds)}.`,
  );
  check(
    Date.parse(rapid.evidence.windowEnd) - Date.parse(rapid.evidence.windowStart) ===
      10 * 60 * 1000,
    `The rapid payments window is ${rapid.evidence.windowStart} to ${rapid.evidence.windowEnd}; expected 10 minutes.`,
  );

  step('8. Risk: the sweep raises a decline rate Suspicion against the floor');
  const foundDecline = await waitForOpen(desk, declineStoreId, 'DECLINE_RATE');
  const [decline] = foundDecline.ofType('DECLINE_RATE');
  check(
    decline.status === 'OPEN' &&
      decline.storeId === declineStoreId &&
      decline.store.name === `Operator risk-decline-live ${runId}`,
    `The decline rate Suspicion is ${JSON.stringify({ ...decline, evidence: undefined })}.`,
  );
  // Pontos-base (docs/adr/0014): 7 Recusas em 10 tentativas sao 7000. Loja sem
  // historico: taxa 0, e o piso de 5000 (50%) vence. A amostra vai junto.
  check(
    decline.evidence.measure === 7000 &&
      decline.evidence.storeAverage === 0 &&
      decline.evidence.floor === 5000 &&
      decline.evidence.threshold === 5000 &&
      decline.evidence.reference === 'FLOOR' &&
      decline.evidence.sampleSize === 10,
    `The decline rate evidence is ${JSON.stringify(decline.evidence)}; expected 7000 of a sample of 10 against the FLOOR of 5000.`,
  );
  check(
    JSON.stringify([...decline.evidence.paymentIds].sort()) ===
      JSON.stringify([...declinedPaymentIds].sort()),
    `The decline rate evidence holds ${JSON.stringify(decline.evidence.paymentIds)}; expected the 7 Recusas ${JSON.stringify(declinedPaymentIds)}.`,
  );
  check(
    Date.parse(decline.evidence.windowEnd) - Date.parse(decline.evidence.windowStart) ===
      60 * 60 * 1000,
    `The decline rate window is ${decline.evidence.windowStart} to ${decline.evidence.windowEnd}; expected one hour.`,
  );
  // A mesa abre as Recusas da evidencia pelos pagamentos LIVE da loja, com o
  // metodo, o final e o codigo cru do motivo.
  const failedOfStore = await desk.ok(
    `/operator/stores/${declineStoreId}/payments?environment=LIVE&status=FAILED&limit=100`,
  );
  const failedById = new Map(failedOfStore.payments.map((payment) => [payment.id, payment]));
  check(
    decline.evidence.paymentIds.every((id) => {
      const payment = failedById.get(id);
      return (
        payment?.paymentMethod === 'CREDIT_CARD' &&
        typeof payment.card?.last4 === 'string' &&
        typeof payment.failedReason === 'string'
      );
    }),
    `The store's LIVE FAILED payments are ${JSON.stringify(failedOfStore.payments.map((payment) => [payment.id, payment.paymentMethod, payment.failedReason]))}; expected every Recusa of the evidence as a card with its reason.`,
  );

  step('8. Risk: sweeps keep running, and each recipe raised only its own type');
  await sleep(2500);
  const later = await openSuspicionsOf(desk, liveStoreId);
  check(
    later.mine.length === 1 && later.mine[0].id === suspicion.id,
    `After more sweeps the volume store has ${JSON.stringify(later.mine.map((item) => [item.type, item.id]))}; expected only VOLUME ${suspicion.id} (5 Pix of R$ 1.000 are under the R$ 3.000 of the atypical amount and the 20 of rapid payments).`,
  );
  const laterAtypical = await openSuspicionsOf(desk, atypicalStoreId);
  check(
    laterAtypical.mine.length === 1 && laterAtypical.mine[0].id === atypical.id,
    `After more sweeps the atypical store has ${JSON.stringify(laterAtypical.mine.map((item) => [item.type, item.id]))}; expected only ATYPICAL_AMOUNT ${atypical.id} (R$ 3.000 is under the R$ 5.000 of volume).`,
  );
  const laterRapid = await openSuspicionsOf(desk, rapidStoreId);
  check(
    laterRapid.mine.length === 1 && laterRapid.mine[0].id === rapid.id,
    `After more sweeps the rapid payments store has ${JSON.stringify(laterRapid.mine.map((item) => [item.type, item.id]))}; expected only RAPID_PAYMENTS ${rapid.id} (the 20 Pix are not paid, so no volume nor atypical amount).`,
  );
  const laterDecline = await openSuspicionsOf(desk, declineStoreId);
  check(
    laterDecline.mine.length === 1 && laterDecline.mine[0].id === decline.id,
    `After more sweeps the decline rate store has ${JSON.stringify(laterDecline.mine.map((item) => [item.type, item.id]))}; expected only DECLINE_RATE ${decline.id} (10 cards are under the 20 of rapid payments, and the 3 approved of R$ 100 under volume and atypical amount).`,
  );
  check(
    !laterDecline.walk.items.some((item) => item.store?.id === declineShortStoreId),
    'After more sweeps the store with 9 declined cards and a failed Pix has an open Suspicion; 9 attempts are under the sample of 10, and the Pix is not an attempt.',
  );
  for (const [label, storeId] of [
    ['volume', testStoreId],
    ['atypical amount', atypicalTestStoreId],
    ['rapid payments', rapidTestStoreId],
    ['decline rate', declineTestStoreId],
  ]) {
    check(
      !later.walk.items.some((item) => item.store?.id === storeId) &&
        !laterAtypical.walk.items.some((item) => item.store?.id === storeId) &&
        !laterRapid.walk.items.some((item) => item.store?.id === storeId) &&
        !laterDecline.walk.items.some((item) => item.store?.id === storeId),
      `After more sweeps the store that ran the ${label} recipe in TEST has an open Suspicion.`,
    );
  }

  step("8. Risk: each store's own list shows its Suspicion, and the TEST stores' are empty");
  // Le antes da trilha de proposito: o passo seguinte prova que esta leitura,
  // como a lista de abertas, nao grava store.investigated.
  const ofStore = await collectPages(desk, `/operator/stores/${liveStoreId}/suspicions`, {}, 100);
  checkWalk("The LIVE store's Suspicions", ofStore, 100);
  check(
    ofStore.items.length === 1 &&
      ofStore.items[0].id === suspicion.id &&
      ofStore.items[0].status === 'OPEN' &&
      ofStore.items[0].evidence.paymentIds.length === 5 &&
      ofStore.items[0].evidence.measure === 500000,
    `The LIVE store lists ${JSON.stringify(ofStore.items.map((item) => [item.id, item.status]))}; expected only ${suspicion.id}, OPEN, with its evidence.`,
  );
  const ofAtypicalStore = await desk.ok(`/operator/stores/${atypicalStoreId}/suspicions`);
  check(
    ofAtypicalStore.total === 1 &&
      ofAtypicalStore.data[0]?.id === atypical.id &&
      ofAtypicalStore.data[0].type === 'ATYPICAL_AMOUNT' &&
      ofAtypicalStore.data[0].status === 'OPEN',
    `The atypical store lists ${JSON.stringify(ofAtypicalStore.data.map((item) => [item.type, item.id, item.status]))}; expected only ${atypical.id}, ATYPICAL_AMOUNT, OPEN.`,
  );
  const ofRapidStore = await desk.ok(`/operator/stores/${rapidStoreId}/suspicions`);
  check(
    ofRapidStore.total === 1 &&
      ofRapidStore.data[0]?.id === rapid.id &&
      ofRapidStore.data[0].type === 'RAPID_PAYMENTS' &&
      ofRapidStore.data[0].status === 'OPEN' &&
      ofRapidStore.data[0].evidence.paymentIds.length === 20,
    `The rapid payments store lists ${JSON.stringify(ofRapidStore.data.map((item) => [item.type, item.id, item.status]))}; expected only ${rapid.id}, RAPID_PAYMENTS, OPEN.`,
  );
  const ofDeclineStore = await desk.ok(`/operator/stores/${declineStoreId}/suspicions`);
  check(
    ofDeclineStore.total === 1 &&
      ofDeclineStore.data[0]?.id === decline.id &&
      ofDeclineStore.data[0].type === 'DECLINE_RATE' &&
      ofDeclineStore.data[0].status === 'OPEN' &&
      ofDeclineStore.data[0].evidence.sampleSize === 10 &&
      ofDeclineStore.data[0].evidence.paymentIds.length === 7,
    `The decline rate store lists ${JSON.stringify(ofDeclineStore.data.map((item) => [item.type, item.id, item.status, item.evidence?.sampleSize]))}; expected only ${decline.id}, DECLINE_RATE, OPEN, sample 10.`,
  );
  for (const storeId of [
    testStoreId,
    atypicalTestStoreId,
    rapidTestStoreId,
    declineTestStoreId,
    declineShortStoreId,
  ]) {
    const ofQuietStore = await desk.ok(`/operator/stores/${storeId}/suspicions`);
    check(
      ofQuietStore.total === 0 && ofQuietStore.data.length === 0,
      `The store ${storeId} lists ${ofQuietStore.total} Suspicion(s); expected 0 (TEST only, or under the sample).`,
    );
  }

  step('8. Risk: the engine writes nothing on the trail, and reading the list neither');
  const trail = await collectPages(desk, '/operator/audit-logs', { operatorId }, 100);
  const actions = trail.items.map((line) => [line.action, line.targetId]);
  const expected = [
    ['store.live_approved', declineShortStoreId],
    ['store.live_approved', declineStoreId],
    ['store.live_approved', declineTestStoreId],
    ['store.live_approved', rapidStoreId],
    ['store.live_approved', rapidTestStoreId],
    ['store.live_approved', atypicalStoreId],
    ['store.live_approved', atypicalTestStoreId],
    ['store.live_approved', liveStoreId],
    ['store.live_approved', testStoreId],
    ['operator.login', operatorId],
  ];
  check(
    JSON.stringify(actions) === JSON.stringify(expected),
    `The risk desk trail is ${JSON.stringify(actions)}; expected ${JSON.stringify(expected)} (no store.investigated from listing).`,
  );
  const everyone = await collectPages(desk, '/operator/audit-logs', {}, 100);
  const aboutTheStore = everyone.items
    .filter((line) => line.targetId === liveStoreId)
    .map((line) => line.action);
  check(
    JSON.stringify(aboutTheStore) === JSON.stringify(['store.live_approved']),
    `The trail about the LIVE store is ${JSON.stringify(aboutTheStore)}; the engine must not write there.`,
  );

  step('8. Risk: confirming without a reason is refused, and the Suspicion stays open');
  const decision = `/operator/suspicions/${suspicion.id}/decision`;
  const withoutReason = await desk.request(decision, {
    method: 'POST',
    body: { verdict: 'confirmed' },
  });
  check(
    withoutReason.status === 422 &&
      withoutReason.body?.error?.code === 'OPERATOR_DECISION_REASON_REQUIRED',
    `Confirming without a reason answered ${describe(withoutReason)}; expected 422 OPERATOR_DECISION_REASON_REQUIRED.`,
  );
  const blankReason = await desk.request(decision, {
    method: 'POST',
    body: { verdict: 'confirmed', reason: '   ' },
  });
  check(
    blankReason.status === 422,
    `Confirming with a blank reason answered ${describe(blankReason)}; expected 422.`,
  );
  const unknownVerdict = await desk.request(decision, {
    method: 'POST',
    body: { verdict: 'procede', reason: 'smoke' },
  });
  check(
    unknownVerdict.status === 400 &&
      String(unknownVerdict.body?.error?.message).includes('confirmed, dismissed'),
    `An unknown verdict answered ${describe(unknownVerdict)}; expected 400 naming confirmed and dismissed.`,
  );
  const stillOpen = await openSuspicionsOf(desk, liveStoreId);
  check(
    stillOpen.mine.length === 1 && stillOpen.mine[0].id === suspicion.id,
    `After the refused decisions the store has ${JSON.stringify(stillOpen.mine.map((item) => item.id))} open; expected ${suspicion.id}.`,
  );

  step('8. Risk: confirming with a reason is accepted, and the Suspicion leaves the open list');
  const confirmReason = `smoke risk confirm ${runId}`;
  const confirmed = await desk.ok(decision, {
    method: 'POST',
    body: { verdict: 'confirmed', reason: confirmReason },
  });
  check(
    confirmed.suspicion?.id === suspicion.id &&
      confirmed.suspicion.status === 'CONFIRMED' &&
      confirmed.suspicion.reason === confirmReason &&
      confirmed.suspicion.resolvedBy === operatorId &&
      confirmed.suspicion.resolvedAt !== null,
    `The decision answered ${JSON.stringify(confirmed)}.`,
  );
  const afterDecision = await openSuspicionsOf(desk, liveStoreId);
  check(
    afterDecision.mine.length === 0,
    `After confirming, the store still has ${afterDecision.mine.length} open Suspicion(s).`,
  );

  step('8. Risk: a second decision is refused with 409');
  for (const verdict of ['confirmed', 'dismissed']) {
    const again = await desk.request(decision, {
      method: 'POST',
      body: { verdict, reason: `smoke risk again ${runId}` },
    });
    check(
      again.status === 409 && again.body?.error?.code === 'INVALID_SUSPICION_TRANSITION',
      `Deciding ${verdict} again answered ${describe(again)}; expected 409.`,
    );
  }

  step(
    "8. Risk: the store's own list keeps the resolved Suspicion, with verdict, reason, operator and date",
  );
  const resolvedOfStore = await desk.ok(`/operator/stores/${liveStoreId}/suspicions`);
  const [resolved] = resolvedOfStore.data;
  check(
    resolvedOfStore.total === 1 &&
      resolved?.id === suspicion.id &&
      resolved.status === 'CONFIRMED' &&
      resolved.reason === confirmReason &&
      resolved.resolvedBy === operatorId &&
      Date.parse(resolved.resolvedAt) >= Date.parse(resolved.createdAt),
    `After confirming, the store lists ${JSON.stringify(resolvedOfStore.data.map((item) => ({ ...item, evidence: undefined })))}.`,
  );

  step('8. Risk: the trail has store.suspicion_confirmed, with the store as target');
  const decided = await collectPages(desk, '/operator/audit-logs', { operatorId }, 100);
  const confirmations = decided.items.filter((line) => line.action === 'store.suspicion_confirmed');
  check(
    confirmations.length === 1,
    `The risk desk trail has ${confirmations.length} store.suspicion_confirmed line(s); expected 1 (refusals write nothing).`,
  );
  const [line] = confirmations;
  check(
    line.targetType === 'store' &&
      line.targetId === liveStoreId &&
      line.after?.suspicionId === suspicion.id &&
      line.after?.type === 'VOLUME' &&
      line.after?.verdict === 'CONFIRMED' &&
      line.reason === confirmReason &&
      typeof line.requestId === 'string',
    `The confirmation line is ${JSON.stringify(line)}.`,
  );
  check(
    decided.items.length === expected.length + 1,
    `The risk desk trail has ${decided.items.length} lines; expected ${expected.length + 1}.`,
  );

  step('8. Risk: confirming is only a verdict, the store stays approved for LIVE');
  const { store: stillApproved } = await desk.ok(`/operator/stores/${liveStoreId}`);
  check(
    stillApproved.liveStatus === 'APPROVED',
    `After confirming, the store is ${stillApproved.liveStatus}; expected APPROVED.`,
  );

  step('8. Risk: the atypical amount is decided by the same route, reason required');
  const atypicalDecision = `/operator/suspicions/${atypical.id}/decision`;
  const atypicalWithoutReason = await desk.request(atypicalDecision, {
    method: 'POST',
    body: { verdict: 'dismissed' },
  });
  check(
    atypicalWithoutReason.status === 422 &&
      atypicalWithoutReason.body?.error?.code === 'OPERATOR_DECISION_REASON_REQUIRED',
    `Dismissing the atypical amount without a reason answered ${describe(atypicalWithoutReason)}; expected 422 OPERATOR_DECISION_REASON_REQUIRED.`,
  );
  const dismissReason = `smoke risk dismiss atypical ${runId}`;
  const dismissed = await desk.ok(atypicalDecision, {
    method: 'POST',
    body: { verdict: 'dismissed', reason: dismissReason },
  });
  check(
    dismissed.suspicion?.id === atypical.id &&
      dismissed.suspicion.type === 'ATYPICAL_AMOUNT' &&
      dismissed.suspicion.status === 'DISMISSED' &&
      dismissed.suspicion.reason === dismissReason &&
      dismissed.suspicion.resolvedBy === operatorId,
    `The atypical decision answered ${JSON.stringify(dismissed)}.`,
  );
  const atypicalAgain = await desk.request(atypicalDecision, {
    method: 'POST',
    body: { verdict: 'confirmed', reason: `smoke risk atypical again ${runId}` },
  });
  check(
    atypicalAgain.status === 409 &&
      atypicalAgain.body?.error?.code === 'INVALID_SUSPICION_TRANSITION',
    `Deciding the atypical amount again answered ${describe(atypicalAgain)}; expected 409.`,
  );
  const afterAtypical = await openSuspicionsOf(desk, atypicalStoreId);
  check(
    afterAtypical.mine.length === 0,
    `After dismissing, the atypical store still has ${afterAtypical.mine.length} open Suspicion(s).`,
  );

  step('8. Risk: the trail has store.suspicion_dismissed with the type ATYPICAL_AMOUNT');
  const dismissals = (
    await collectPages(desk, '/operator/audit-logs', { operatorId }, 100)
  ).items.filter((entry) => entry.action === 'store.suspicion_dismissed');
  check(
    dismissals.length === 1 &&
      dismissals[0].targetType === 'store' &&
      dismissals[0].targetId === atypicalStoreId &&
      dismissals[0].after?.suspicionId === atypical.id &&
      dismissals[0].after?.type === 'ATYPICAL_AMOUNT' &&
      dismissals[0].after?.verdict === 'DISMISSED' &&
      dismissals[0].reason === dismissReason,
    `The dismissal lines are ${JSON.stringify(dismissals)}; expected one for ${atypical.id} with type ATYPICAL_AMOUNT.`,
  );

  step('8. Risk: rapid payments are confirmed by the same route');
  const rapidReason = `smoke risk confirm rapid ${runId}`;
  const rapidConfirmed = await desk.ok(`/operator/suspicions/${rapid.id}/decision`, {
    method: 'POST',
    body: { verdict: 'confirmed', reason: rapidReason },
  });
  check(
    rapidConfirmed.suspicion?.id === rapid.id &&
      rapidConfirmed.suspicion.type === 'RAPID_PAYMENTS' &&
      rapidConfirmed.suspicion.status === 'CONFIRMED' &&
      rapidConfirmed.suspicion.reason === rapidReason &&
      rapidConfirmed.suspicion.resolvedBy === operatorId,
    `The rapid payments decision answered ${JSON.stringify(rapidConfirmed)}.`,
  );
  const afterRapid = await openSuspicionsOf(desk, rapidStoreId);
  check(
    afterRapid.mine.length === 0,
    `After confirming, the rapid payments store still has ${afterRapid.mine.length} open Suspicion(s).`,
  );

  step('8. Risk: the trail has store.suspicion_confirmed with the type RAPID_PAYMENTS');
  const rapidConfirmations = (
    await collectPages(desk, '/operator/audit-logs', { operatorId }, 100)
  ).items.filter(
    (entry) => entry.action === 'store.suspicion_confirmed' && entry.targetId === rapidStoreId,
  );
  check(
    rapidConfirmations.length === 1 &&
      rapidConfirmations[0].targetType === 'store' &&
      rapidConfirmations[0].after?.suspicionId === rapid.id &&
      rapidConfirmations[0].after?.type === 'RAPID_PAYMENTS' &&
      rapidConfirmations[0].after?.verdict === 'CONFIRMED' &&
      rapidConfirmations[0].reason === rapidReason,
    `The rapid payments confirmation lines are ${JSON.stringify(rapidConfirmations)}; expected one for ${rapid.id} with type RAPID_PAYMENTS.`,
  );

  step('8. Risk: the decline rate is dismissed by the same route, reason required');
  const declineDecision = `/operator/suspicions/${decline.id}/decision`;
  const declineWithoutReason = await desk.request(declineDecision, {
    method: 'POST',
    body: { verdict: 'dismissed' },
  });
  check(
    declineWithoutReason.status === 422 &&
      declineWithoutReason.body?.error?.code === 'OPERATOR_DECISION_REASON_REQUIRED',
    `Dismissing the decline rate without a reason answered ${describe(declineWithoutReason)}; expected 422 OPERATOR_DECISION_REASON_REQUIRED.`,
  );
  const declineReason = `smoke risk dismiss decline ${runId}`;
  const declineDismissed = await desk.ok(declineDecision, {
    method: 'POST',
    body: { verdict: 'dismissed', reason: declineReason },
  });
  check(
    declineDismissed.suspicion?.id === decline.id &&
      declineDismissed.suspicion.type === 'DECLINE_RATE' &&
      declineDismissed.suspicion.status === 'DISMISSED' &&
      declineDismissed.suspicion.reason === declineReason &&
      declineDismissed.suspicion.resolvedBy === operatorId &&
      declineDismissed.suspicion.evidence?.sampleSize === 10,
    `The decline rate decision answered ${JSON.stringify(declineDismissed)}.`,
  );
  const afterDecline = await openSuspicionsOf(desk, declineStoreId);
  check(
    afterDecline.mine.length === 0,
    `After dismissing, the decline rate store still has ${afterDecline.mine.length} open Suspicion(s).`,
  );

  step('8. Risk: the trail has store.suspicion_dismissed with the type DECLINE_RATE');
  const declineDismissals = (
    await collectPages(desk, '/operator/audit-logs', { operatorId }, 100)
  ).items.filter(
    (entry) => entry.action === 'store.suspicion_dismissed' && entry.targetId === declineStoreId,
  );
  check(
    declineDismissals.length === 1 &&
      declineDismissals[0].targetType === 'store' &&
      declineDismissals[0].after?.suspicionId === decline.id &&
      declineDismissals[0].after?.type === 'DECLINE_RATE' &&
      declineDismissals[0].after?.verdict === 'DISMISSED' &&
      declineDismissals[0].reason === declineReason,
    `The decline rate dismissal lines are ${JSON.stringify(declineDismissals)}; expected one for ${decline.id} with type DECLINE_RATE.`,
  );

  step('8. Risk: the list is a desk route, a merchant does not read it');
  for (const headers of [
    { Cookie: `hockpay_at=${owner.client.cookies.get('hockpay_at')}` },
    { Authorization: `Bearer ${liveStoreKey}` },
  ]) {
    const refused = await new Client('outsider').request('/operator/suspicions', { headers });
    check(
      refused.status === 401,
      `/operator/suspicions with ${Object.keys(headers)[0]} answered ${describe(refused)}.`,
    );
    const ownStore = await new Client('outsider').request(
      `/operator/stores/${liveStoreId}/suspicions`,
      { headers },
    );
    check(
      ownStore.status === 401,
      `/operator/stores/:id/suspicions of the merchant's own store with ${Object.keys(headers)[0]} answered ${describe(ownStore)}.`,
    );
  }
}

async function run() {
  const startedAt = Date.now();
  step(`Using API ${API_URL}`);

  const merchant = await createMerchant('main');
  const storeId = await createStore(merchant, 'main');
  const testKey = await createApiKey(merchant, 'TEST');
  const otherMerchant = await createMerchant('other');
  const operatorA = await createOperator('a');

  const ctx = { merchant, otherMerchant, storeId, testKey, operatorA };

  await scenarioAuthBoundary(ctx);
  await scenarioLiveEnablement(ctx);
  await scenarioCommercialTerms(ctx);
  await scenarioAutomaticRelease();
  await scenarioInvestigation(ctx);
  await scenarioMoney(ctx);
  await scenarioTrail(ctx);
  await scenarioPagination(ctx);
  await scenarioLogout(ctx);
  await scenarioRisk();

  step(`Smoke flow completed: ${assertions()} assertions in ${Date.now() - startedAt}ms`);
}

try {
  await run();
} catch (error) {
  console.error(`[smoke:operator] FAILED after ${assertions()} assertions: ${formatError(error)}`);
  process.exitCode = 1;
}
