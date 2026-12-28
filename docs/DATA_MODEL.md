# Hockpay - Modelo de Dados

Este documento resume o schema Prisma e sua cobertura real no runtime. A fonte tecnica do schema continua sendo `packages/database/prisma/schema.prisma`.

## Inventario

| Grupo      | Entidades                                                                                       | Cobertura runtime                                                                                                      |
| ---------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Identidade | `Merchant`, `RefreshToken`, `ApiKey`, `IdempotencyKey`                                          | Implementada.                                                                                                          |
| Negocio    | `Store`, `StoreCommercialTerms`, `Customer`, `CheckoutSession`, `CheckoutSessionItem`, `PaymentLink`, `PaymentLinkItem` | Implementada.                                                                                                          |
| Pagamento  | `Payment`, `PixCharge`, `PaymentItem`, `Product`                                                | Implementada para Pix e cartao de credito simulados, catalogo opcional e snapshots de itens.                           |
| Financeiro | `Account`, `Transaction`, `Refund`, `Receipt`, `ReceiptCounter`, `BankAccount`, `Withdrawal`    | Implementada para saldos, ledger, receipts, refunds, bank accounts e withdrawals simulados.                            |
| Disputa    | `Dispute`                                                                                       | Pela API, pela simulacao em TEST e pelo `DisputeJob`, que abre as agendadas e perde as vencidas (docs/adr/0015).       |
| Integracao | `WebhookConfig`, `WebhookLog`, `WebhookInboxEvent`, `OutboxEvent`                               | Implementada. `OutboxEvent.version` congela a versao do contrato na producao do evento; ver [EVENTS.md](EVENTS.md).    |
| Alertas    | `AlertConfig`, `AlertDeliveryLog`                                                               | Implementada para alerta operacional.                                                                                  |
| Operador   | `Operator`, `OperatorRefreshToken`, `OperatorAuditLog`                                          | Implementada: principal separado do merchant, com sessao propria e trilha append-only (docs/adr/0001, 0002).           |
| Risco      | `Suspicion`                                                                                     | Suspeitas de Volume, Valor atipico, Transacoes rapidas, Taxa de Recusa e Indice de Disputa do motor de risco (docs/adr/0011, 0012, 0014, 0017). |

## Entidades Principais

### Store e Account

