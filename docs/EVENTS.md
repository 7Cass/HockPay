# Catalogo de eventos

<!-- Arquivo gerado. Nao edite a mao: mude `EVENT_CATALOG` em
`packages/core/src/domain/constants/event-catalog.ts` (ou os exemplos em
`event-catalog-examples.ts`) e rode `pnpm docs:events`. -->

Este e o contrato externo dos webhooks do Hockpay. Todo evento assinavel nasce
no outbox, e entregue pelo worker e chega no endpoint do lojista dentro do
mesmo envelope.

## Envelope

```json
{
  "id": "evt_1f6b0d92",
  "type": "payment.confirmed",
  "version": 1,
  "created_at": "2026-05-15T12:00:00.000Z",
  "data": {
    "...": "o objeto do agregado"
  }
}
```

| Campo | Significado |
| --- | --- |
| `id` | Id do evento no outbox. Estavel entre retries: use para deduplicar. |
| `type` | Tipo do evento, um dos listados abaixo. |
| `version` | Versao do contrato **deste tipo**, congelada quando o evento foi produzido. |
| `created_at` | Quando o evento nasceu, nao quando foi entregue. |
| `data` | O objeto do agregado. `storeId` sempre presente. |

### Sobre `version`

A versao e por tipo, nao global: `payment.confirmed` pode estar em v2 enquanto
`withdrawal.created` segue em v1. Ela e gravada junto com o evento, entao uma
reentrega feita meses depois — inclusive a partir da DLQ — chega com a versao
sob a qual o evento nasceu, e nao com a versao que o codigo tem hoje.

A versao sobe quando a forma de `data` muda de um jeito que quebra quem ja
consome: campo removido, renomeado, ou com o tipo trocado. Campo novo e
opcional nao sobe versao — trate `data` como aberto para extensao.

## Metodo e cartao

Todo evento `payment.*` traz `paymentMethod`: `PIX` ou `CREDIT_CARD`. No cartao,
`card` traz so a Bandeira, o final e a validade:

```json
{
  "brand": "VISA",
  "last4": "4242",
  "expMonth": 12,
  "expYear": 2030
}
```

O numero inteiro e o CVV nunca saem do Hockpay: nao sao gravados e nao entram em
evento nenhum. O cartao nasce decidido, sem `pixCharge` e sem `expiresAt`: aprovado
sai `payment.confirmed`, recusado sai `payment.failed` com o motivo da Recusa em
`failedReason` e o instante em `failedAt` (o exemplo de `payment.failed` abaixo e
uma Recusa). Nao existe evento so de cartao.

Pagamento que nasceu no checkout hospedado traz `checkoutSessionId`. No checkout,
um cartao recusado nao fecha a sessao: cada tentativa sai como `payment.failed`
com o mesmo `checkoutSessionId`, e a que fecha (cartao aprovado ou Pix gerado) e a
que a sessao aponta em `paymentId`.

## Cabecalhos

