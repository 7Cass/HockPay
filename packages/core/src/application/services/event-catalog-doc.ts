import {
  EVENT_CATALOG,
  EventDefinition,
  PublicEventType,
} from '../../domain/constants/event-catalog';
import { EVENT_EXAMPLES } from './event-catalog-examples';
import { buildWebhookEventPayload } from './webhook-payload-builder.service';

const GENERATED_AT_ID = 'evt_1f6b0d92';
const GENERATED_AT = new Date('2026-05-15T12:00:00.000Z');

/**
 * A conferencia da assinatura, pronta para copiar. `hmac-signer.service.spec.ts`,
 * na infrastructure, roda este trecho contra o servico que assina, e a landing
 * mostra o mesmo.
 */
const SIGNATURE_RECIPE = [
  'import { createHmac, timingSafeEqual } from "node:crypto";',
  '',
  '// body: o corpo cru, antes do JSON.parse',
  'export function isFromHockpay(headers, body) {',
  '  const secret = process.env.HOCKPAY_WEBHOOK_SECRET;',
  '  const sentAt = headers["x-hockpay-timestamp"];',
  '  const hash = createHmac("sha256", secret)',
  '    .update(secret + sentAt + body)',
  '    .digest("hex");',
  '',
  '  const mine = Buffer.from(`sha256=${hash}`);',
  '  const theirs = Buffer.from(headers["x-hockpay-signature"] ?? "");',
  '  const fresh = Math.abs(Date.now() / 1000 - sentAt) < 300;',
  '  return (',
  '    fresh &&',
  '    mine.length === theirs.length &&',
  '    timingSafeEqual(mine, theirs)',
  '  );',
  '}',
];

function renderExample(eventType: PublicEventType, definition: EventDefinition): string {
  const data = EVENT_EXAMPLES[eventType];

  // Eventos manuais nao passam pelo envelope; mostrar um seria documentar algo
  // que o endpoint do lojista nunca vai receber.
  const body =
    definition.delivery === 'manual'
      ? data
      : buildWebhookEventPayload(
          GENERATED_AT_ID,
          eventType,
          definition.version,
          GENERATED_AT,
          data,
        );

  return JSON.stringify(body, null, 2);
}

function renderEntry(eventType: PublicEventType): string {
  const definition = EVENT_CATALOG[eventType];
  return [
    `### \`${eventType}\``,
    '',
    `**v${definition.version}** · agregado \`${definition.aggregateType}\``,
    '',
    definition.summary,
    '',
    `_Quando:_ ${definition.emittedWhen}`,
    '',
    '```json',
    renderExample(eventType, definition),
    '```',
    '',
  ].join('\n');
}

/**
 * Gera `docs/EVENTS.md` a partir do catalogo.
 *
 * O doc e artefato, nao fonte: quem edita e `EVENT_CATALOG` mais
 * `EVENT_EXAMPLES`, e `pnpm docs:events` reescreve o arquivo. Um teste compara
 * as duas coisas, entao editar o Markdown na mao derruba a CI em vez de criar
 * uma segunda versao da verdade.
 */
