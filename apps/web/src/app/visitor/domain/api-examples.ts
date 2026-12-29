import { environment } from './api-contracts';

/**
 * O que a landing mostra da API: pedidos para copiar e eventos para reconhecer.
 *
 * Quem lê escreve a integração a partir daqui, então isto é contrato, não
 * ilustração. `api-examples.spec.ts` confere os eventos com `docs/EVENTS.md` e
 * roda o exemplo em Node.
 */
export const CHARGE_ID = 'pay_3f8Ka92LmQ';

/** O pedaço de cada evento que cabe na página: os outros campos viram `…`. */
export const EVENT_EXAMPLES = {
  confirmed: {
    type: 'payment.confirmed',
    data: { id: CHARGE_ID, status: 'CONFIRMED', amount: 25000, fee: 298, netAmount: 24702 },
  },
  failed: {
    type: 'payment.failed',
    data: { id: CHARGE_ID, status: 'FAILED', failedReason: 'insufficient_funds' },
  },
  expired: {
    type: 'payment.expired',
    data: { id: CHARGE_ID, status: 'EXPIRED', amount: 25000 },
  },
} as const;

/** O JSON como a API manda, com `…` no fim do objeto de dentro, que tem mais campos. */
export function excerpt(body: object): string {
  return JSON.stringify(body, null, 2).replace(/\n {2}\}\n\}$/, ',\n    …\n  }\n}');
}

/** A mesma `Idempotency-Key` outra vez: volta a resposta gravada, com o status dela. */
export const REPLAY_SAMPLE = `HTTP/1.1 201 Created
X-Idempotency-Replayed: true

${excerpt({ payment: { id: CHARGE_ID } })}`;

/** Sem comentário: o zsh do Mac, colado na linha de comando, toma `#` por um comando. */
export const CURL_SAMPLE = `BASE=${environment.apiBaseUrl}

curl -X POST $BASE/payments \\
  -H "Authorization: Bearer $HOCKPAY_TEST_KEY" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: order_1042" \\
  -d '{
    "amount": 25000,
    "paymentMethod": "PIX",
    "customer": { "document": "12345678909" }
  }'

PAYMENT_ID=cole_aqui_o_payment.id

curl -X POST $BASE/dev/simulate/$PAYMENT_ID/confirm \\
  -H "Authorization: Bearer $HOCKPAY_TEST_KEY"`;

/** Outra `Idempotency-Key`: com a do cURL, viria a cobrança que ele já confirmou. */
export const NODE_SAMPLE = `const base = "${environment.apiBaseUrl}";
const key = process.env.HOCKPAY_TEST_KEY;

const res = await fetch(\`\${base}/payments\`, {
  method: "POST",
  headers: {
    Authorization: \`Bearer \${key}\`,
    "Content-Type": "application/json",
    "Idempotency-Key": "order_1043",
  },
  body: JSON.stringify({
    amount: 25_000,
    paymentMethod: "PIX",
    customer: { document: "12345678909" },
  }),
});
const { payment } = await res.json();

// o final é seu: confirm, fail ou expire
const end = "fail?reason=insufficient_funds";
await fetch(\`\${base}/dev/simulate/\${payment.id}/\${end}\`, {
  method: "POST",
  headers: { Authorization: \`Bearer \${key}\` },
});`;

export const WEBHOOK_SAMPLE = `POST /webhooks/hockpay
Content-Type: application/json
X-Hockpay-Timestamp: 1778846400
X-Hockpay-Signature: sha256=8b41c…

${excerpt({
  id: 'evt_1f6b0d92',
  type: EVENT_EXAMPLES.confirmed.type,
  version: 1,
  created_at: '2026-05-15T12:00:00.000Z',
  data: EVENT_EXAMPLES.confirmed.data,
})}`;