| Cabecalho | Conteudo |
| --- | --- |
| `X-Hockpay-Signature` | `sha256=` e o HMAC-SHA256 da entrega, em hexadecimal: veja [Conferir a assinatura](#conferir-a-assinatura). |
| `X-Hockpay-Timestamp` | Momento do envio em segundos unix (ex.: `1778846400`), o mesmo valor que entra na assinatura. Vale para entrega, reentrega manual e teste; rejeite valores longe do seu relogio (ex.: mais de 300 s) para barrar replay. |
| `X-Hockpay-Webhook-Id` | Id da tentativa de entrega. |
| `X-Request-ID` | Request que originou o evento, quando houver. |

## Conferir a assinatura

O HMAC-SHA256 e calculado sobre tres coisas juntas, sem separador: o secret do
webhook, o `X-Hockpay-Timestamp` e o corpo cru, como chegou. O mesmo secret e a
chave. Um corpo que passou por `JSON.parse` e voltou a ser texto pode ter mudado,
e a conta deixa de bater.

```js
import { createHmac, timingSafeEqual } from "node:crypto";

// body: o corpo cru, antes do JSON.parse
export function isFromHockpay(headers, body) {
  const secret = process.env.HOCKPAY_WEBHOOK_SECRET;
  const sentAt = headers["x-hockpay-timestamp"];
  const hash = createHmac("sha256", secret)
    .update(secret + sentAt + body)
    .digest("hex");

  const mine = Buffer.from(`sha256=${hash}`);
  const theirs = Buffer.from(headers["x-hockpay-signature"] ?? "");
  const fresh = Math.abs(Date.now() / 1000 - sentAt) < 300;
  return (
    fresh &&
    mine.length === theirs.length &&
    timingSafeEqual(mine, theirs)
  );
}
```

## Todos os eventos

| Tipo | Versao | Agregado | O que aconteceu |
| --- | --- | --- | --- |
| `payment.created` | v1 | `Payment` | Uma cobranca Pix foi criada e o QR code ja pode ser apresentado ao pagador. |
| `payment.confirmed` | v1 | `Payment` | O pagamento foi confirmado e o valor liquido entrou no saldo pendente da loja. |
| `payment.failed` | v1 | `Payment` | Uma tentativa de pagamento falhou: um Pix marcado como falho, ou um cartao recusado com o motivo em `failedReason`. |
| `payment.expired` | v1 | `Payment` | A cobranca expirou sem pagamento e nao aceita mais tentativas. |
| `payment.released` | v1 | `Payment` | O valor saiu do saldo pendente e virou saldo disponivel para saque. |
| `payment.refunded` | v1 | `Payment` | O pagamento foi estornado, total ou parcialmente. |
| `payment_link.created` | v1 | `PaymentLink` | Um Payment Link foi criado e ja pode ser compartilhado. |
| `payment_link.paid` | v1 | `PaymentLink` | Um Payment Link foi pago e esta fechado. |
| `payment_link.expired` | v1 | `PaymentLink` | Um Payment Link expirou sem ser pago. |
| `payment_link.cancelled` | v1 | `PaymentLink` | Um Payment Link foi cancelado pelo lojista antes de ser pago. |
| `withdrawal.created` | v1 | `Withdrawal` | Um saque foi solicitado e o valor ficou reservado no saldo da loja. |
| `withdrawal.processing` | v1 | `Withdrawal` | O saque entrou em processamento. |
| `withdrawal.completed` | v1 | `Withdrawal` | O saque foi concluido e o valor saiu do saldo da loja. |
| `withdrawal.failed` | v1 | `Withdrawal` | O saque falhou e o valor reservado voltou para o saldo disponivel. |
| `dispute.opened` | v1 | `Dispute` | O emissor contestou um pagamento de cartao: o valor nao estornado ficou bloqueado e a Tarifa de Disputa foi cobrada. |
| `dispute.evidence_submitted` | v1 | `Dispute` | A loja respondeu a Disputa com a Evidencia, e a decisao agora e de outro. |
| `dispute.won` | v1 | `Dispute` | A loja ganhou a Disputa: o valor bloqueado voltou ao disponivel. A tarifa nao volta. |
| `dispute.lost` | v1 | `Dispute` | A loja perdeu a Disputa: o valor bloqueado saiu de vez. Nem a tarifa nem a taxa do pagamento voltam. |

## Payment

### `payment.created`

**v1** · agregado `Payment`

Uma cobranca Pix foi criada e o QR code ja pode ser apresentado ao pagador.

_Quando:_ Na criacao do pagamento Pix, seja por API, checkout session ou Payment Link. O cartao nao emite: ele nasce decidido e sai direto `payment.confirmed` ou `payment.failed`.

```json
{
  "id": "evt_1f6b0d92",
  "type": "payment.created",
  "version": 1,
  "created_at": "2026-05-15T12:00:00.000Z",
  "data": {
    "id": "pay_9c3e51ab",
    "storeId": "sto_2f8a91c4",
    "customerId": "cus_6e40b2df",
    "pixChargeId": "pch_4b1d77e0",
    "amount": 12990,
    "fee": 155,
    "netAmount": 12835,
    "paymentMethod": "PIX",
    "currency": "BRL",
    "description": "Camiseta Hockpay P",
    "payerName": "Ana Ribeiro",
    "payerDocument": "529.982.247-25",
    "payerEmail": "ana@example.com",
    "status": "PENDING",
    "environment": "TEST",
    "totalRefunded": 0,
    "pixCharge": {
      "id": "pch_4b1d77e0",
      "storeId": "sto_2f8a91c4",
      "amount": 12990,
      "currency": "BRL",
      "status": "OPEN",
      "pixQrCode": "data:image/png;base64,<qr omitido no exemplo>",
      "pixCopyPaste": "00020126580014BR.GOV.BCB.PIX...",
      "pixTxId": "HPL9c3e51ab",
      "expiresAt": "2026-05-15T12:30:00.000Z",
      "createdAt": "2026-05-15T12:00:00.000Z",
      "updatedAt": "2026-05-15T12:00:00.000Z"
    },
    "expiresAt": "2026-05-15T12:30:00.000Z",
    "dispute": null,
    "createdAt": "2026-05-15T12:00:00.000Z",
    "updatedAt": "2026-05-15T12:00:00.000Z",
    "attemptNumber": 1,
    "attemptCount": 1,
    "isLatestAttempt": true
  }
}
```

### `payment.confirmed`

**v1** · agregado `Payment`

O pagamento foi confirmado e o valor liquido entrou no saldo pendente da loja.

_Quando:_ Na liquidacao da cobranca, junto da emissao do recibo e do lancamento no ledger. No cartao, na propria criacao, quando o Cartao de teste aprova.

```json
{
  "id": "evt_1f6b0d92",
  "type": "payment.confirmed",
  "version": 1,
  "created_at": "2026-05-15T12:00:00.000Z",
  "data": {
    "id": "pay_9c3e51ab",
    "storeId": "sto_2f8a91c4",
    "customerId": "cus_6e40b2df",
    "pixChargeId": "pch_4b1d77e0",
    "amount": 12990,
    "fee": 155,
    "netAmount": 12835,
    "paymentMethod": "PIX",
    "currency": "BRL",
    "description": "Camiseta Hockpay P",
    "payerName": "Ana Ribeiro",
    "payerDocument": "529.982.247-25",
    "payerEmail": "ana@example.com",
    "status": "CONFIRMED",
    "environment": "TEST",
    "totalRefunded": 0,
    "pixCharge": {
      "id": "pch_4b1d77e0",
      "storeId": "sto_2f8a91c4",
      "amount": 12990,
      "currency": "BRL",
      "status": "PAID",
      "pixQrCode": "data:image/png;base64,<qr omitido no exemplo>",
      "pixCopyPaste": "00020126580014BR.GOV.BCB.PIX...",
      "pixTxId": "HPL9c3e51ab",
      "expiresAt": "2026-05-15T12:30:00.000Z",
      "createdAt": "2026-05-15T12:00:00.000Z",
      "updatedAt": "2026-05-15T12:04:12.000Z"
    },
    "expiresAt": "2026-05-15T12:30:00.000Z",
    "dispute": null,
    "createdAt": "2026-05-15T12:00:00.000Z",
    "updatedAt": "2026-05-15T12:04:12.000Z",
    "attemptNumber": 1,
    "attemptCount": 1,
    "isLatestAttempt": true,
    "paidAt": "2026-05-15T12:04:12.000Z",
    "expectedReleaseAt": "2026-05-17T03:00:00.000Z"
  }
}
```

### `payment.failed`

**v1** · agregado `Payment`

Uma tentativa de pagamento falhou: um Pix marcado como falho, ou um cartao recusado com o motivo em `failedReason`.

_Quando:_ Quando a tentativa Pix e marcada como falha (simulacao ou recusa), ou na propria criacao do cartao, quando o Cartao de teste recusa. Cada Recusa traz `failedReason` com o motivo (`insufficient_funds`, `stolen_card`, `incorrect_cvc`, `expired_card`, `generic_decline`) e `failedAt`.

```json
{
  "id": "evt_1f6b0d92",
  "type": "payment.failed",
  "version": 1,
  "created_at": "2026-05-15T12:00:00.000Z",
  "data": {
    "id": "pay_5a7c02de",
    "storeId": "sto_2f8a91c4",
    "customerId": "cus_6e40b2df",
    "amount": 12990,
    "fee": 557,
    "netAmount": 12433,
    "paymentMethod": "CREDIT_CARD",
    "currency": "BRL",
    "description": "Camiseta Hockpay P",
    "payerName": "Ana Ribeiro",
    "payerDocument": "529.982.247-25",
    "payerEmail": "ana@example.com",
    "status": "FAILED",
    "environment": "TEST",
    "card": {
      "brand": "VISA",
      "last4": "9995",
      "expMonth": 12,
      "expYear": 2030
    },
    "totalRefunded": 0,
    "failedReason": "insufficient_funds",
    "failedAt": "2026-05-15T12:00:00.000Z",
    "dispute": null,
    "createdAt": "2026-05-15T12:00:00.000Z",
    "updatedAt": "2026-05-15T12:00:00.000Z"
  }
}
```

### `payment.expired`

**v1** · agregado `Payment`

A cobranca expirou sem pagamento e nao aceita mais tentativas.

_Quando:_ Pelo job de expiracao no worker, pelo endpoint TEST de simulacao, ou pela primeira operacao que encontra o pagamento PENDING ja vencido: a confirmacao, `GET /payments/:id` e `GET /customer-history/customers/:customerExternalId/payments/:paymentId`. Todos expiram pelo mesmo caminho, na mesma transacao que trava o pagamento, entao o evento sai uma vez so, com o mesmo payload, seja qual for o caminho.

```json
{
  "id": "evt_1f6b0d92",
  "type": "payment.expired",
  "version": 1,
  "created_at": "2026-05-15T12:00:00.000Z",
  "data": {
    "id": "pay_9c3e51ab",
    "storeId": "sto_2f8a91c4",
    "customerId": "cus_6e40b2df",
    "pixChargeId": "pch_4b1d77e0",
    "amount": 12990,
    "fee": 155,
    "netAmount": 12835,
    "paymentMethod": "PIX",
    "currency": "BRL",
    "description": "Camiseta Hockpay P",
    "payerName": "Ana Ribeiro",
    "payerDocument": "529.982.247-25",
    "payerEmail": "ana@example.com",
    "status": "EXPIRED",
    "environment": "TEST",
    "totalRefunded": 0,
    "pixCharge": {
      "id": "pch_4b1d77e0",
      "storeId": "sto_2f8a91c4",
      "amount": 12990,
      "currency": "BRL",
      "status": "EXPIRED",
      "pixQrCode": "data:image/png;base64,<qr omitido no exemplo>",
      "pixCopyPaste": "00020126580014BR.GOV.BCB.PIX...",
      "pixTxId": "HPL9c3e51ab",
      "expiresAt": "2026-05-15T12:30:00.000Z",
      "createdAt": "2026-05-15T12:00:00.000Z",
      "updatedAt": "2026-05-15T12:00:00.000Z"
    },
    "expiresAt": "2026-05-15T12:30:00.000Z",
    "dispute": null,
    "createdAt": "2026-05-15T12:00:00.000Z",
    "updatedAt": "2026-05-15T12:00:00.000Z",
    "attemptNumber": 1,
    "attemptCount": 1,
    "isLatestAttempt": true
  }
}
```

### `payment.released`

**v1** · agregado `Payment`

O valor saiu do saldo pendente e virou saldo disponivel para saque.

_Quando:_ Na liberacao do repasse, apos o periodo de retencao.

```json
{
  "id": "evt_1f6b0d92",
  "type": "payment.released",
  "version": 1,
  "created_at": "2026-05-15T12:00:00.000Z",
  "data": {
    "id": "pay_9c3e51ab",
    "storeId": "sto_2f8a91c4",
    "customerId": "cus_6e40b2df",
    "pixChargeId": "pch_4b1d77e0",
    "amount": 12990,
    "fee": 155,
    "netAmount": 12835,
    "paymentMethod": "PIX",
    "currency": "BRL",
    "description": "Camiseta Hockpay P",
    "payerName": "Ana Ribeiro",
    "payerDocument": "529.982.247-25",
    "payerEmail": "ana@example.com",
    "status": "RELEASED",
    "environment": "TEST",
    "totalRefunded": 0,
    "pixCharge": {
      "id": "pch_4b1d77e0",
      "storeId": "sto_2f8a91c4",
      "amount": 12990,
      "currency": "BRL",
      "status": "PAID",
      "pixQrCode": "data:image/png;base64,<qr omitido no exemplo>",
      "pixCopyPaste": "00020126580014BR.GOV.BCB.PIX...",
      "pixTxId": "HPL9c3e51ab",
      "expiresAt": "2026-05-15T12:30:00.000Z",
      "createdAt": "2026-05-15T12:00:00.000Z",
      "updatedAt": "2026-05-15T12:04:12.000Z"
    },
    "expiresAt": "2026-05-15T12:30:00.000Z",
    "dispute": null,
    "createdAt": "2026-05-15T12:00:00.000Z",
    "updatedAt": "2026-05-15T12:04:12.000Z",
    "attemptNumber": 1,
    "attemptCount": 1,
    "isLatestAttempt": true,
    "paidAt": "2026-05-15T12:04:12.000Z",
    "expectedReleaseAt": "2026-05-17T03:00:00.000Z",
    "releasedAt": "2026-05-17T03:00:07.000Z"
  }
}
```

### `payment.refunded`

**v1** · agregado `Payment`

O pagamento foi estornado, total ou parcialmente.

_Quando:_ Na conclusao do estorno, com o lancamento de debito ja no ledger.

```json
{
  "id": "evt_1f6b0d92",
  "type": "payment.refunded",
  "version": 1,
  "created_at": "2026-05-15T12:00:00.000Z",
  "data": {
    "id": "pay_9c3e51ab",
    "storeId": "sto_2f8a91c4",
    "customerId": "cus_6e40b2df",
    "pixChargeId": "pch_4b1d77e0",
    "amount": 12990,
    "fee": 155,
    "netAmount": 12835,
    "paymentMethod": "PIX",
    "currency": "BRL",
    "description": "Camiseta Hockpay P",
    "payerName": "Ana Ribeiro",
    "payerDocument": "529.982.247-25",
    "payerEmail": "ana@example.com",
    "status": "REFUNDED",
    "environment": "TEST",
    "totalRefunded": 12990,
    "pixCharge": {
      "id": "pch_4b1d77e0",
      "storeId": "sto_2f8a91c4",
      "amount": 12990,
      "currency": "BRL",
      "status": "PAID",
      "pixQrCode": "data:image/png;base64,<qr omitido no exemplo>",
      "pixCopyPaste": "00020126580014BR.GOV.BCB.PIX...",
      "pixTxId": "HPL9c3e51ab",
      "expiresAt": "2026-05-15T12:30:00.000Z",
      "createdAt": "2026-05-15T12:00:00.000Z",
      "updatedAt": "2026-05-15T12:04:12.000Z"
    },
    "expiresAt": "2026-05-15T12:30:00.000Z",
    "dispute": null,
    "createdAt": "2026-05-15T12:00:00.000Z",
    "updatedAt": "2026-05-15T12:04:12.000Z",
    "attemptNumber": 1,
    "attemptCount": 1,
    "isLatestAttempt": true,
    "paidAt": "2026-05-15T12:04:12.000Z",
    "expectedReleaseAt": "2026-05-17T03:00:00.000Z"
  }
}
```

## PaymentLink

### `payment_link.created`

**v1** · agregado `PaymentLink`

Um Payment Link foi criado e ja pode ser compartilhado.

_Quando:_ Na criacao do link, por API ou pelo dashboard — util para quem cria links fora do proprio backend.

```json
{
  "id": "evt_1f6b0d92",
  "type": "payment_link.created",
  "version": 1,
  "created_at": "2026-05-15T12:00:00.000Z",
  "data": {
    "id": "lnk_7d20f6c1",
    "status": "ACTIVE",
    "amount": 12990,
    "currency": "BRL",
    "environment": "TEST",
    "title": "Camiseta Hockpay",
    "description": "Tamanho P, entrega em 5 dias uteis",
    "internal_reference": "pedido-4471",
    "checkout_url": "https://checkout.hockpay.dev/pay/9f2c1ba0e7d4",
    "pix_charge_id": "pch_4b1d77e0",
    "items": [
      {
        "id": "pli_0b73d914",
        "productId": "prd_51ce8a20",
        "productExternalId": "camiseta-p",
        "name": "Camiseta Hockpay",
        "description": "Tamanho P",
        "quantity": 1,
        "unitPrice": 12990,
        "totalPrice": 12990,
        "imageUrl": "https://cdn.example.com/camiseta-p.png",
        "createdAt": "2026-05-15T12:00:00.000Z",
        "updatedAt": "2026-05-15T12:00:00.000Z"
      }
    ],
    "payment_id": null,
    "failed_payment_count": 0,
    "expires_at": "2026-05-15T12:30:00.000Z",
    "opened_at": null,
    "cancelled_at": null,
    "created_at": "2026-05-15T12:00:00.000Z",
    "updated_at": "2026-05-15T12:00:00.000Z",
    "storeId": "sto_2f8a91c4"
  }
}
```

### `payment_link.paid`

**v1** · agregado `PaymentLink`

Um Payment Link foi pago e esta fechado.

_Quando:_ Na liquidacao da tentativa que confirmou o link, logo apos o `payment.confirmed` correspondente.

```json
{
  "id": "evt_1f6b0d92",
  "type": "payment_link.paid",
  "version": 1,
  "created_at": "2026-05-15T12:00:00.000Z",
  "data": {
    "id": "lnk_7d20f6c1",
    "status": "PAID",
    "amount": 12990,
    "currency": "BRL",
    "environment": "TEST",
    "title": "Camiseta Hockpay",
    "description": "Tamanho P, entrega em 5 dias uteis",
    "internal_reference": "pedido-4471",
    "checkout_url": "https://checkout.hockpay.dev/pay/9f2c1ba0e7d4",
    "pix_charge_id": "pch_4b1d77e0",
    "items": [
      {
        "id": "pli_0b73d914",
        "productId": "prd_51ce8a20",
        "productExternalId": "camiseta-p",
        "name": "Camiseta Hockpay",
        "description": "Tamanho P",
        "quantity": 1,
        "unitPrice": 12990,
        "totalPrice": 12990,
        "imageUrl": "https://cdn.example.com/camiseta-p.png",
        "createdAt": "2026-05-15T12:00:00.000Z",
        "updatedAt": "2026-05-15T12:00:00.000Z"
      }
    ],
    "payment_id": "pay_9c3e51ab",
    "failed_payment_count": 0,
    "expires_at": "2026-05-15T12:30:00.000Z",
    "opened_at": "2026-05-15T12:02:00.000Z",
    "cancelled_at": null,
    "created_at": "2026-05-15T12:00:00.000Z",
    "updated_at": "2026-05-15T12:00:00.000Z",
    "storeId": "sto_2f8a91c4"
  }
}
```

### `payment_link.expired`

**v1** · agregado `PaymentLink`

Um Payment Link expirou sem ser pago.

_Quando:_ Quando a cobranca por tras do link expira: pelo job de expiracao, por simulacao TEST (expirar ou confirmar uma tentativa vencida), pela leitura de uma tentativa vencida (as mesmas de `payment.expired`) ou quando o pagar/falhar publico do link encontra a cobranca vencida -- neste ultimo caso mesmo sem nenhuma tentativa. Atencao: o job varre `Payment`, nao `PaymentLink` -- um link que venceu sem nenhuma tentativa e sem ninguem chamar pagar/falhar depois aparece como EXPIRED na leitura, mas nao produz este evento. Enquanto o status do link for derivado e nao houver varredura por link, conte com a leitura para esse caso.

```json
{
  "id": "evt_1f6b0d92",
  "type": "payment_link.expired",
  "version": 1,
  "created_at": "2026-05-15T12:00:00.000Z",
  "data": {
    "id": "lnk_7d20f6c1",
    "status": "EXPIRED",
    "amount": 12990,
    "currency": "BRL",
    "environment": "TEST",
    "title": "Camiseta Hockpay",
    "description": "Tamanho P, entrega em 5 dias uteis",
    "internal_reference": "pedido-4471",
    "checkout_url": "https://checkout.hockpay.dev/pay/9f2c1ba0e7d4",
    "pix_charge_id": "pch_4b1d77e0",
    "items": [
      {
        "id": "pli_0b73d914",
        "productId": "prd_51ce8a20",
        "productExternalId": "camiseta-p",
        "name": "Camiseta Hockpay",
        "description": "Tamanho P",
        "quantity": 1,
        "unitPrice": 12990,
        "totalPrice": 12990,
        "imageUrl": "https://cdn.example.com/camiseta-p.png",
        "createdAt": "2026-05-15T12:00:00.000Z",
        "updatedAt": "2026-05-15T12:00:00.000Z"
      }
    ],
    "payment_id": null,
    "failed_payment_count": 0,
    "expires_at": "2026-05-15T12:30:00.000Z",
    "opened_at": null,
    "cancelled_at": null,
    "created_at": "2026-05-15T12:00:00.000Z",
    "updated_at": "2026-05-15T12:00:00.000Z",
    "storeId": "sto_2f8a91c4"
  }
}
```

### `payment_link.cancelled`

**v1** · agregado `PaymentLink`

Um Payment Link foi cancelado pelo lojista antes de ser pago.

_Quando:_ No cancelamento do link, que tambem cancela a cobranca aberta. Sai uma vez por link: cancelar de novo, ou cancelar um link cuja cobranca ja expirou, e no-op e nao emite.

```json
{
  "id": "evt_1f6b0d92",
  "type": "payment_link.cancelled",
  "version": 1,
  "created_at": "2026-05-15T12:00:00.000Z",
  "data": {
    "id": "lnk_7d20f6c1",
    "status": "CANCELLED",
    "amount": 12990,
    "currency": "BRL",
    "environment": "TEST",
    "title": "Camiseta Hockpay",
    "description": "Tamanho P, entrega em 5 dias uteis",
    "internal_reference": "pedido-4471",
    "checkout_url": "https://checkout.hockpay.dev/pay/9f2c1ba0e7d4",
    "pix_charge_id": "pch_4b1d77e0",
    "items": [
      {
        "id": "pli_0b73d914",
        "productId": "prd_51ce8a20",
        "productExternalId": "camiseta-p",
        "name": "Camiseta Hockpay",
        "description": "Tamanho P",
        "quantity": 1,
        "unitPrice": 12990,
        "totalPrice": 12990,
        "imageUrl": "https://cdn.example.com/camiseta-p.png",
        "createdAt": "2026-05-15T12:00:00.000Z",
        "updatedAt": "2026-05-15T12:00:00.000Z"
      }
    ],
    "payment_id": null,
    "failed_payment_count": 0,
    "expires_at": "2026-05-15T12:30:00.000Z",
    "opened_at": null,
    "cancelled_at": "2026-05-15T12:10:00.000Z",
    "created_at": "2026-05-15T12:00:00.000Z",
    "updated_at": "2026-05-15T12:00:00.000Z",
    "storeId": "sto_2f8a91c4"
  }
}
```

## Withdrawal

### `withdrawal.created`

**v1** · agregado `Withdrawal`

Um saque foi solicitado e o valor ficou reservado no saldo da loja.

_Quando:_ Na criacao do saque, com a reserva de saldo ja aplicada.

```json
{
  "id": "evt_1f6b0d92",
  "type": "withdrawal.created",
  "version": 1,
  "created_at": "2026-05-15T12:00:00.000Z",
  "data": {
    "id": "wdl_1a5c8e93",
    "accountId": "acc_3d91f7b2",
    "bankAccountId": "bnk_88a2c105",
    "amount": 50000,
    "fee": 199,
    "netAmount": 49801,
    "environment": "TEST",
    "status": "PENDING",
    "processingAttempts": 0,
    "createdAt": "2026-05-15T12:00:00.000Z",
    "updatedAt": "2026-05-15T12:00:00.000Z",
    "storeId": "sto_2f8a91c4"
  }
}
```

### `withdrawal.processing`

**v1** · agregado `Withdrawal`

O saque entrou em processamento.

_Quando:_ Quando o worker assume o saque para processar.

```json
{
  "id": "evt_1f6b0d92",
  "type": "withdrawal.processing",
  "version": 1,
  "created_at": "2026-05-15T12:00:00.000Z",
  "data": {
    "id": "wdl_1a5c8e93",
    "accountId": "acc_3d91f7b2",
    "bankAccountId": "bnk_88a2c105",
    "amount": 50000,
    "fee": 199,
    "netAmount": 49801,
    "environment": "TEST",
    "status": "PROCESSING",
    "processingAttempts": 1,
    "createdAt": "2026-05-15T12:00:00.000Z",
    "updatedAt": "2026-05-15T12:00:00.000Z",
    "storeId": "sto_2f8a91c4"
  }
}
```

### `withdrawal.completed`

**v1** · agregado `Withdrawal`

O saque foi concluido e o valor saiu do saldo da loja.

_Quando:_ Na conclusao do saque simulado, com o debito lancado no ledger.

```json
{
  "id": "evt_1f6b0d92",
  "type": "withdrawal.completed",
  "version": 1,
  "created_at": "2026-05-15T12:00:00.000Z",
  "data": {
    "id": "wdl_1a5c8e93",
    "accountId": "acc_3d91f7b2",
    "bankAccountId": "bnk_88a2c105",
    "amount": 50000,
    "fee": 199,
    "netAmount": 49801,
    "environment": "TEST",
    "status": "COMPLETED",
    "processingAttempts": 1,
    "createdAt": "2026-05-15T12:00:00.000Z",
    "updatedAt": "2026-05-15T12:00:00.000Z",
    "paidAt": "2026-05-15T12:20:00.000Z",
    "pixE2eId": "E1234567820260515122000abcdef123",
    "storeId": "sto_2f8a91c4"
  }
}
```

### `withdrawal.failed`

**v1** · agregado `Withdrawal`

O saque falhou e o valor reservado voltou para o saldo disponivel.

_Quando:_ Na falha do processamento, apos a devolucao da reserva.

```json
{
  "id": "evt_1f6b0d92",
  "type": "withdrawal.failed",
  "version": 1,
  "created_at": "2026-05-15T12:00:00.000Z",
  "data": {
    "id": "wdl_1a5c8e93",
    "accountId": "acc_3d91f7b2",
    "bankAccountId": "bnk_88a2c105",
    "amount": 50000,
    "fee": 199,
    "netAmount": 49801,
    "environment": "TEST",
    "status": "FAILED",
    "processingAttempts": 3,
    "createdAt": "2026-05-15T12:00:00.000Z",
    "updatedAt": "2026-05-15T12:00:00.000Z",
    "failedReason": "Simulated withdrawal processor failure",
    "storeId": "sto_2f8a91c4"
  }
}
```

## Dispute

### `dispute.opened`

**v1** · agregado `Dispute`

O emissor contestou um pagamento de cartao: o valor nao estornado ficou bloqueado e a Tarifa de Disputa foi cobrada.

_Quando:_ Na abertura da Disputa, com o valor ja movido do disponivel para o bloqueado e a tarifa ja debitada do disponivel, que pode ficar negativo. Duas origens: em TEST, `POST /payments/:id/simulate/dispute`; em TEST e LIVE, o DisputeJob do worker, cerca de 2 minutos depois de um pagamento aprovado com o Cartao de teste `4000000000000259`, com motivo `fraudulent`. O `respondBy` diz ate quando a loja responde.

```json
{
  "id": "evt_1f6b0d92",
  "type": "dispute.opened",
  "version": 1,
  "created_at": "2026-05-15T12:00:00.000Z",
  "data": {
    "id": "dsp_8e21c0f4",
    "storeId": "sto_2f8a91c4",
    "environment": "TEST",
    "paymentId": "pay_3f6d90b2",
    "status": "OPEN",
    "reason": "fraudulent",
    "amount": 10000,
    "fee": 1500,
    "currency": "BRL",
    "respondBy": "2026-05-27T09:00:00.000Z",
    "evidence": null,
    "decision": null,
    "openedAt": "2026-05-20T09:00:00.000Z",
    "closedAt": null,
    "updatedAt": "2026-05-20T09:00:00.000Z",
    "payment": {
      "id": "pay_3f6d90b2",
      "status": "CONFIRMED",
      "amount": 12990,
      "totalRefunded": 2990,
      "currency": "BRL",
      "paymentMethod": "CREDIT_CARD",
      "card": {
        "brand": "VISA",
        "last4": "4242",
        "expMonth": 12,
        "expYear": 2030
      },
      "externalId": "pedido-4471",
      "description": "Camiseta Hockpay P",
      "paidAt": "2026-05-15T12:04:12.000Z"
    }
  }
}
```

### `dispute.evidence_submitted`

**v1** · agregado `Dispute`

A loja respondeu a Disputa com a Evidencia, e a decisao agora e de outro.

_Quando:_ Quando a Evidencia e enviada por `POST /disputes/:id/evidence` ou pelo dashboard, com a Disputa ja em `UNDER_REVIEW`. Sai uma vez por Disputa: a loja responde uma vez so.

```json
{
  "id": "evt_1f6b0d92",
  "type": "dispute.evidence_submitted",
  "version": 1,
  "created_at": "2026-05-15T12:00:00.000Z",
  "data": {
    "id": "dsp_8e21c0f4",
    "storeId": "sto_2f8a91c4",
    "environment": "TEST",
    "paymentId": "pay_3f6d90b2",
    "status": "UNDER_REVIEW",
    "reason": "fraudulent",
    "amount": 10000,
    "fee": 1500,
    "currency": "BRL",
    "respondBy": "2026-05-27T09:00:00.000Z",
    "evidence": {
      "text": "Pedido entregue no endereco do comprador, com assinatura.",
      "trackingCode": "BR123456789",
      "deliveredAt": "2026-05-17T16:00:00.000Z",
      "orderUrl": "https://loja.example.com/pedidos/4471",
      "submittedAt": "2026-05-21T14:30:00.000Z"
    },
    "decision": null,
    "openedAt": "2026-05-20T09:00:00.000Z",
    "closedAt": null,
    "updatedAt": "2026-05-21T14:30:00.000Z",
    "payment": {
      "id": "pay_3f6d90b2",
      "status": "CONFIRMED",
      "amount": 12990,
      "totalRefunded": 2990,
      "currency": "BRL",
      "paymentMethod": "CREDIT_CARD",
      "card": {
        "brand": "VISA",
        "last4": "4242",
        "expMonth": 12,
        "expYear": 2030
      },
      "externalId": "pedido-4471",
      "description": "Camiseta Hockpay P",
      "paidAt": "2026-05-15T12:04:12.000Z"
    }
  }
}
```

### `dispute.won`

**v1** · agregado `Dispute`

A loja ganhou a Disputa: o valor bloqueado voltou ao disponivel. A tarifa nao volta.

_Quando:_ No desfecho da Disputa como ganha, com o lancamento `DISPUTE_WON` ja no ledger: pela mesa, que decide uma Disputa `UNDER_REVIEW` com motivo (`decision.by` `OPERATOR`), ou, em TEST, por `POST /disputes/:id/simulate/win` (`SIMULATION`). Depois dele o pagamento volta a aceitar estorno.

```json
{
  "id": "evt_1f6b0d92",
  "type": "dispute.won",
  "version": 1,
  "created_at": "2026-05-15T12:00:00.000Z",
  "data": {
    "id": "dsp_8e21c0f4",
    "storeId": "sto_2f8a91c4",
    "environment": "TEST",
    "paymentId": "pay_3f6d90b2",
    "status": "WON",
    "reason": "fraudulent",
    "amount": 10000,
    "fee": 1500,
    "currency": "BRL",
    "respondBy": "2026-05-27T09:00:00.000Z",
    "evidence": {
      "text": "Pedido entregue no endereco do comprador, com assinatura.",
      "trackingCode": "BR123456789",
      "deliveredAt": "2026-05-17T16:00:00.000Z",
      "orderUrl": "https://loja.example.com/pedidos/4471",
      "submittedAt": "2026-05-21T14:30:00.000Z"
    },
    "decision": {
      "by": "SIMULATION",
      "operatorId": null,
      "reason": null,
      "decidedAt": "2026-05-22T10:00:00.000Z"
    },
    "openedAt": "2026-05-20T09:00:00.000Z",
    "closedAt": "2026-05-22T10:00:00.000Z",
    "updatedAt": "2026-05-22T10:00:00.000Z",
    "payment": {
      "id": "pay_3f6d90b2",
      "status": "CONFIRMED",
      "amount": 12990,
      "totalRefunded": 2990,
      "currency": "BRL",
      "paymentMethod": "CREDIT_CARD",
      "card": {
        "brand": "VISA",
        "last4": "4242",
        "expMonth": 12,
        "expYear": 2030
      },
      "externalId": "pedido-4471",
      "description": "Camiseta Hockpay P",
      "paidAt": "2026-05-15T12:04:12.000Z"
    }
  }
}
```

### `dispute.lost`

**v1** · agregado `Dispute`

A loja perdeu a Disputa: o valor bloqueado saiu de vez. Nem a tarifa nem a taxa do pagamento voltam.

_Quando:_ No desfecho da Disputa como perdida, com o lancamento `DISPUTE_LOST` ja no ledger. Tres origens: o prazo, quando o DisputeJob encontra uma Disputa `OPEN` com o `respondBy` vencido (em TEST e LIVE, `decision.by` `SYSTEM`, com o motivo "Prazo de resposta vencido sem Evidencia"); a mesa, que decide uma `UNDER_REVIEW` com motivo (`OPERATOR`); e, em TEST, `POST /disputes/:id/simulate/lose` (`SIMULATION`). Depois dele o pagamento nao aceita estorno.

```json
{
  "id": "evt_1f6b0d92",
  "type": "dispute.lost",
  "version": 1,
  "created_at": "2026-05-15T12:00:00.000Z",
  "data": {
    "id": "dsp_8e21c0f4",
    "storeId": "sto_2f8a91c4",
    "environment": "TEST",
    "paymentId": "pay_3f6d90b2",
    "status": "LOST",
    "reason": "fraudulent",
    "amount": 10000,
    "fee": 1500,
    "currency": "BRL",
    "respondBy": "2026-05-27T09:00:00.000Z",
    "evidence": {
      "text": "Pedido entregue no endereco do comprador, com assinatura.",
      "trackingCode": "BR123456789",
      "deliveredAt": "2026-05-17T16:00:00.000Z",
      "orderUrl": "https://loja.example.com/pedidos/4471",
      "submittedAt": "2026-05-21T14:30:00.000Z"
    },
    "decision": {
      "by": "SIMULATION",
      "operatorId": null,
      "reason": null,
      "decidedAt": "2026-05-22T10:00:00.000Z"
    },
    "openedAt": "2026-05-20T09:00:00.000Z",
    "closedAt": "2026-05-22T10:00:00.000Z",
    "updatedAt": "2026-05-22T10:00:00.000Z",
    "payment": {
      "id": "pay_3f6d90b2",
      "status": "CONFIRMED",
      "amount": 12990,
      "totalRefunded": 2990,
      "currency": "BRL",
      "paymentMethod": "CREDIT_CARD",
      "card": {
        "brand": "VISA",
        "last4": "4242",
        "expMonth": 12,
        "expYear": 2030
      },
      "externalId": "pedido-4471",
      "description": "Camiseta Hockpay P",
      "paidAt": "2026-05-15T12:04:12.000Z"
    }
  }
}
```

## Disparos de teste

Nao sao assinaveis e nao passam pelo outbox: so acontecem quando o lojista pede
um teste. Hoje eles **nao** usam o envelope acima — vao com um corpo proprio,
mais simples. Entao um teste bem-sucedido prova que a URL responde e que a
assinatura confere, mas nao exercita o parser do evento real.

### `webhook.test`

**v1** · agregado `WebhookConfig`

Disparo de teste para o lojista validar assinatura e endpoint.

_Quando:_ Somente quando o lojista pede um teste no dashboard ou pela API. Nao passa pelo outbox e nao carrega o envelope.

```json
{
  "test": true,
  "timestamp": 1778846400,
  "message": "This is a test webhook from Hockpay",
  "configId": "whc_2c9e4470"
}
```

### `alert.test`

**v1** · agregado `AlertConfig`

Disparo de teste para o lojista validar um canal de alerta.

_Quando:_ Somente quando o lojista pede um teste de alerta. Vai pelo canal do alerta (Discord), nao por webhook.

```json
{
  "test": true,
  "message": "Teste de alerta Hockpay",
  "alertConfigId": "alc_5f13ba82",
  "createdAt": "2026-05-15T12:00:00.000Z"
}
```