- `Store` e o escopo principal de merchant.
- `Store.liveStatus` (`NOT_REQUESTED`, `PENDING`, `APPROVED`, `REJECTED`, `SUSPENDED`) e a habilitacao para LIVE, com `liveStatusReason` e `liveStatusChangedAt` guardando a ultima decisao. TEST funciona em todos os estados; so `APPROVED` abre LIVE. O historico das decisoes e `OperatorAuditLog`, nao esses campos.
- `Store.city` e opcional e alimenta o EMV Pix (`resolvePixMerchantCity`); sem cidade o fallback documentado e `SAO PAULO`.
- `StoreCommercialTerms` (`store_commercial_terms`) e a condicao comercial da store, uma linha por metodo (docs/adr/0016): `fee_percent` (`Decimal(5,2)`), `fee_fixed` (centavos) e `release_days`, com chave `store_id + payment_method`. Toda store tem as linhas `PIX` e `CREDIT_CARD`; um metodo novo e mais uma linha. Store nova nasce com `PIX` `1.19`, `0`, `2` e `CREDIT_CARD` `3.99`, `39`, `30` (taxa percentual, centavos, dias), da tabela publica da Stripe no Brasil, [precos](https://stripe.com/br/payments/pricing) e [prazos](https://support.stripe.com/questions/brazil-specific-payout-schedule-and-payment-availability), em dezembro de 2026; o padrao mora no core, sem default no banco. Some com a store (`ON DELETE CASCADE`). A migration copiou a condicao que cada store tinha para as duas linhas e removeu `stores.fee_percent`, `fee_fixed` e `settlement_days`.
- Toda store recebe duas `Account`, uma por ambiente: `Account` e unica por `storeId + environment`.
- `Account` guarda saldos `available`, `pending` e `blocked` do ambiente dela; saldo TEST e saldo LIVE nunca se misturam.
- `available` pode ficar negativo, e so pela abertura de uma Disputa (retencao e Tarifa de Disputa); `pending` e `blocked` nunca (docs/adr/0015).
- `Transaction` nao tem coluna de ambiente: ela pendura na conta, e a conta ja diz o ambiente.
- `Transaction` registra o ledger financeiro com `referenceType` e `referenceId`.

### Payment e PixCharge

- `Payment` pertence a uma `Store` e opcionalmente a um `Customer`.
- `Payment.externalId` e unico por `storeId + environment` quando informado (TEST e LIVE da mesma store podem repetir o id de pedido).
- `PixCharge` representa a cobranca Pix simulada e pode agrupar tentativas.
- Estados de `Payment`: `PENDING`, `CONFIRMED`, `RELEASED`, `EXPIRED`, `FAILED`, `REFUNDED`.
- `PaymentMethod` inclui `PIX`, `CREDIT_CARD`, `BOLETO` e `DEBIT_CARD`. Escrita de novas cobrancas e `PIX` ou `CREDIT_CARD`; boleto e debito so existem para ler linhas antigas.
- Cartao (docs/adr/0013): `card_brand` (enum `CardBrand`: `VISA`, `MASTERCARD`), `card_last4`, `card_exp_month` e `card_exp_year`, todas nulas e so preenchidas em `CREDIT_CARD`. O numero inteiro e o CVV nao tem coluna. O cartao nasce `CONFIRMED` ou `FAILED`, sem `PixCharge` (`pix_charge_id` nulo).
- `expires_at` aceita nulo: o cartao nasce decidido e nao expira. Os jobs de expiracao filtram `expires_at < now()` em `PENDING`, que ja deixa o nulo de fora.
- `failed_at` e gravado em toda transicao para `FAILED` desde o cartao, Pix incluido. Os `FAILED` antigos ficam nulos (sem backfill). No cartao recusado, `failed_reason` e o motivo da Recusa (`insufficient_funds`, `stolen_card`, `incorrect_cvc`, `expired_card`, `generic_decline`).
- `checkout_session_id` (FK opcional para `checkout_sessions`, `ON DELETE SET NULL`, com indice) liga o pagamento a checkout session que o originou. Toda tentativa do checkout hospedado tem a ligacao, inclusive o cartao recusado, que nao fecha a sessao. Pagamento pela API e pelo Payment Link fica nulo, e os anteriores a coluna tambem (sem backfill). Sai em `checkoutSessionId` na API e nos webhooks.
- `release_days` (nulo) e o Prazo de liberacao da linha do metodo dele na condicao da loja quando o pagamento nasceu, em dias, gravado junto com `fee` (docs/adr/0016). E interno: nao sai na API nem nos eventos. `expected_release_at` (nulo) e a data prevista da Liberacao, gravada na confirmacao por `expectedReleaseDate` (core): a virada do dia no calendario de Brasilia, `release_days` dias corridos depois, ou a propria confirmacao com 0 dias. Sai em `expectedReleaseAt` na API e nos webhooks, e nao muda depois. A migration preencheu o prazo dos `PENDING` e `CONFIRMED` com o que a loja tinha, e a data dos `CONFIRMED`; os demais, inclusive os ja liberados, ficam nulos.
- `dispute_scheduled_at` (nulo) e o marcador de quando abrir uma Disputa agendada. So o Cartao de teste `4000000000000259` o preenche, com a aprovacao + 2 minutos; o `DisputeJob` abre a Disputa quando vence e o apaga (num pagamento totalmente estornado ou ja disputado, so apaga). Indice proprio, para a busca do job a cada minuto.
- O pagamento le o resumo da Disputa (`id`, `status`, `reason`, `amount`) pela relacao `dispute` e o devolve em `dispute` na API e nos webhooks, ou `null`. O status do pagamento nao muda com ela.
- Indice parcial `payments_one_paid_per_pix_charge_idx` garante no maximo um payment `CONFIRMED`/`RELEASED` por `pixChargeId`. Tentativas `FAILED`/`PENDING`/`EXPIRED` na mesma charge continuam permitidas. A migration SQL e a fonte; o schema Prisma documenta o nome porque nao expressa `WHERE`.
- Indice `payments(store_id, environment, paid_at)` serve a varredura de risco, que le o LIVE pago de uma loja por `paidAt`: a soma e os ids do Volume, a soma e a quantidade do historico, o maior pago e os ids a partir do limiar do Valor atipico. O Indice de Disputa conta nele as vendas: os cartoes de credito LIVE aprovados em 30 dias.
- Indice `payments(store_id, status, expected_release_at, id)` serve o `SettlementJob`, que anda pelos `CONFIRMED` com a data prevista vencida de cada loja nessa ordem.
- Indice `payments(store_id, environment, status, expected_release_at)` serve a proxima Liberacao do saldo (`nextRelease`): a data mais proxima entre os `CONFIRMED` de um ambiente, e os que caem naquele dia.
- Indice `payments(store_id, environment, created_at)` serve as Transacoes rapidas, que contam os pagamentos LIVE criados de uma loja por `createdAt`, em qualquer status: a quantidade e os ids da janela de 10 min e a quantidade do historico de 30 dias. A Taxa de Recusa usa o mesmo indice, so com os cartoes de credito (`payment_method = CREDIT_CARD`): quantas tentativas e quais Recusas (`FAILED`) na janela de 1 hora, e quantas tentativas e Recusas no historico de 30 dias.

### Suspicion

- `Suspicion` (tabela `suspicions`) e o que o motor de risco levanta sobre uma `Store`: `type` (`VOLUME`, `ATYPICAL_AMOUNT`, `RAPID_PAYMENTS`, `DECLINE_RATE`, `DISPUTE_RATE`), `status` (`OPEN`, `CONFIRMED`, `DISMISSED`) e a evidencia congelada na criacao -- `measure`, `storeAverage`, `floor`, `threshold` (inteiros em `BIGINT`, lidos como `number`), `reference` (`STORE_AVERAGE` ou `FLOOR`), `windowStart`/`windowEnd`, `paymentIds` (sem FK: e a foto do que o motor viu) e `sampleSize` (`sample_size`, inteiro nulo: o `DECLINE_RATE` preenche com as tentativas da janela, docs/adr/0014, e o `DISPUTE_RATE` com os cartoes aprovados em 30 dias, docs/adr/0017).
- As colunas sao as mesmas para todo tipo, sem coluna por tipo e sem JSON (docs/adr/0012). O `type` diz a unidade, a mesma para os quatro numeros da linha: centavos no `VOLUME` (medida e a soma paga na janela, `storeAverage` e a media por hora) e no `ATYPICAL_AMOUNT` (medida e o maior pagamento pago na janela, `storeAverage` e o ticket medio, por pagamento); **centesimos de pagamento** no `RAPID_PAYMENTS` (medida e 100 x os pagamentos criados na janela de 10 min, `storeAverage` e a media por 10 min: `2000` sao 20 pagamentos, `69` sao 0,69); **pontos-base** no `DECLINE_RATE` (medida e `floor(10000 x Recusas / tentativas)` de cartao LIVE na janela de 1 hora, `storeAverage` e a taxa de Recusa dos 30 dias anteriores, 0 com menos de 10 tentativas: `7000` sao 70%, e o `threshold` pode passar de `10000`) e no `DISPUTE_RATE` (medida e `floor(10000 x Disputas / cartoes aprovados)`, no maximo `10000`, e `10000` sem venda nenhuma; `storeAverage` e o indice dos 30 dias antes da janela, que nao entra no `threshold`, sempre `150`). Os `paymentIds` do `DECLINE_RATE` sao as Recusas da janela, e os do `DISPUTE_RATE` os pagamentos das Disputas abertas nela. A API devolve os numeros crus com o `type`, e quem formata e a mesa.
- A resolucao (`reason`, `resolvedById` -> `Operator` com `RESTRICT`, `resolvedAt`) fica nula ate o operador confirmar ou descartar; o veredito e o proprio `status`. Sem retencao, como a trilha.
- Indice parcial unico `suspicions_one_open_per_store_type_idx` em `(store_id, type) WHERE status = 'OPEN'` garante no maximo uma Suspeita aberta por loja e tipo, por baixo da trava do cron. Duas varreduras ao mesmo tempo: a segunda escrita bate no indice e o repositorio a traduz em `SuspicionAlreadyOpenError`, que a varredura pula. Como o de payments, a migration SQL e a fonte e o schema Prisma so documenta o nome; `one-open-suspicion-index.spec.ts` guarda os dois.

### Customer

- `Customer` e da loja, sem coluna de ambiente: o mesmo cadastro vale para TEST e LIVE.
- `document` e obrigatorio e unico por `storeId + document`; `externalId` e opcional e unico por `storeId + externalId`. O cliente que nasce no payment link ou no checkout nao tem `externalId`.
- Os campos editaveis sao dez: `name`, `email`, `phone` e o endereco (`street`, `number`, `complement`, `city`, `state`, `zipCode`, `country`, que nasce `BR`). `editableFieldsOf` (core) e a lista unica, usada pelo controller e pelo caso de uso. Na edicao, campo ausente nao muda e `null` grava nulo; `document` e `externalId` nao se editam.
- `externalId` vem do integrador: nasce em `POST /customers` ou no pagamento pela API, que tambem o preenche num cliente que ainda nao o tinha. A edicao nunca o toca.
- `metadata` (JSON) e do integrador e sai pelo conversor de `prisma-mapping.ts`, sem cast direto.
- Pagamentos e recibos guardam a propria copia do pagador (`payerName`, `payerDocument`, `payerEmail`): editar o cliente nao reescreve nenhum dos dois.

### Operator e trilha

- `Operator` e o principal da mesa (docs/adr/0001): tabela propria, sem relacao com `Merchant` nem com loja. Nasce so por `pnpm operator:create`.
- `OperatorRefreshToken` espelha `RefreshToken`: uma linha por principal (`operatorId` unico), com o token gravado so como SHA-256.
- `OperatorAuditLog` (tabela `operator_audit_logs`) e a trilha append-only (docs/adr/0002): `operatorId` (`RESTRICT`: operador com linha na trilha nao se apaga), `action`, `targetType`/`targetId`, `before`/`after` (JSON), `reason` e `requestId`. A porta nao tem update nem delete, e a linha e escrita na mesma transacao da mudanca.
- `action` e `String` no banco, mas o vocabulario e fechado: `OPERATOR_AUDIT_ACTION` no core. A leitura passa por `toDomainOperatorAuditAction`, que recusa valor fora dele com `InternalInvariantError`.

### PaymentLink

- `PaymentLink` referencia uma `PixCharge` unica.
- `publicToken` e usado pelo checkout publico em `/pay/:token`.
- E criado com exatamente um de `amount` ou `items`; com `items`, o valor vem da soma das linhas.
- `PaymentLinkItem` guarda o snapshot dos itens no momento da criacao, congelado junto com a `PixCharge`.
- Falhas criam tentativas `Payment` sem encerrar a `PixCharge`.
- Pagamento bem-sucedido fecha a `PixCharge` como `PAID`.

### CheckoutSession

- `CheckoutSession` guarda token, valor, URLs de retorno, estado e opcionalmente `Payment`.
- Pode ser criada com `amount` direto ou com `items`; se `items` existir, o valor e derivado dos subtotais.
- `payment_methods` (`PaymentMethod[]`, padrao `{PIX}`) sao os metodos que o comprador pode escolher: subconjunto nao vazio de `PIX` e `CREDIT_CARD`, gravado sempre na ordem Pix, cartao. As sessoes anteriores a coluna ficam so com Pix.
- `fulfill` cria/submete pagamento conforme o modo de coleta de customer e o metodo escolhido. Cada chamada que chega a autorizar vira um `Payment` com `checkout_session_id` apontando a sessao.
- `payment_id` (unico) aponta so o pagamento que fechou a sessao: cartao aprovado ou Pix gerado. Um cartao recusado grava a tentativa `FAILED` e deixa a sessao `OPEN` com `payment_id` nulo, entao uma sessao pode ter varias tentativas (`payments.checkout_session_id`) e no maximo um `payment_id`.

### BankAccount e Withdrawal

- `BankAccount` pertence a uma store, pode ser default e precisa estar verificada para receber saque.
- `Withdrawal` guarda valor bruto, taxa, liquido, status, tentativas de processamento, erro tecnico, referencia Pix simulada e `environment` da request de criacao.
- `environment` serve para recusar acao TEST sobre reserva LIVE e escopa a leitura: listagem, detalhe e resumo de saques sao do ambiente da request (a conta `storeId + environment`).
- `processingAttempts` conta as tentativas do worker, e `nextProcessAt` agenda a proxima; a politica (tres tentativas, espera de 30 s e 2 min) e do core, em `withdrawal-retry.policy.ts`.
- Estados de `Withdrawal`: `PENDING`, `PROCESSING`, `COMPLETED`, `FAILED`.
- `Withdrawal` usa ledger:
  - `WITHDRAWAL_RESERVED`
  - `WITHDRAWAL_SENT`
  - `WITHDRAWAL_REVERSED`

### Dispute

- `Dispute` (tabela `disputes`) e a contestacao de um pagamento de cartao aprovado, `CONFIRMED` ou `RELEASED` (docs/adr/0015). `payment_id` e unico: uma Disputa por pagamento. Pertence a `store_id + environment`, que escopam toda leitura e acao.
- `amount` e o bruto ainda nao estornado na abertura; `fee` e a Tarifa de Disputa (1500); `respondBy` e a abertura + 7 dias.
- `status` (`DisputeStatus`): `OPEN` -> `UNDER_REVIEW` -> `WON` | `LOST`; `OPEN` tambem fecha direto. `reason` (`DisputeReason`) guarda o codigo em minusculas.
- Evidencia em colunas: `evidence_text`, `evidence_tracking_code`, `evidence_delivered_at`, `evidence_order_url`, `evidence_submitted_at`, todas nulas ate a resposta.
- Decisao: `decided_by` (`DisputeDecider`: `OPERATOR`, `SYSTEM`, `SIMULATION`), `decided_by_operator_id` (FK para `operators`), `decision_reason`, `decided_at` e `closed_at`.
- Indices `(store_id, environment, created_at desc)` para a lista do lojista e `(status, respond_by)` para a perda no prazo.
- Ledger: `DISPUTE_OPENED` (valor para o bloqueado) e `FEE_CHARGED` (tarifa) na abertura, `DISPUTE_WON` ou `DISPUTE_LOST` no desfecho, todos com `referenceType` `DISPUTE`.

### Receipts

- `Receipt` e unico por `Payment`.
- `ReceiptCounter` mantem sequencia por store/dia.
- `Receipt` copia do pagamento, na emissao, o metodo (`payment_method`, padrao `PIX`) e, no cartao, a Bandeira (`card_brand`) e o final (`card_last4`), nulos fora do cartao. A validade fica so no `Payment`; o numero inteiro e o CVV nao tem coluna (docs/adr/0013). A migracao copiou o metodo e o cartao dos pagamentos que ja tinham recibo.
- Receipts aparecem em API, dashboard e timeline de payment.

### Webhooks e Outbox

- `OutboxEvent` e a fonte de eventos assincronos.
- `WebhookLog` persiste tentativas, resposta, `requestId`, `outboxEventId`, `paymentId` e campos de agregado.
- `WebhookInboxEvent` existe para eventos recebidos em ambiente de desenvolvimento/teste.

### Alerts

- `AlertConfig` guarda canal, eventos e configuracao criptografada, e pertence a uma store e a um environment (`TEST`/`LIVE`): so recebe eventos do proprio ambiente e so e visto por sessao dele.
- `AlertDeliveryLog` guarda tentativas, status e resposta do destino; herda o ambiente pelo `AlertConfig`.

### Product e PaymentItem

- `Product` pertence a uma store e a um environment (`TEST`/`LIVE`).
- `externalId` e unico por `storeId + environment` quando informado.
- `price` e obrigatorio em centavos, com moeda publica fixa `BRL`.
- `metadata`, `imageUrl`, `description` e `isActive` apoiam catalogo operacional.
- Produto arquivado usa `isActive=false` e nao pode ser usado em novas cobrancas.
- `CheckoutSessionItem` e `PaymentLinkItem` guardam snapshots dos itens no momento da criacao da checkout session ou do Payment Link.
- O snapshot nao acompanha edicoes posteriores do produto: nome, preco e imagem ficam congelados, coerentes com a `PixCharge`/BR Code EMV, que ja nasce com o valor fixo.
- `PaymentItem` guarda o snapshot final em cada `Payment`, incluindo `productId`, `productExternalId`, `imageUrl` e metadata propria do item.
- Cada tentativa de um Payment Link copia o snapshot com identidade propria, entao varias tentativas do mesmo link nao disputam ids de `PaymentItem`.
- Metadata do produto nao e copiada automaticamente para o item.
- `POST /api/v1/payments` continua API direta de baixo nivel e nao aceita `items` neste corte.

## Enums

Os valores sao os do schema:

| Enum                     | Valores                                                                                                                                                                                                                          |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Environment`            | `TEST`, `LIVE`                                                                                                                                                                                                                   |
| `PaymentStatus`          | `PENDING`, `CONFIRMED`, `RELEASED`, `EXPIRED`, `FAILED`, `REFUNDED`                                                                                                                                                              |
| `PaymentMethod`          | `PIX`, `CREDIT_CARD`, `BOLETO`, `DEBIT_CARD` (os dois ultimos so modelados; a API os recusa)                                                                                                                                     |
| `CardBrand`              | `VISA`, `MASTERCARD`                                                                                                                                                                                                             |
| `PixChargeStatus`        | `OPEN`, `PAID`, `EXPIRED`, `CANCELLED`                                                                                                                                                                                           |
| `SessionStatus`          | `OPEN`, `COMPLETED`, `EXPIRED` (da `CheckoutSession`)                                                                                                                                                                            |
| `CustomerCollectionMode` | `IDENTIFIED`, `GUEST`                                                                                                                                                                                                            |
| `RefundStatus`           | `PENDING`, `PROCESSED`, `FAILED`                                                                                                                                                                                                 |
| `ReceiptStatus`          | `ISSUED`, `CANCELLED`                                                                                                                                                                                                            |
| `WithdrawalStatus`       | `PENDING`, `PROCESSING`, `COMPLETED`, `FAILED`                                                                                                                                                                                   |
| `TransactionType`        | `PAYMENT_RECEIVED`, `PAYMENT_RELEASED`, `REFUND_DEDUCTED`, `NEGATIVE_COMPENSATED`, `WITHDRAWAL_RESERVED`, `WITHDRAWAL_SENT`, `WITHDRAWAL_REVERSED`, `FEE_CHARGED`, `ADJUSTMENT`, `DISPUTE_OPENED`, `DISPUTE_WON`, `DISPUTE_LOST` |
| `DisputeStatus`          | `OPEN`, `UNDER_REVIEW`, `WON`, `LOST`                                                                                                                                                                                            |
| `DisputeReason`          | `fraudulent`, `product_not_received`, `product_unacceptable`, `duplicate`                                                                                                                                                        |
| `DisputeDecider`         | `OPERATOR`, `SYSTEM`, `SIMULATION`                                                                                                                                                                                               |
| `PixKeyType`             | `CPF`, `CNPJ`, `EMAIL`, `PHONE`, `RANDOM`                                                                                                                                                                                        |
| `StoreLiveStatus`        | `NOT_REQUESTED`, `PENDING`, `APPROVED`, `REJECTED`, `SUSPENDED`                                                                                                                                                                  |
| `SuspicionType`          | `VOLUME`, `ATYPICAL_AMOUNT`, `RAPID_PAYMENTS`, `DECLINE_RATE`, `DISPUTE_RATE`                                                                                                                                                    |
| `SuspicionStatus`        | `OPEN`, `CONFIRMED`, `DISMISSED`                                                                                                                                                                                                 |
| `SuspicionReference`     | `STORE_AVERAGE`, `FLOOR`                                                                                                                                                                                                         |
| `OutboxStatus`           | `PENDING`, `DISPATCHED`, `PROCESSED`, `FAILED`                                                                                                                                                                                   |
| `WebhookDeliveryStatus`  | `PENDING`, `DELIVERED`, `FAILED_RETRYABLE`, `FAILED_FINAL`                                                                                                                                                                       |
| `AlertChannel`           | `DISCORD`                                                                                                                                                                                                                        |
| `AlertDeliveryStatus`    | `PENDING`, `DELIVERED`, `FAILED`                                                                                                                                                                                                 |
| `IdempotencyKeyStatus`   | `PENDING`, `COMPLETED`                                                                                                                                                                                                           |

`ADJUSTMENT` existe no enum, mas nenhum caminho o grava. `FEE_CHARGED` so e gravado pela Tarifa de Disputa: a taxa do pagamento sai da coluna `fee` do `PAYMENT_RECEIVED`. `NEGATIVE_COMPENSATED` e informativo e nao move saldo: a liberacao o grava quando cobre um disponivel negativo.

## Regras Financeiras Atuais

- Valores monetarios sao inteiros em centavos.
- Criacao de pagamento calcula taxa a partir da configuracao da store.
- Pagamento confirmado aumenta saldo `pending`; release move para `available`.
- Refund ajusta saldos e ledger conforme valor estornado.
- Withdrawal reserva saldo disponivel, deduz em sucesso ou devolve em falha. Com o disponivel negativo, o saque e recusado.
- Disputa: na abertura o bruto nao estornado vai de `available` para `blocked` e a Tarifa de Disputa sai de `available`, que pode ficar negativo; ganhar devolve o valor a `available`, perder o tira de `blocked`. A tarifa e a taxa do pagamento nunca voltam. O `pending` nao e tocado.
- A liberacao que encontra o disponivel negativo grava, alem do `PAYMENT_RELEASED`, um `NEGATIVE_COMPENSATED` de `min(liberado, -disponivel anterior)`, sem mover saldo.
- A taxa fixa v1 de saque e 199 centavos.
- Limites v1 de saque:
  - minimo: 1000 centavos
  - maximo: 500000 centavos
  - limite diario de valor: 1000000 centavos
  - limite diario de quantidade: 10 saques

## Gaps Schema vs Runtime

- `PaymentMethod` aceita boleto e debito, mas eles nao tem processador e a API os recusa. Cartao de credito e simulado pelo catalogo de Cartoes de teste, sem adquirente.
- Settings mutavel cobre so `Store.name` e `Store.city`; fee e Prazo de liberacao nao tem modelo de edicao pelo merchant, e `liveStatus` so muda por pedido do lojista ou decisao da mesa.
- Marketplace, split e multi-seller nao estao modelados como produto atual.