export function renderEventCatalogMarkdown(): string {
  const types = Object.keys(EVENT_CATALOG) as PublicEventType[];
  const subscribable = types.filter((type) => EVENT_CATALOG[type].delivery === 'subscribable');
  const manual = types.filter((type) => EVENT_CATALOG[type].delivery === 'manual');

  const byAggregate = new Map<string, PublicEventType[]>();
  for (const type of subscribable) {
    const aggregate = EVENT_CATALOG[type].aggregateType;
    byAggregate.set(aggregate, [...(byAggregate.get(aggregate) ?? []), type]);
  }

  const lines: string[] = [
    '# Catálogo de eventos',
    '',
    '<!-- Arquivo gerado. Não edite à mão: mude `EVENT_CATALOG` em',
    '`packages/core/src/domain/constants/event-catalog.ts` (ou os exemplos em',
    '`event-catalog-examples.ts`) e rode `pnpm docs:events`. -->',
    '',
    'Este é o contrato externo dos webhooks do Hockpay. Todo evento assinável nasce',
    'no outbox, é entregue pelo worker e chega no endpoint do lojista dentro do',
    'mesmo envelope.',
    '',
    '## Envelope',
    '',
    '```json',
    JSON.stringify(
      buildWebhookEventPayload(GENERATED_AT_ID, 'payment.confirmed', 1, GENERATED_AT, {
        '...': 'o objeto do agregado',
      }),
      null,
      2,
    ),
    '```',
    '',
    '| Campo | Significado |',
    '| --- | --- |',
    '| `id` | Id do evento no outbox. Estável entre retries: use para deduplicar. |',
    '| `type` | Tipo do evento, um dos listados abaixo. |',
    '| `version` | Versão do contrato **deste tipo**, congelada quando o evento foi produzido. |',
    '| `created_at` | Quando o evento nasceu, não quando foi entregue. |',
    '| `data` | O objeto do agregado. `storeId` sempre presente. |',
    '',
    '### Sobre `version`',
    '',
    'A versão é por tipo, não global: `payment.confirmed` pode estar em v2 enquanto',
    '`withdrawal.created` segue em v1. Ela é gravada junto com o evento, então uma',
    'reentrega feita meses depois — inclusive a partir da DLQ — chega com a versão',
    'sob a qual o evento nasceu, e não com a versão que o código tem hoje.',
    '',
    'A versão sobe quando a forma de `data` muda de um jeito que quebra quem já',
    'consome: campo removido, renomeado, ou com o tipo trocado. Campo novo e',
    'opcional não sobe versão — trate `data` como aberto para extensão.',
    '',
    '## Método e cartão',
    '',
    'Todo evento `payment.*` traz `paymentMethod`: `PIX` ou `CREDIT_CARD`. No cartão,',
    '`card` traz só a Bandeira, o final e a validade:',
    '',
    '```json',
    JSON.stringify({ brand: 'VISA', last4: '4242', expMonth: 12, expYear: 2030 }, null, 2),
    '```',
    '',
    'O número inteiro e o CVV nunca saem do Hockpay: não são gravados e não entram em',
    'evento nenhum. O cartão nasce decidido, sem `pixCharge` e sem `expiresAt`: aprovado',
    'sai `payment.confirmed`, recusado sai `payment.failed` com o motivo da Recusa em',
    '`failedReason` e o instante em `failedAt` (o exemplo de `payment.failed` abaixo é',
    'uma Recusa). Não existe evento só de cartão.',
    '',
    'Pagamento que nasceu no checkout hospedado traz `checkoutSessionId`. No checkout,',
    'um cartão recusado não fecha a sessão: cada tentativa sai como `payment.failed`',
    'com o mesmo `checkoutSessionId`, e a que fecha (cartão aprovado ou Pix gerado) é a',
    'que a sessão aponta em `paymentId`.',
    '',
    '## Cabeçalhos',
    '',
    '| Cabeçalho | Conteúdo |',
    '| --- | --- |',
    '| `X-Hockpay-Signature` | `sha256=` e o HMAC-SHA256 da entrega, em hexadecimal: veja [Conferir a assinatura](#conferir-a-assinatura). |',
    '| `X-Hockpay-Timestamp` | Momento do envio em segundos unix (ex.: `1778846400`), o mesmo valor que entra na assinatura. Vale para entrega, reentrega manual e teste; rejeite valores longe do seu relógio (ex.: mais de 300 s) para barrar replay. |',
    '| `X-Hockpay-Webhook-Id` | Id da tentativa de entrega. |',
    '| `X-Request-ID` | Request que originou o evento, quando houver. |',
    '',
    '## Conferir a assinatura',
    '',
    'O HMAC-SHA256 é calculado sobre três coisas juntas, sem separador: o secret do',
    'webhook, o `X-Hockpay-Timestamp` e o corpo cru, como chegou. O mesmo secret é a',
    'chave. Um corpo que passou por `JSON.parse` e voltou a ser texto pode ter mudado,',
    'e a conta deixa de bater.',
    '',
    '```js',
    ...SIGNATURE_RECIPE,
    '```',
    '',
    '## Todos os eventos',
    '',
    '| Tipo | Versão | Agregado | O que aconteceu |',
    '| --- | --- | --- | --- |',
    ...subscribable.map((type) => {
      const definition = EVENT_CATALOG[type];
      return `| \`${type}\` | v${definition.version} | \`${definition.aggregateType}\` | ${definition.summary} |`;
    }),
    '',
  ];

  for (const [aggregate, types_] of byAggregate) {
    lines.push(`## ${aggregate}`, '');
    for (const type of types_) {
      lines.push(renderEntry(type));
    }
  }

  lines.push(
    '## Disparos de teste',
    '',
    'Não são assináveis e não passam pelo outbox: só acontecem quando o lojista pede',
    'um teste. Hoje eles **não** usam o envelope acima — vão com um corpo próprio,',
    'mais simples. Então um teste bem-sucedido prova que a URL responde e que a',
    'assinatura confere, mas não exercita o parser do evento real.',
    '',
  );

  for (const type of manual) {
    lines.push(renderEntry(type));
  }

  return (
    lines
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trimEnd() + '\n'
  );
}
