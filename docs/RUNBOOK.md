# Hockpay - Runbook

Runbook operacional para rodar o projeto localmente e validar os fluxos atuais. Para escopo e maturidade, leia `docs/CURRENT_STATE.md`.

## Setup Local

```bash
pnpm install
docker compose -f infrastructure/docker/docker-compose.yml up -d --wait
pnpm run db:generate
pnpm run db:migrate
pnpm run dev
```

A ordem importa: `pnpm run dev` builda `core`, `database` e `infrastructure` antes de subir os apps (eles consomem `dist/`), e o build do `database` copia o client gerado pelo `db:generate`. Depois de mudar o schema, rode `db:generate` de novo antes do `dev`.

O compose publica Postgres e Redis só em `127.0.0.1` (a senha padrão está versionada e o Redis não tem senha). Se a porta já estiver ocupada na sua máquina (ex.: outro Postgres em `127.0.0.1:5432`), troque com `HOCKPAY_POSTGRES_PORT=127.0.0.1:55432` ou `HOCKPAY_REDIS_PORT=127.0.0.1:56379` no `docker compose up` e ajuste `DATABASE_URL`/`REDIS_URL` no `.env`. Confira quem escuta antes com `lsof -nP -iTCP:5432 -sTCP:LISTEN`: um serviço local na mesma porta captura `localhost` sem aviso.

Processos principais em desenvolvimento:

```bash
pnpm --filter @hockpay/api dev
pnpm --filter @hockpay/worker dev
pnpm --filter @hockpay/web dev
pnpm --filter @hockpay/checkout dev
pnpm --filter @hockpay/demo-mediakit dev
```

Portas esperadas:

| Processo       | URL                                            |
| -------------- | ---------------------------------------------- |
| API            | `http://localhost:3000/api/v1`                 |
| Worker         | listener Nest em `3001`, jobs via Redis/BullMQ |
| Web dashboard  | `http://localhost:4200`                        |
| Checkout       | `http://localhost:3333`                        |
| Demo Media Kit | `http://localhost:3005`                        |

## Variáveis de Ambiente por App

Use `.env.example` como base local, sem copiar valores reais de `.env`. API e worker precisam compartilhar `DATABASE_URL`, `ENCRYPTION_KEY` e o mesmo Redis operacional.

### Root compartilhado

| Variável                         | Uso                                                                                                                                   | Default/placeholder local                                                        |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `NODE_ENV`                       | Seleciona comportamento de dev/test/prod em API, worker e checkout                                                                    | `development`                                                                    |
| `DATABASE_URL`                   | PostgreSQL usado por Prisma, API, worker e migrations                                                                                 | `postgresql://hockpay:hockpay_dev_password@localhost:5432/hockpay?schema=public` |
| `JWT_SECRET`                     | Assinatura de JWT do dashboard                                                                                                        | placeholder forte local                                                          |
| `OPERATOR_JWT_SECRET`            | Assinatura de JWT do operador; a API não sobe sem ele e não cai no `JWT_SECRET`                                                       | placeholder forte local, diferente do `JWT_SECRET`                               |
| `ENCRYPTION_KEY`                 | Chave hex de 32 bytes para segredos sensíveis                                                                                         | 64 caracteres hex placeholder                                                    |
| `REDIS_URL`                      | Redis operacional de API, worker, throttling, idempotência/cache e BullMQ                                                             | `redis://localhost:6379`                                                         |
| `REDIS_HOST` / `REDIS_PORT`      | Forma alternativa para o mesmo Redis operacional                                                                                      | `localhost` / `6379`                                                             |
| `THROTTLE_LIMIT`                 | Requisições por IP em cada janela; nos GET públicos do checkout, por token da URL                                                     | `100`                                                                            |
| `THROTTLE_TTL_MS`                | Tamanho da janela do rate limit da API, em ms                                                                                         | `60000`                                                                          |
| `THROTTLE_LOGIN_LIMIT`           | Tentativas de `POST /auth/login` e `POST /operator/auth/login` por IP na mesma janela                                                 | `5`                                                                              |
| `THROTTLE_PUBLIC_MUTATION_LIMIT` | Mutações públicas na mesma janela: pay/fail público do link por IP, `fulfill` do checkout por token (além do `THROTTLE_LIMIT` por IP) | `10`                                                                             |

> `NODE_ENV` não é cosmético no worker: fora de `development`/`dev`/`local`/`test` a política de URL recusa todo destino HTTP, inclusive `127.0.0.1`. Um worker sem `NODE_ENV` entrega zero webhook em dev, e a falha aparece só no `last_error` do `webhook_logs`.

API e worker aceitam `REDIS_URL` somente, `REDIS_HOST`/`REDIS_PORT` somente, ou os dois formatos quando apontam para o mesmo host e porta. Se `REDIS_URL` divergir de `REDIS_HOST`/`REDIS_PORT`, o processo falha no startup com erro de configuração para evitar API, worker e filas em Redis diferentes.

`pnpm run db:deploy` no workspace-fonte pode usar o `.env` da raiz. Deploy por artefato que execute `packages/database/dist/prisma.config.ts` deve exportar `DATABASE_URL` no ambiente do processo; não dependa de descoberta de `.env` a partir de `dist`.

### API

| Variável              | Uso                                                                  | Default local              |
| --------------------- | -------------------------------------------------------------------- | -------------------------- |
| `PORT`                | Porta HTTP da API                                                    | `3000`                     |
| `CORS_ORIGIN`         | Origens permitidas separadas por vírgula                             | origens locais do monorepo |
| `PIX_KEY`             | Chave Pix fake em cobranças simuladas                                | `test@hockpay.com`         |
| `CHECKOUT_BASE_URL`   | Base pública do checkout para Payment Links e checkout sessions      | `http://localhost:3333`    |
| `PUBLIC_API_BASE_URL` | Base pública preferencial para URLs absolutas expostas pela API      | vazio                      |
| `APP_URL`             | Fallback para URLs absolutas quando `PUBLIC_API_BASE_URL` não existe | vazio                      |

### Worker

| Variável                                   | Uso                                                                                                  | Default local                                    |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `PORT`                                     | Listener Nest do worker                                                                              | `3001`                                           |
| `REDIS_URL` ou `REDIS_HOST` / `REDIS_PORT` | BullMQ, locks distribuídos, jobs e health readiness                                                  | `redis://localhost:6379` ou `localhost` / `6379` |
| `WORKER_CRON_OUTBOX_DISPATCHER`            | Dispatcher de outbox                                                                                 | `*/10 * * * * *`                                 |
| `WORKER_CRON_PAYMENT_EXPIRATION`           | Expiração de pagamentos pendentes                                                                    | `* * * * *`                                      |
| `WORKER_CRON_SETTLEMENT`                   | Liberação simulada, pela data prevista de cada pagamento; em dev, `*/30 * * * * *`                   | `*/15 * * * *`                                   |
| `WORKER_CRON_WITHDRAWAL_PROCESSING`        | Processamento de saques simulados                                                                    | `*/15 * * * * *`                                 |
| `WORKER_CRON_CLEANUP_LOGS`                 | Limpeza de logs                                                                                      | `0 3 * * *`                                      |
| `WORKER_CRON_CLEANUP_IDEMPOTENCY_KEYS`     | Limpeza de chaves idempotentes                                                                       | `0 4 * * *`                                      |
| `WORKER_CRON_RISK_SWEEP`                   | Varredura do motor de risco (Suspeitas de cada tipo); em dev, `*/30 * * * * *`                       | `*/5 * * * *`                                    |
| `WORKER_CRON_DISPUTES`                     | Relógio da Disputa (abre as agendadas, perde as vencidas); em dev, `*/10 * * * * *`                  | `* * * * *`                                      |
| `WORKER_CRON_LOCK_TTL_MS`                  | TTL do lock distribuído                                                                              | `300000`                                         |
| `WEBHOOK_DELIVERY_CONCURRENCY`             | Entregas de webhook em paralelo por worker                                                           | `5`                                              |
| `WEBHOOK_CIRCUIT_FAILURE_THRESHOLD`        | Falhas de transporte seguidas antes de abrir o circuito de um destino                                | `5`                                              |
| `WEBHOOK_CIRCUIT_OPEN_MS`                  | Quanto tempo o destino fica aberto antes de nova tentativa                                           | `60000`                                          |
| `WEBHOOK_DELIVERY_TIMEOUT_MS`              | Timeout de cada entrega de webhook. É ele que define quanto tempo um destino pendurado ocupa um slot | `30000`                                          |
| `WITHDRAWAL_SIMULATOR_FORCE_FAILURE`       | Força falha técnica de saque quando `true`                                                           | `false`                                          |

Health do worker:

```bash
curl http://localhost:3001/health/live
curl http://localhost:3001/health/ready
```

`/health/live` confirma processo vivo. `/health/ready` consulta PostgreSQL via Prisma e Redis usado por BullMQ; em falha retorna `503` identificando `database` ou `redis`.

### Checkout

Lidas de `apps/checkout/.env.local` (modelo em `apps/checkout/.env.example`), não do `.env` da raiz.

| Variável               | Uso                                                     | Default local                    |
| ---------------------- | ------------------------------------------------------- | -------------------------------- |
| `NEXT_PUBLIC_API_URL`  | Base completa da API no browser, incluindo `/api/v1`    | `http://localhost:3000/api/v1`   |
| `NEXT_PUBLIC_DEV_MODE` | Habilita botões de simulação de pagamento quando `true` | `true` em `NODE_ENV=development` |
| `PORT`                 | Porta do Next.js                                        | `3333`                           |

### Demo Media Kit

Lidas de `apps/demo-mediakit/.env.local` (modelo em `apps/demo-mediakit/.env.example`).

| Variável                 | Uso                                                               | Default/placeholder local |
| ------------------------ | ----------------------------------------------------------------- | ------------------------- |
| `HOCKPAY_API_KEY`        | API key TEST usada pela demo                                      | `hk_test_xxx`             |
| `HOCKPAY_BASE_URL`       | Base da API sem `/api/v1`; a demo adiciona `/api/v1` internamente | `http://localhost:3000`   |
| `HOCKPAY_WEBHOOK_SECRET` | Secret do webhook registrado para a demo                          | `whsec_xxx`               |
| `NEXT_PUBLIC_APP_URL`    | URL pública da demo para redirects                                | `http://localhost:3005`   |
| `PORT`                   | Porta do Next.js                                                  | `3005`                    |

### Smokes

Nenhum processo lê estas variáveis do `.env` da raiz: exporte no shell antes de rodar (ex.: `HOCKPAY_SMOKE_SUITE=p0 pnpm run smoke:docker`). Os smokes que abrem `PrismaClient` sozinhos (`smoke:idempotency*`, `smoke:db-concurrency`, `dlq`) carregam o `.env` da raiz se existir, sem sobrescrever o que já está no ambiente.

| Variável                                                                                                           | Uso                                                                                                             | Default local                                                 |
| ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `HOCKPAY_API_URL`                                                                                                  | Base completa da API usada por smokes, incluindo `/api/v1`                                                      | `http://localhost:3000/api/v1`                                |
| `HOCKPAY_CHECKOUT_URL`                                                                                             | Base do checkout nos smokes de Payment Link/studycase/system                                                    | `http://localhost:3333`                                       |
| `HOCKPAY_WEB_URL` / `HOCKPAY_DASHBOARD_URL`                                                                        | Base do dashboard em validações visuais/links                                                                   | `http://localhost:4200`                                       |
| `HOCKPAY_STUDYCASE_DEMO_URL`                                                                                       | URL da demo Media Kit                                                                                           | `http://localhost:3005`                                       |
| `HOCKPAY_STUDYCASE_DEMO_PORT`                                                                                      | Porta para iniciar a demo no smoke                                                                              | `3005`                                                        |
| `HOCKPAY_STUDYCASE_START_DEMO`                                                                                     | Use `false` para não iniciar a demo automaticamente                                                             | inicia por default                                            |
| `HOCKPAY_SMOKE_SUITE`                                                                                              | Lista de suites do `smoke:docker`, separada por vírgulas                                                        | `p0,payment-link,p3,studycase,system,withdrawals`             |
| `HOCKPAY_SMOKE_API_PORT`                                                                                           | Porta local da API iniciada pelo runner Docker                                                                  | `3000`                                                        |
| `HOCKPAY_SMOKE_WORKER_PORT`                                                                                        | Porta local do worker iniciado pelo runner Docker                                                               | `3001`                                                        |
| `HOCKPAY_SMOKE_CHECKOUT_PORT`                                                                                      | Porta local do checkout iniciado pelo runner Docker                                                             | `3333`                                                        |
| `HOCKPAY_SMOKE_STUDYCASE_PORT`                                                                                     | Porta local da demo studycase iniciada pelo runner Docker                                                       | `3005`                                                        |
| `HOCKPAY_SMOKE_WEBHOOK_PORT`                                                                                       | Porta do receiver local de webhook nos smokes `p0`, `p3` e `system`                                             | `3999`                                                        |
| `HOCKPAY_SMOKE_HEALTH_TIMEOUT_MS`                                                                                  | Timeout do runner para Postgres, Redis e health checks HTTP da API/worker                                       | `90000`                                                       |
| `HOCKPAY_SMOKE_HTTP_REQUEST_TIMEOUT_MS`                                                                            | Timeout por tentativa de health check HTTP no runner                                                            | `5000`                                                        |
| `HOCKPAY_SMOKE_ARTIFACT_DIR`                                                                                       | Diretório para diagnósticos quando `smoke:docker` falha                                                         | `artifacts/smoke`                                             |
| `HOCKPAY_SMOKE_TIMEOUT_MS`                                                                                         | Timeout repassado aos scripts filhos; exporte `180000` para a suite default completa porque ela inclui `system` | fallback interno por script, de 30 s a 60 s                   |
| `HOCKPAY_SMOKE_POSTGRES_USER`                                                                                      | Usuário do Postgres de smoke Docker                                                                             | `hockpay`                                                     |
| `HOCKPAY_SMOKE_POSTGRES_PASSWORD`                                                                                  | Senha do Postgres de smoke Docker; se ausente, o runner gera uma senha temporária                               | obrigatório no compose, gerado pelo runner quando ausente     |
| `HOCKPAY_SMOKE_POSTGRES_DB`                                                                                        | Banco do Postgres de smoke Docker                                                                               | `hockpay_smoke`                                               |
| `HOCKPAY_SMOKE_MIGRATE_MODE`                                                                                       | Modo de migration do runner: `deploy` usa `db:deploy`, `dev` usa `db:migrate`                                   | `deploy`                                                      |
| `HOCKPAY_SMOKE_CLEAN_VOLUMES`                                                                                      | Use `true` para recriar volumes Docker antes da execução                                                        | `false`; também limpa quando a senha foi gerada               |
| `HOCKPAY_SMOKE_KEEP_ALIVE`                                                                                         | Use `true` para manter processos e containers vivos após os smokes                                              | `false`                                                       |
| `HOCKPAY_SMOKE_CUSTOMERS` / `HOCKPAY_SMOKE_PAYMENTS` / `HOCKPAY_SMOKE_PAYMENT_LINKS` / `HOCKPAY_SMOKE_CONCURRENCY` | Volume e paralelismo do smoke `system`                                                                          | `50` / `200` / `30` / `8`                                     |
| `HOCKPAY_SMOKE_IDEMPOTENCY_CONCURRENCY`                                                                            | Concorrência do smoke `idempotency`                                                                             | `6`                                                           |
| `HOCKPAY_SMOKE_REDIS_CONTAINER`                                                                                    | Container Redis que o smoke `idempotency-redis-unavailable` para e reinicia                                     | `hockpay-smoke-redis`                                         |
| `HOCKPAY_SMOKE_DISCORD_WEBHOOK_URL`                                                                                | Webhook real opcional para validar entrega externa de alerta Discord no smoke `system`                          | vazio; sem valor, usa destino fake e não entrega externamente |

`HOCKPAY_SMOKE_GENERATED_POSTGRES_PASSWORD` é um marcador interno do runner quando ele gera a senha temporária do Postgres. Não adicione essa variável ao `.env.example`.

## Smoke Docker Local

```bash
pnpm run smoke:docker
```

Esse runner sobe Postgres e Redis em Docker usando `infrastructure/docker/docker-compose.smoke.yml` (em `127.0.0.1:15432` e `127.0.0.1:16379`), aplica migrations e inicia API, worker e checkout como processos Node no host. Ele confere só as portas que a suite escolhida usa: infra e API para as suites api-only; mais worker e receiver de webhook (`3001`, `3999`) para `webhook-isolation`; e tudo (`3333` do checkout e `3005` da demo inclusive) para as demais.

Antes de executar suites que dependem do worker, o runner aguarda `http://localhost:3001/health/live` e `http://localhost:3001/health/ready`. Suites API-only (`idempotency`, `idempotency-redis-unavailable`, `db-concurrency`) continuam subindo apenas API, Postgres e Redis. Em falha, o runner grava diagnósticos em `artifacts/smoke` por default, incluindo `docker-compose-ps.txt`, logs dos containers de Postgres/Redis e `failure.txt`.

Suite default real:

```text
p0,payment-link,p3,studycase,system,withdrawals
```

Opções úteis:

```bash
HOCKPAY_SMOKE_SUITE=withdrawals pnpm run smoke:docker
HOCKPAY_SMOKE_SUITE=p0,payment-link pnpm run smoke:docker
HOCKPAY_SMOKE_SUITE=idempotency,idempotency-redis-unavailable,db-concurrency pnpm run smoke:docker
HOCKPAY_SMOKE_API_PORT=3010 pnpm run smoke:docker
HOCKPAY_SMOKE_WORKER_PORT=3011 pnpm run smoke:docker
HOCKPAY_SMOKE_CHECKOUT_PORT=3334 pnpm run smoke:docker
HOCKPAY_SMOKE_STUDYCASE_PORT=3006 pnpm run smoke:docker
HOCKPAY_SMOKE_WEBHOOK_PORT=4000 pnpm run smoke:docker
HOCKPAY_SMOKE_HEALTH_TIMEOUT_MS=120000 pnpm run smoke:docker
HOCKPAY_SMOKE_HTTP_REQUEST_TIMEOUT_MS=10000 pnpm run smoke:docker
HOCKPAY_SMOKE_TIMEOUT_MS=180000 pnpm run smoke:docker
HOCKPAY_SMOKE_KEEP_ALIVE=true pnpm run smoke:docker
HOCKPAY_SMOKE_CLEAN_VOLUMES=true pnpm run smoke:docker
HOCKPAY_SMOKE_MIGRATE_MODE=deploy pnpm run smoke:docker
HOCKPAY_SMOKE_MIGRATE_MODE=dev pnpm run smoke:docker
```

Suites suportadas por `HOCKPAY_SMOKE_SUITE`: `p0`, `payment-link`, `p3`, `studycase`, `system`, `withdrawals`, `idempotency`, `idempotency-redis-unavailable`, `db-concurrency`, `environment`, `webhook-isolation`, `operator`, `card` e `dispute`. Quando a suite contém apenas `idempotency`, `idempotency-redis-unavailable`, `db-concurrency` e/ou `environment`, o runner sobe somente API, Postgres e Redis; com `webhook-isolation`, `operator`, `card` ou `dispute` (e no máximo essas), sobe também o worker, mas não o checkout.

## Smokes

| Script                                         | Valida                                                                                                                                                                                                                                                                                                                                                           |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm run smoke:p0`                            | Merchant/store/API key, pagamento direto, confirmação TEST, webhook entregue pelo worker, e o lojista editando pelo id o cliente sem `externalId` que o pagamento criou (troca o e-mail, limpa o telefone com `null`) sem mudar o pagador do pagamento.                                                                                                          |
| `pnpm run smoke:payment-link`                  | Criação de Payment Link, abertura, tentativa falha, tentativa paga e estado da `PixCharge`.                                                                                                                                                                                                                                                                      |
| `pnpm run smoke:webhook-isolation`             | Um destino pendurado com 50 eventos na fila não atrasa a entrega de outra loja; o circuito do destino travado abre. Precisa de worker.                                                                                                                                                                                                                           |
| `pnpm run smoke:card`                          | Cartão pela API: cada Cartão de teste, o vencido, os 422, o replay, as 409 e o `release`, o saldo, o estorno, o checkout pela API (Recusa que deixa a sessão aberta, aprovado que a fecha), os webhooks sem número nem CVV, LIVE aprovado e não aprovado e o Valor atípico. Precisa de worker.                                                                   |
| `pnpm run smoke:dispute`                       | Disputa: abertura simulada (valor, tarifa, negativo, bloqueado), as 409, a Evidência com replay, ganho e perda, estorno após cada desfecho, o saque recusado e `NEGATIVE_COMPENSATED`, os webhooks `dispute.*`, a decisão da mesa e a recusa de decidir `OPEN`, o isolamento TEST/LIVE, o `DisputeJob` (cartão `4000000000000259`, o prazo) e a Suspeita de Índice de Disputa. Precisa de worker. |
| `pnpm run smoke:operator`                      | Mesa do operador contra a API e o banco reais: fronteira de autenticação, habilitação LIVE, condição comercial, Liberação automática pela data prevista, leituras de investigação, saque e estorno pela loja, trilha e as receitas de Suspeita, menos a de Índice de Disputa (`smoke:dispute`). Precisa de worker. |
| `pnpm run smoke:environment`                   | Seletor TEST/LIVE: troca, persistência, leituras e escritas no ledger da sessão e a fronteira entre ambientes.                                                                                                                                                                                                                                                   |
| `pnpm run smoke:p3:visual`                     | Dados para dashboard: payments em estados principais, receipt, timeline e financials.                                                                                                                                                                                                                                                                            |
| `pnpm run smoke:studycase:mediakit`            | Demo integrada com checkout hospedado, webhook assinado e estado final renderizável.                                                                                                                                                                                                                                                                             |
| `pnpm run smoke:system`                        | Volume leve cobrindo APIs principais, Payment Links, alerts, bank accounts e withdrawals.                                                                                                                                                                                                                                                                        |
| `pnpm run smoke:withdrawals`                   | Fluxo E2E de saques, bank accounts, saldo, ledger, listagem, detalhe e dashboard links.                                                                                                                                                                                                                                                                          |
| `pnpm run smoke:idempotency`                   | Concorrência de idempotency keys com Redis disponível.                                                                                                                                                                                                                                                                                                           |
| `pnpm run smoke:idempotency-redis-unavailable` | Degradação de idempotência quando o container Redis fica indisponível e volta.                                                                                                                                                                                                                                                                                   |
| `pnpm run smoke:db-concurrency`                | Concorrência de saldo, ledger e withdrawals apoiada pelo banco.                                                                                                                                                                                                                                                                                                  |
| `pnpm run smoke:docker`                        | Orquestra infra Docker local e smokes sequenciais.                                                                                                                                                                                                                                                                                                               |

## Smoke de Withdrawals

Com PostgreSQL, Redis e API rodando:

```bash
pnpm run smoke:withdrawals
```

O smoke cria merchant, store, API key TEST, conta Pix verificada, pagamento de funding, release para saldo disponível e dois saques. Ele valida:

- `POST /api/v1/withdrawals` com `Idempotency-Key`.
- listagem, filtros, summary e detalhe.
- `POST /api/v1/dev/withdrawals/:id/complete`.
- `POST /api/v1/dev/withdrawals/:id/fail`.
- ledger com `WITHDRAWAL_RESERVED`, `WITHDRAWAL_SENT` e `WITHDRAWAL_REVERSED`.
- proteção contra remoção de bank account com saques vinculados.
- links para `/dashboard/withdrawals`, detalhe do saque e `/dashboard/financials`.

Para evitar que o worker complete saques antes das assertions manuais, o runner Docker-backed usa cron raro para `WORKER_CRON_WITHDRAWAL_PROCESSING`. Em execuções manuais, use:

```bash
WORKER_CRON_WITHDRAWAL_PROCESSING="0 0 0 1 1 *" pnpm --filter @hockpay/worker dev
```

O runner também acelera `WORKER_CRON_OUTBOX_DISPATCHER` para `* * * * * *`. O dispatcher default claim 50 eventos a cada 10 segundos — 300 por minuto — e o smoke `system` gera quase 500 webhooks que ele espera ver entregues em 60 segundos. Sem a aceleração, a espera acaba antes de o outbox escoar. Ambas as variáveis continuam respeitando o valor do ambiente quando ele já existe.

## Fluxos Manuais Úteis

### Criar pagamento

O exemplo usa o contrato copiável de integração: `POST /api/v1/payments` com `Idempotency-Key`, `paymentMethod` e `customer.document`.

```bash
curl -X POST http://localhost:3000/api/v1/payments \
  -H "Authorization: Bearer hk_test_xxx" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: pedido-123" \
  -d '{
    "amount": 1500,
    "paymentMethod": "PIX",
    "customer": {
      "name": "Cliente Demo",
      "email": "cliente@hockpay.local",
      "document": "12345678909"
    }
  }'
```

### Confirmar pagamento TEST

```bash
curl -X POST http://localhost:3000/api/v1/dev/simulate/PAYMENT_ID/confirm \
  -H "Authorization: Bearer hk_test_xxx"
```

Esse contrato autenticado aceita `confirm`, `fail`, `expire` e `release` em pagamentos TEST da store. A UI dev do checkout usa outro endpoint público, com `checkoutToken` no body:

```bash
curl -X POST http://localhost:3000/api/v1/payments/PAYMENT_ID/simulate/confirm \
  -H "Content-Type: application/json" \
  -d '{
    "checkoutToken": "checkout_token_da_session"
  }'
```

### Cobrar com cartão de crédito

Cartão de crédito à vista, com captura automática, em TEST e em LIVE para loja aprovada (`docs/adr/0013`). A resposta do `POST /payments` já traz o resultado da autorização: aprovado volta `201` `CONFIRMED` com `paidAt`, recusado volta `201` `FAILED` com o motivo da Recusa em `failedReason` e o instante em `failedAt`. Não há QR code, copia-e-cola nem `expiresAt`, e os eventos são os do Pix: `payment.confirmed` ou `payment.failed`.

Quem decide o resultado é o **Cartão de teste**. O catálogo é público, fechado e o mesmo em TEST e em LIVE, porque LIVE também é simulado:

| Número             | Bandeira   | Resultado                       |
| ------------------ | ---------- | ------------------------------- |
| `4242424242424242` | Visa       | aprova                          |
| `5555555555554444` | Mastercard | aprova                          |
| `4000000000000259` | Visa       | aprova e é contestado em 2 min  |
| `4000000000009995` | Visa       | recusa com `insufficient_funds` |
| `4000000000009979` | Visa       | recusa com `stolen_card`        |
| `4000000000000127` | Visa       | recusa com `incorrect_cvc`      |
| `4000000000000069` | Visa       | recusa com `expired_card`       |
| `4000000000000002` | Visa       | recusa com `generic_decline`    |

A ordem das checagens é o contrato:

1. Formato: só `number`, `expMonth`, `expYear`, `cvc` e `holderName` (um `cvv` ou qualquer outro campo a mais é recusado), número que passa no Luhn, `expMonth` de 1 a 12, `expYear` com 2 ou 4 dígitos (`30` vira `2030`), `cvc` em texto com 3 dígitos e `holderName` não vazio. Se falhar, é `422` `INVALID_CARD`, e nenhum pagamento é criado.
2. Número fora do catálogo, mesmo válido no Luhn: `422` `UNKNOWN_TEST_CARD` ("use um Cartão de teste"). É a guarda de que nenhum cartão de verdade entra no simulador.
3. Validade no passado (vale até o fim do mês): recusa com `expired_card`, qualquer que seja o número.
4. O resultado do catálogo.

Do cartão o Hockpay guarda e devolve só a Bandeira, os 4 últimos dígitos e a validade, em `card: { brand, last4, expMonth, expYear }`. O número inteiro e o CVV nunca são gravados, logados nem devolvidos. Boleto e débito continuam `422` `UNSUPPORTED_PAYMENT_METHOD`.

Aprovado:

```bash
curl -X POST http://localhost:3000/api/v1/payments \
  -H "Authorization: Bearer hk_test_xxx" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: cartao-aprovado-$(date +%s)" \
  -d '{
    "amount": 10000,
    "paymentMethod": "CREDIT_CARD",
    "card": {
      "number": "4242424242424242",
      "expMonth": 12,
      "expYear": 2030,
      "cvc": "123",
      "holderName": "ANA RIBEIRO"
    },
    "customer": { "name": "Ana Ribeiro", "email": "ana@exemplo.dev" }
  }'
```

O líquido entra no saldo a liberar com a taxa da linha do cartão na condição comercial da loja e é liberado na data prevista (`expectedReleaseAt`, que a resposta já traz), como o Pix; o recibo é emitido. Cada Recusa, uma por chamada:

```bash
for NUMBER in 4000000000009995 4000000000009979 4000000000000127 4000000000000069 4000000000000002; do
  curl -s -X POST http://localhost:3000/api/v1/payments \
    -H "Authorization: Bearer hk_test_xxx" \
    -H "Content-Type: application/json" \
    -H "Idempotency-Key: cartao-recusa-$NUMBER-$(date +%s)" \
    -d "{\"amount\":10000,\"paymentMethod\":\"CREDIT_CARD\",\"card\":{\"number\":\"$NUMBER\",\"expMonth\":12,\"expYear\":2030,\"cvc\":\"123\",\"holderName\":\"ANA RIBEIRO\"},\"customer\":{\"name\":\"Ana Ribeiro\"}}" \
    | node -pe 'const p = JSON.parse(require("fs").readFileSync(0)).payment; `${p.status} ${p.failedReason}`'
done
```

Vencido pela data, com um número que aprovaria: troque `"expMonth": 12, "expYear": 2030` por `"expMonth": 1, "expYear": 2020` no exemplo do aprovado. Volta `FAILED` com `expired_card`.

Os dois `422`: `"number": "4242424242424241"` (falha no Luhn) ou um `"cvv": "123"` dentro de `card` voltam `INVALID_CARD`, e `"number": "4111111111111111"` (válido, fora do catálogo) volta `UNKNOWN_TEST_CARD`.

A mesma `Idempotency-Key` devolve o mesmo pagamento, com `x-idempotency-replayed: true`, sem autorizar de novo.

O resultado do cartão foi decidido na autorização, então `confirm`, `fail` e `expire` em `/dev/simulate/:id/...` voltam `409` `CARD_PAYMENT_ALREADY_DECIDED`. `release` vale, para liberar na hora sem esperar a data prevista, como no Pix:

```bash
curl -X POST http://localhost:3000/api/v1/dev/simulate/PAYMENT_ID/release \
  -H "Authorization: Bearer hk_test_xxx"
```

O estorno de um cartão aprovado é o de sempre, pela sessão do dashboard (ver **Abrir sessão de dashboard** abaixo):

```bash
curl -X POST http://localhost:3000/api/v1/refunds \
  -b /tmp/hockpay.cookies \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: estorno-cartao-$(date +%s)" \
  -d '{"paymentId":"PAYMENT_ID","amount":10000,"reason":"Cliente desistiu"}'
```

Em LIVE, a mesma chamada com uma key `hk_live_` de loja aprovada pela mesa usa os mesmos Cartões de teste e credita o ledger LIVE. Numa loja não aprovada, volta a recusa de LIVE de sempre, `422` `STORE_LIVE_NOT_ENABLED`. Um cartão LIVE aprovado de R$ 3.000 numa loja sem histórico levanta a Suspeita de Valor atípico como o Pix da receita mais abaixo: o motor não olha o método. `pnpm smoke:card` executa estas receitas na CI.

### Simular uma Disputa

A Disputa é o emissor contestando um cartão já aprovado, liberado ou não (`docs/adr/0015`). Em TEST ela nasce pela simulação, com a API key ou a sessão do dashboard; em LIVE as três rotas de simulação voltam `422` `LIVE_ENVIRONMENT_NOT_ALLOWED`. Só disputa cartão `CONFIRMED` ou `RELEASED`, sem Disputa e não totalmente estornado (senão `409` `PAYMENT_NOT_DISPUTABLE` ou `PAYMENT_ALREADY_DISPUTED`). O `reason` é opcional: `fraudulent` (padrão), `product_not_received`, `product_unacceptable` ou `duplicate`.

```bash
curl -X POST http://localhost:3000/api/v1/payments/PAYMENT_ID/simulate/dispute \
  -H "Authorization: Bearer hk_test_xxx" \
  -H "Content-Type: application/json" \
  -d '{"reason":"product_not_received"}'
```

A resposta é `{ dispute, payment }`. O valor é o bruto não estornado: sai do disponível para o bloqueado, e a Tarifa de Disputa de R$ 15,00 sai do disponível, que pode ficar negativo. O pagamento mantém o status (`CONFIRMED` ou `RELEASED`) e ganha `dispute { id, status, reason, amount }`. Enquanto a Disputa estiver aberta ou em análise, o estorno volta `409` `PAYMENT_DISPUTED`; com o disponível negativo, o saque é recusado.

A resposta do lojista, uma só, passa a Disputa a `UNDER_REVIEW`. A mesma `Idempotency-Key` devolve a mesma resposta; uma segunda resposta, ou uma resposta depois do `respondBy` (mesmo antes de o DisputeJob perder a Disputa), é `409` `DISPUTE_NOT_OPEN`:

```bash
curl -X POST http://localhost:3000/api/v1/disputes/DISPUTE_ID/evidence \
  -H "Authorization: Bearer hk_test_xxx" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: evidencia-$(date +%s)" \
  -d '{"text":"Pedido entregue com assinatura.","trackingCode":"BR123456789","deliveredAt":"2026-12-01T15:00:00Z","orderUrl":"https://loja.example.com/pedidos/1"}'
```

O desfecho, de uma Disputa `OPEN` ou `UNDER_REVIEW`: `win` devolve o valor ao disponível, `lose` o tira do bloqueado. A tarifa não volta em nenhum dos dois.

```bash
curl -X POST http://localhost:3000/api/v1/disputes/DISPUTE_ID/simulate/lose \
  -H "Authorization: Bearer hk_test_xxx"
```

Leitura: `GET /api/v1/disputes?status=OPEN&page=1&limit=20` e `GET /api/v1/disputes/DISPUTE_ID`, só do ambiente da key. A lista traz `summary { heldCount, heldAmount }`: quanto do bloqueado as Disputas abertas e em análise seguram, qualquer que seja o filtro. A próxima liberação (`/dev/simulate/PAYMENT_ID/release` ou o settlement) cobre o disponível negativo e grava um `NEGATIVE_COMPENSATED` no extrato. `pnpm smoke:dispute` executa estas receitas na CI.

### Decidir uma Disputa pela mesa

A mesa decide a Disputa **em análise**, depois que o lojista respondeu: uma Disputa `OPEN` ainda é do lojista, que tem o prazo inteiro. Com a sessão de operador (veja "Mesa do operador"), a fila é de todas as lojas e dos dois ambientes; `status` aceita um ou vários, separados por vírgula, e `OPEN,UNDER_REVIEW` é "em aberto", a contagem que a página da loja mostra:

```bash
curl "http://localhost:3000/api/v1/operator/disputes?status=UNDER_REVIEW&environment=TEST&storeId=STORE_ID&limit=50&offset=0" \
  -b /tmp/hockpay-op.cookies
curl http://localhost:3000/api/v1/operator/disputes/DISPUTE_ID -b /tmp/hockpay-op.cookies
```

O detalhe traz a loja, o pagamento, o motivo cru do emissor, o prazo e a Evidência. Decidir pede o desfecho, o ambiente da Disputa (confirmação, como no estorno pela mesa) e o motivo:

```bash
curl -X POST http://localhost:3000/api/v1/operator/disputes/DISPUTE_ID/decision \
  -b /tmp/hockpay-op.cookies \
  -H "Content-Type: application/json" \
  -d '{"outcome":"WON","environment":"TEST","reason":"Rastreio confirma a entrega"}'
```

`WON` devolve o valor do bloqueado ao disponível (`DISPUTE_WON`, `dispute.won`); `LOST` o tira do bloqueado (`DISPUTE_LOST`, `dispute.lost`). A tarifa não volta. A Disputa fecha com `decision { by: "OPERATOR", operatorId, reason }`, e a trilha grava `store.dispute_won` ou `store.dispute_lost`, com a loja como alvo, `before { disputeStatus }` e `after { disputeId, paymentId, environment, disputeStatus, amount }`, na mesma transação. Sem motivo, `422` `OPERATOR_DECISION_REASON_REQUIRED`; uma Disputa `OPEN` ou já fechada, `409` `DISPUTE_NOT_UNDER_REVIEW`; o ambiente errado, `422` `LIVE_ENVIRONMENT_NOT_ALLOWED`. Na tela, é a página **Disputas** da mesa (`/operator/disputes`, atalho `g d`); a aba "Saldo e extrato" da loja mostra as Disputas em aberto do ambiente, com link para a fila filtrada, e o disponível negativo em destaque. `pnpm smoke:dispute` executa esta receita na CI.

### Disputa pelo Cartão de teste e pelo prazo

O emissor também abre a Disputa sozinho. O Cartão de teste `4000000000000259` aprova como os outros, em TEST e em LIVE, pela API e pelo checkout, e marca o pagamento para ser contestado 2 minutos depois da aprovação (`payments.dispute_scheduled_at`, que a API não devolve). Quem abre é o `DisputeJob` do worker, que roda com `WORKER_CRON_DISPUTES` (a cada minuto por padrão; em dev, `*/10 * * * * *` no `.env`). A abertura é a mesma da simulação, com `fraudulent`: o bruto não estornado vai para o bloqueado, a tarifa sai do disponível, `DISPUTE_OPENED` e `FEE_CHARGED` no extrato e `dispute.opened` no webhook. Num pagamento totalmente estornado ou já disputado antes disso, o job só apaga o marcador. Não há gate de habilitação de LIVE: como o settlement, é o relógio, não o lojista.

```bash
curl -X POST http://localhost:3000/api/v1/payments \
  -H "Authorization: Bearer hk_test_xxx" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: cartao-contestado-$(date +%s)" \
  -d '{"amount":10000,"paymentMethod":"CREDIT_CARD","card":{"number":"4000000000000259","expMonth":12,"expYear":2030,"cvc":"123","holderName":"ANA RIBEIRO"},"customer":{"name":"Ana Ribeiro"}}'
```

Volta `201` `CONFIRMED` sem `dispute`. Uns 2 minutos depois (mais uma volta do job), `GET /api/v1/payments/PAYMENT_ID` traz `dispute { status: "OPEN", reason: "fraudulent" }`. Para não esperar, volte o marcador no banco de dev:

```sql
UPDATE payments SET dispute_scheduled_at = now() WHERE id = 'PAYMENT_ID';
```

O mesmo job perde no prazo: toda Disputa `OPEN` com o `respondBy` vencido (7 dias depois da abertura) fecha `LOST`, com `decision.by` `SYSTEM` e `decision.reason` "Prazo de resposta vencido sem Evidencia" (o que a mesa lê no detalhe), `DISPUTE_LOST` no extrato e `dispute.lost` no webhook. Uma Disputa `UNDER_REVIEW` já respondeu e espera a mesa: o prazo não a toca. Para ver a perda sem esperar 7 dias:

```sql
UPDATE disputes SET respond_by = now() WHERE id = 'DISPUTE_ID';
```

Na volta seguinte do job, `GET /api/v1/disputes/DISPUTE_ID` traz `status: "LOST"`. O `smoke:dispute` faz as duas coisas, com o job a cada segundo no `smoke:docker`.

### Checkout hospedado com cartão

A checkout session declara os métodos que o comprador pode escolher em `paymentMethods`, um subconjunto não vazio de `PIX` e `CREDIT_CARD`. Sem ele, a sessão fica só com Pix, como antes. Qualquer outro valor (boleto, débito, lista vazia) é `422` `INVALID_CHECKOUT_PAYMENT_METHODS`. O payment link continua só Pix.

```bash
curl -X POST http://localhost:3000/api/v1/checkout-sessions \
  -H "Authorization: Bearer hk_test_xxx" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: checkout-cartao-$(date +%s)" \
  -d '{"amount":10000,"customerCollectionMode":"GUEST","paymentMethods":["PIX","CREDIT_CARD"]}'
```

A resposta traz `checkoutToken`, `checkoutUrl` e `paymentMethods`. Em `http://localhost:3333/TOKEN` o comprador escolhe entre Pix e cartão (a escolha só aparece com mais de um método), e a tela confere Luhn, Bandeira e validade antes de enviar. O link "Cartões de teste" abre o catálogo acima; no LIVE ele vem com o rótulo "simulado".

O que a tela faz, pela API pública do checkout (sem credencial). O método vai em `paymentMethod` (sem ele, Pix) e o cartão em `card`, no mesmo formato do `POST /payments`. Uma Recusa:

```bash
curl -X POST http://localhost:3000/api/v1/checkout-sessions/TOKEN/fulfill \
  -H "Content-Type: application/json" \
  -d '{"customer":{"name":"Ana Ribeiro"},"paymentMethod":"CREDIT_CARD","card":{"number":"4000000000009995","expMonth":12,"expYear":2030,"cvc":"123","holderName":"ANA RIBEIRO"}}'
```

Volta `200` com `sessionStatus: "OPEN"` e o pagamento da tentativa: `FAILED`, `card` resumido e o código da Recusa em `declineReason`, que a tela traduz ("Saldo insuficiente"). A sessão continua aberta e sem `paymentId`; a tentativa fica gravada como pagamento `FAILED` com `checkoutSessionId` apontando a sessão, e o integrador recebe `payment.failed` dela. Repita com `4242424242424242`: volta `sessionStatus: "COMPLETED"` e o pagamento `CONFIRMED`, sem QR nem `expiresAt`, e o `paymentId` da sessão passa a apontar esse pagamento. Trocar para Pix depois da Recusa é o mesmo fulfill com `"paymentMethod":"PIX"` e sem `card`: o Pix gerado também fecha a sessão.

Cada método da sessão precisa cobrir a própria taxa. Na condição default, uma sessão de R$ 0,30 com Pix e cartão é `400` `INVALID_PAYMENT_AMOUNT`, com `CREDIT_CARD` na mensagem, porque o cartão custaria R$ 0,40; só com Pix ela passa, e o pagamento sai com taxa zero. O cartão cabe a partir de R$ 0,42.

Cartão numa sessão que não aceita cartão (ou Pix numa sessão só de cartão) é `422` `PAYMENT_METHOD_NOT_ACCEPTED`. Formato inválido e número fora do catálogo são os mesmos `422` do `POST /payments` e não gravam tentativa. Um segundo envio numa sessão já fechada devolve o pagamento que a fechou, sem autorizar de novo. Não há limite total de tentativas por sessão, mas o fulfill tem teto de 10 chamadas por minuto por token: a 11ª na janela volta `429` `RATE_LIMIT_EXCEEDED`, e nada é gravado. `pnpm smoke:card` executa esta receita na CI.

### Abrir sessão de dashboard

Algumas rotas só aceitam a sessão do dashboard (cookie JWT), e nunca API key: criar saque, criar estorno e mexer em destino Pix. O login grava os cookies `hockpay_at` e `hockpay_rt` no arquivo indicado por `-c`; os exemplos seguintes reusam esse arquivo com `-b`.

```bash
curl -X POST http://localhost:3000/api/v1/auth/login \
  -c /tmp/hockpay.cookies \
  -H "Content-Type: application/json" \
  -d '{"email":"lojista@hockpay.local","password":"SENHA"}'
```

A sessão vale para a loja e o ambiente correntes do lojista (`currentStoreId`, `currentEnvironment`). Sem loja ainda, crie uma em `POST /api/v1/stores` com o mesmo `-b`/`-c`: a resposta re-emite os cookies já com a loja nova.

### Editar cliente

O cliente é da loja, sem ambiente: a edição vale para TEST e LIVE. Pelo id interno (o `id` do cliente, ou o `customerId` do pagamento) alcança qualquer cliente da loja, inclusive o que nasceu no payment link ou no checkout sem `externalId`. Aceita sessão ou API key. Campo ausente não muda; `null` limpa. Documento e `externalId` não se editam (o pipe responde `400`).

```bash
curl -X PATCH http://localhost:3000/api/v1/customers/id/CUSTOMER_ID \
  -b /tmp/hockpay.cookies \
  -H "Content-Type: application/json" \
  -d '{"email":"novo@exemplo.com","phone":null}'
```

A resposta é o cadastro gravado, com o e-mail novo e sem `phone`. `GET /api/v1/customers/id/CUSTOMER_ID` lê de volta. Pagamentos e recibos já emitidos continuam com o `payerEmail` de antes. O integrador faz o mesmo por `PATCH /api/v1/customers/EXTERNAL_ID`, com o mesmo corpo e o mesmo `null`. E-mail inválido e CEP fora de `00000-000`/`00000000` respondem `400`.

### Criar Payment Link

Aceita sessão ou API key, e exige `Idempotency-Key`.

```bash
curl -X POST http://localhost:3000/api/v1/payment-links \
  -b /tmp/hockpay.cookies \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: link-123" \
  -d '{"amount":2500,"title":"Cobranca avulsa"}'
```

O checkout público abre o token em:

```text
http://localhost:3333/pay/PUBLIC_TOKEN
```

### Criar saque

Saque é **só sessão de dashboard**: com API key a API recusa (`INSUFFICIENT_PERMISSIONS`). Primeiro o destino Pix, que também é só sessão. O titular tem de ser o documento do lojista, e saque só sai para destino verificado -- o que hoje só acontece quando a chave é CPF/CNPJ igual a esse documento. Chave de e-mail, telefone ou aleatória é aceita, mas fica sem verificação e o saque responde `BANK_ACCOUNT_NOT_VERIFIED`.

```bash
curl -X POST http://localhost:3000/api/v1/bank-accounts \
  -b /tmp/hockpay.cookies \
  -H "Content-Type: application/json" \
  -d '{
    "pixKey": "DOCUMENTO_DO_LOJISTA",
    "pixKeyType": "CPF",
    "holderName": "Lojista Demo",
    "holderDocument": "DOCUMENTO_DO_LOJISTA"
  }'
```

Depois o saque, com o `id` devolvido acima e saldo disponível no ambiente da sessão:

```bash
curl -X POST http://localhost:3000/api/v1/withdrawals \
  -b /tmp/hockpay.cookies \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: saque-123" \
  -d '{
    "bankAccountId": "bank_account_id",
    "amount": 10000
  }'
```

### Mesa do operador

O operador é outro principal: cookie, segredo e rotas próprios, todos sob `/api/v1/operator`. Ele não se cadastra pela API; cria-se pela linha de comando, com a senha pedida no terminal (ou lida do stdin):

```bash
pnpm operator:create --email operador@hockpay.local --name "Mesa"
```

Login (os cookies `hockpay_op_at` e `hockpay_op_rt` têm path próprio, então use um arquivo separado do lojista):

```bash
curl -X POST http://localhost:3000/api/v1/operator/auth/login \
  -c /tmp/hockpay-op.cookies \
  -H "Content-Type: application/json" \
  -d '{"email":"operador@hockpay.local","password":"SENHA"}'
```

| Rota                                                             | O que faz                                                                                                                                     |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /operator/me`                                               | Quem está logado.                                                                                                                             |
| `POST /operator/auth/refresh` / `POST /operator/auth/logout`     | Renova e encerra a sessão (o logout revoga pelo operador autenticado).                                                                        |
| `GET /operator/stores?liveStatus=PENDING&limit=&offset=`         | Fila de lojas; sem `liveStatus`, todas.                                                                                                       |
| `POST /operator/stores/:id/live-status`                          | `{"decision":"approve"\|"reject"\|"suspend","reason":"..."}`.                                                                                 |
| `POST /operator/stores/:id/commercial-terms`                     | `{"commercialTerms","reason"}`, com as linhas `PIX` e `CREDIT_CARD` juntas (exemplo abaixo). Vale só para pagamento novo.                     |
| `GET /operator/stores/:id`                                       | Abre a investigação; grava `store.investigated` na trilha.                                                                                    |
| `GET /operator/stores/:id/payments`, `/account`, `/transactions` | Leituras da loja; exigem `?environment=TEST\|LIVE`, sem default.                                                                              |
| `GET /operator/stores/:id/payments/:paymentId/timeline`          | Linha do tempo de um pagamento (também com `environment`).                                                                                    |
| `GET /operator/stores/:id/bank-accounts`                         | Destinos Pix da loja (sem ambiente).                                                                                                          |
| `GET /operator/stores/:id/webhooks`, `/webhooks/logs`            | Configuração (sem secret) e entregas.                                                                                                         |
| `GET /operator/stores/:id/suspicions?limit=&offset=`             | Suspeitas da loja, abertas e resolvidas, mais recente primeiro, com `total`. Sem `environment`. Leitura pura: não grava `store.investigated`. |
| `POST /operator/stores/:id/withdrawals`                          | Saque pela loja: `{"bankAccountId","amount","environment","reason"}` e `Idempotency-Key`.                                                     |
| `POST /operator/stores/:id/refunds`                              | Estorno pela loja: `{"paymentId","amount","environment","reason"}` e `Idempotency-Key`.                                                       |
| `GET /operator/audit-logs?limit=&offset=&operatorId=`            | Trilha append-only.                                                                                                                           |
| `GET /operator/suspicions?limit=&offset=`                        | Suspeitas abertas do motor de risco, mais antiga primeiro, com `total`. Sem `environment`: Suspeita só existe em LIVE. Leitura pura.          |
| `POST /operator/suspicions/:id/decision`                         | `{"verdict":"confirmed"\|"dismissed","reason":"..."}`. Só veredito, definitivo: a segunda decisão é 409. Sem `environment`.                   |
| `GET /operator/disputes?status=&environment=&storeId=`           | Disputas de todas as lojas, mais recente primeiro, com `total`. Filtros opcionais; `status` aceita vários. Leitura pura.                      |
| `GET /operator/disputes/:id`                                     | A Disputa com loja, pagamento, motivo cru, prazo e Evidência. Leitura pura.                                                                   |
| `POST /operator/disputes/:id/decision`                           | `{"outcome":"WON"\|"LOST","environment","reason"}`, só em `UNDER_REVIEW`; grava a linha na trilha.                                            |

Loja nova nasce com a tabela pública da Stripe no Brasil, [preços](https://stripe.com/br/payments/pricing) e [prazos](https://support.stripe.com/questions/brazil-specific-payout-schedule-and-payment-availability), em dezembro de 2026:

| Método | Taxa            | Prazo de liberação | R$ 100,00 deixam                  |
| ------ | --------------- | ------------------ | --------------------------------- |
| Pix    | 1,19%, sem fixa | 2 dias             | taxa de R$ 1,19, líquido R$ 98,81 |
| Cartão | 3,99% + R$ 0,39 | 30 dias            | taxa de R$ 4,38, líquido R$ 95,62 |

A loja que já existia fica com a condição dela até a mesa mudar. A condição comercial vai inteira, com os dois métodos e os três campos de cada um:

```json
{
  "commercialTerms": {
    "PIX": { "feePercent": 2.5, "feeFixed": 50, "releaseDays": 7 },
    "CREDIT_CARD": { "feePercent": 4, "feeFixed": 100, "releaseDays": 14 }
  },
  "reason": "condicao negociada"
}
```

Falta de um método ou de um campo e método desconhecido são `400`. Fora da faixa (0-10%, 0-1000 centavos, 0-90 dias) em qualquer linha é `422` `INVALID_COMMERCIAL_TERMS`.

Toda rota de escrita grava sua linha na trilha na mesma transação da mudança, com o motivo.

### Provocar uma Suspeita de volume

O motor de risco (`docs/adr/0011`) varre o movimento LIVE das lojas aprovadas e levanta uma **Suspeita** quando o valor pago na última hora chega a `max(5 x média horária da loja nos 30 dias anteriores, R$ 5.000)`. Loja sem histórico tem média zero, então o piso de R$ 5.000 vence: 5 Pix de R$ 1.000 bastam. A receita é o que um gateway faz com um pico de volume, vista do lado da mesa -- o lojista não vê nada, e nenhum pagamento é recusado.

1. A loja pede LIVE (`POST /stores/:id/live-request`, ou em Settings) e a mesa aprova (`POST /operator/stores/:id/live-status` com `{"decision":"approve","reason":"..."}`).
2. Com uma key `hk_live_` da loja, crie e confirme 5 pagamentos de R$ 1.000 (10 chamadas, folgado no rate limit de 100 por minuto). Em LIVE quem confirma é o próprio lojista, pelo mesmo `/dev/simulate`:

```bash
for i in 1 2 3 4 5; do
  PAYMENT_ID=$(curl -s -X POST http://localhost:3000/api/v1/payments \
    -H "Authorization: Bearer hk_live_xxx" \
    -H "Content-Type: application/json" \
    -H "Idempotency-Key: suspeita-volume-$i-$(date +%s)" \
    -d "{\"amount\":100000,\"description\":\"Pico $i\",\"customer\":{\"name\":\"Pagador Pico\",\"email\":\"pagador@exemplo.dev\",\"document\":\"52998224725\"}}" \
    | node -pe 'JSON.parse(require("fs").readFileSync(0)).payment.id')
  curl -s -X POST "http://localhost:3000/api/v1/dev/simulate/$PAYMENT_ID/confirm" \
    -H "Authorization: Bearer hk_live_xxx" > /dev/null
done
```

3. Espere uma varredura (em dev `WORKER_CRON_RISK_SWEEP="*/30 * * * * *"`, então até 30 s; o default de produção é 5 min) e abra **Suspeitas** na mesa, ou:

```bash
curl -b /tmp/hockpay-op.cookies http://localhost:3000/api/v1/operator/suspicions
```

A Suspeita traz a evidência congelada: medida `500000`, média da loja `0`, piso e limiar `500000`, referência `FLOOR`, a janela de uma hora e os 5 ids. Enquanto ela estiver aberta, a loja não levanta outra; a próxima detecção só conta pagamentos posteriores a essa janela. O mesmo volume em TEST não levanta nada.

4. Na mesa, **Confirmar** ou **Descartar** a Suspeita, com motivo, ou:

```bash
curl -b /tmp/hockpay-op.cookies -X POST \
  http://localhost:3000/api/v1/operator/suspicions/$SUSPICION_ID/decision \
  -H "Content-Type: application/json" \
  -d '{"verdict":"confirmed","reason":"pico sem historico"}'
```

A trilha ganha `store.suspicion_confirmed` com a loja como alvo, e `after.type` diz o tipo da Suspeita. Confirmar não suspende a loja: se for o caso, suspenda pela Fila, com o próprio motivo. A resolvida sai da lista de abertas e continua no detalhe da loja (link "investigar"), na seção **Suspeitas**, com veredito, motivo, operador e data (`GET /operator/stores/:id/suspicions`). `pnpm smoke:operator` executa esta receita na CI.

Estes 5 Pix não levantam **Valor atípico**: cada um fica abaixo do piso de R$ 3.000 dele. Também não levantam **Transações rápidas**: 5 criados ficam abaixo do piso de 20.

### Provocar uma Suspeita de Valor atípico

O motor também levanta uma Suspeita de **Valor atípico** (`ATYPICAL_AMOUNT`) quando o maior pagamento LIVE pago na última hora chega a `max(10 x ticket médio da loja nos 30 dias anteriores, R$ 3.000)`. O ticket médio é a soma dividida pela quantidade dos pagamentos LIVE pagos nesses 30 dias. Loja sem histórico tem ticket médio zero, então o piso de R$ 3.000 vence: 1 Pix de R$ 3.000 basta. Os tipos são independentes (`docs/adr/0012`): cada um tem a sua Suspeita aberta e o seu corte de janela, e o mesmo pico pode levantar uma de cada.

1. Aprove a loja para LIVE como na receita de volume. Use uma loja sem pagamentos LIVE, para o número sair exato.
2. Com uma key `hk_live_` da loja, crie e confirme 1 pagamento de R$ 3.000 (2 chamadas):

```bash
PAYMENT_ID=$(curl -s -X POST http://localhost:3000/api/v1/payments \
  -H "Authorization: Bearer hk_live_xxx" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: suspeita-valor-atipico-$(date +%s)" \
  -d '{"amount":300000,"description":"Pagamento fora do padrao","customer":{"name":"Pagador Atipico","email":"pagador@exemplo.dev","document":"52998224725"}}' \
  | node -pe 'JSON.parse(require("fs").readFileSync(0)).payment.id')
curl -s -X POST "http://localhost:3000/api/v1/dev/simulate/$PAYMENT_ID/confirm" \
  -H "Authorization: Bearer hk_live_xxx" > /dev/null
```

3. Espere uma varredura e abra **Suspeitas** na mesa (coluna **Tipo**: "Valor atípico"), ou leia `GET /operator/suspicions` como acima.

A Suspeita traz `type` `ATYPICAL_AMOUNT` e a evidência em centavos, como a de volume: medida (o maior pagamento da janela) e limiar `300000`, média da loja (o ticket médio, arredondado para baixo) `0`, piso `300000`, referência `FLOOR` e o id do pagamento. A evidência traz todos os pagamentos da janela a partir do limiar, não só o maior. Só conta pagamento pago: uma cobrança grande criada e nunca paga não levanta nada. R$ 3.000 fica abaixo do piso do volume (R$ 5.000), então esta receita não levanta Volume. O mesmo Pix em TEST não levanta nada.

4. Decida pela mesma rota da receita de volume, com motivo. Descartar grava `store.suspicion_dismissed` com `after.type` `ATYPICAL_AMOUNT`. `pnpm smoke:operator` executa esta receita na CI.

### Provocar uma Suspeita de Transações rápidas

O motor também levanta uma Suspeita de **Transações rápidas** (`RAPID_PAYMENTS`) quando a quantidade de pagamentos LIVE criados nos últimos 10 minutos chega a `max(5 x média da loja por 10 min, 20)`. Conta pagamento criado em qualquer status (pendente, pago, expirado ou falho), por `createdAt`: muitas cobranças em pouco tempo, que nunca são pagas, são justamente o que esta regra procura. A média da loja é a quantidade criada nos 30 dias antes da janela dividida por 4.320 (os períodos de 10 min de 30 dias). Loja sem histórico tem média zero, então o piso de 20 vence: 20 Pix criados bastam, sem confirmar nenhum.

> **A evidência vem em centésimos de pagamento, não em centavos** (`docs/adr/0012`). A linha inteira está nessa unidade: medida `2000` são 20 pagamentos, piso `2000` são 20, e uma média de 0,69 pagamento por 10 min vem como `69`. Leia o `curl` dividindo por 100; não é R$ 20,00 nem R$ 0,69. A mesa já mostra em pagamentos ("20 pagamentos", "0,69 por 10 min").

1. Aprove a loja para LIVE como na receita de volume. Use uma loja sem pagamentos LIVE, para o número sair exato.
2. Com uma key `hk_live_` da loja, crie 20 pagamentos e não confirme nenhum (20 chamadas, dentro do rate limit de 100 por minuto):

```bash
for i in $(seq 1 20); do
  curl -s -X POST http://localhost:3000/api/v1/payments \
    -H "Authorization: Bearer hk_live_xxx" \
    -H "Content-Type: application/json" \
    -H "Idempotency-Key: suspeita-rapidas-$i-$(date +%s)" \
    -d '{"amount":1000,"description":"Rajada de cobrancas","customer":{"name":"Pagador Rapido","email":"pagador@exemplo.dev","document":"52998224725"}}' \
    > /dev/null
done
```

3. Em até 10 minutos, espere uma varredura e abra **Suspeitas** na mesa (coluna **Tipo**: "Transações rápidas"), ou leia `GET /operator/suspicions` como acima.

A Suspeita traz `type` `RAPID_PAYMENTS` e a evidência em centésimos de pagamento: medida e limiar `2000`, média da loja `0`, piso `2000`, referência `FLOOR`, a janela de 10 minutos e os 20 ids. Os 20 Pix não são pagos, então esta receita não levanta Volume nem Valor atípico. Os mesmos 20 Pix em TEST não levantam nada.

4. Decida pela mesma rota da receita de volume, com motivo; a trilha grava `after.type` `RAPID_PAYMENTS`. `pnpm smoke:operator` executa esta receita na CI.

### Provocar uma Suspeita de Taxa de Recusa

O motor também levanta uma Suspeita de **Taxa de Recusa** (`DECLINE_RATE`), o teste de cartão: muitas Recusas numa janela curta, poucos aprovados. A medida é a parte das tentativas de cartão LIVE da última hora que foi recusada, contra `max(2 x taxa de Recusa da loja nos 30 dias anteriores, 50%)`. Tentativa é todo cartão LIVE criado na janela, aprovado ou recusado, pela API ou pelo checkout; Recusa é o cartão em `FAILED`, de qualquer motivo. Pix falho ou expirado não conta. Com menos de 10 tentativas na janela nada é levantado, qualquer que seja a taxa; com menos de 10 na história, a taxa da loja vale zero e o piso de 50% vence (`docs/adr/0014`). Uma loja que vive acima de 50% de Recusa tem limiar acima de 100% e nunca levanta este tipo.

> **A evidência vem em pontos-base** (`docs/adr/0014`). A linha inteira está nessa unidade: medida `7000` são 70%, piso `5000` são 50%. O `sampleSize` diz de quantas tentativas a medida saiu; além deste tipo, só o Índice de Disputa o preenche (nos outros vem `null`). A mesa já mostra "70% (7 de 10 tentativas)".

1. Aprove a loja para LIVE como na receita de volume. Use uma loja sem cartões LIVE, para o número sair exato.
2. Com uma key `hk_live_` da loja, faça 10 cartões de R$ 100 com os [Cartões de teste](#cobrar-com-cartão-de-crédito): 7 que recusam e 3 que aprovam (10 chamadas). O cartão é decidido na hora, não há nada para confirmar:

```bash
for NUMBER in 4000000000009995 4000000000009979 4000000000000127 4000000000000069 4000000000000002 \
  4000000000009995 4000000000009979 4242424242424242 5555555555554444 4242424242424242; do
  curl -s -X POST http://localhost:3000/api/v1/payments \
    -H "Authorization: Bearer hk_live_xxx" \
    -H "Content-Type: application/json" \
    -H "Idempotency-Key: suspeita-recusa-$NUMBER-$RANDOM" \
    -d "{\"amount\":10000,\"paymentMethod\":\"CREDIT_CARD\",\"card\":{\"number\":\"$NUMBER\",\"expMonth\":12,\"expYear\":2030,\"cvc\":\"123\",\"holderName\":\"ANA RIBEIRO\"},\"customer\":{\"name\":\"Ana Ribeiro\"}}" \
    | node -pe 'const p = JSON.parse(require("fs").readFileSync(0)).payment; `${p.status} ${p.failedReason ?? ""}`'
done
```

3. Espere uma varredura e abra **Suspeitas** na mesa (coluna **Tipo**: "Taxa de Recusa"), ou leia `GET /operator/suspicions` como acima.

A Suspeita traz `type` `DECLINE_RATE` e a evidência em pontos-base: medida `7000`, média da loja `0`, piso e limiar `5000`, referência `FLOOR`, `sampleSize` `10`, a janela de uma hora e os ids das 7 Recusas. Cada uma aparece nos pagamentos LIVE da loja no detalhe, com o método, o final do cartão e o código do motivo. Os 3 aprovados somam R$ 300 e os 10 cartões ficam abaixo do piso de 20 das Transações rápidas, então esta receita não levanta Volume, Valor atípico nem Transações rápidas. Os mesmos 10 cartões em TEST não levantam nada, e 9 cartões LIVE todos recusados também não: falta uma tentativa para a amostra, e um Pix falho ao lado não a completa.

4. Decida pela mesma rota da receita de volume, com motivo; a trilha grava `after.type` `DECLINE_RATE`. `pnpm smoke:operator` executa esta receita na CI.

### Provocar uma Suspeita de Índice de Disputa

O motor também levanta uma Suspeita de **Índice de Disputa** (`DISPUTE_RATE`), a loja contestada demais: as Disputas LIVE abertas nos últimos 30 dias, em qualquer status, divididas pelos cartões LIVE aprovados nos mesmos 30 dias. Dispara em 1,5%, com ao menos 3 Disputas, qualquer que seja a média da loja (`docs/adr/0017`).

> **A evidência vem em pontos-base**, como na Taxa de Recusa: medida `10000` são 100%, piso e limiar `150` são 1,5%. O `sampleSize` são os cartões aprovados. A mesa já mostra "100% (3 Disputas para 3 cartões aprovados em 30 dias)".

1. Aprove a loja para LIVE como na receita de volume. Use uma loja sem cartões LIVE, para o número sair exato.
2. Com uma key `hk_live_` da loja, faça 3 cartões de R$ 100 com o Cartão de teste `4000000000000259`, que aprova e é contestado 2 minutos depois:

```bash
for i in 1 2 3; do
  curl -s -X POST http://localhost:3000/api/v1/payments \
    -H "Authorization: Bearer hk_live_xxx" \
    -H "Content-Type: application/json" \
    -H "Idempotency-Key: suspeita-disputa-$i-$(date +%s)" \
    -d '{"amount":10000,"paymentMethod":"CREDIT_CARD","card":{"number":"4000000000000259","expMonth":12,"expYear":2030,"cvc":"123","holderName":"ANA RIBEIRO"},"customer":{"name":"Ana Ribeiro"}}' \
    | node -pe 'const p = JSON.parse(require("fs").readFileSync(0)).payment; `${p.id} ${p.status}`'
done
```

3. Espere uns 2 minutos, até o `DisputeJob` abrir as 3 Disputas, ou volte o marcador no banco como em [Disputa pelo Cartão de teste e pelo prazo](#disputa-pelo-cartão-de-teste-e-pelo-prazo). A simulação `simulate/dispute` não serve aqui: ela só vale em TEST.
4. Espere uma varredura e abra **Suspeitas** na mesa (coluna **Tipo**: "Índice de Disputa"), ou leia `GET /operator/suspicions` como acima.

A Suspeita traz `type` `DISPUTE_RATE`: medida `10000`, média da loja `0`, piso e limiar `150`, referência `FLOOR`, `sampleSize` `3`, a janela de 30 dias e os ids dos 3 pagamentos disputados. Os 3 cartões somam R$ 300, então esta receita não levanta os outros tipos. Com 2 cartões contestados nada é levantado, e em TEST também não.

5. Decida pela mesma rota da receita de volume, com motivo; a trilha grava `after.type` `DISPUTE_RATE`. Depois da decisão as mesmas 3 Disputas não levantam outra: só contam as abertas desde então, sobre os cartões aprovados nos 30 dias inteiros. `pnpm smoke:dispute` executa esta receita na CI.

## CI

O que o workflow `.github/workflows/ci.yml` roda, job por job, está em [CURRENT_STATE.md, seção "CI e Smokes"](CURRENT_STATE.md#ci-e-smokes). Uma fonte só: a cópia que morava aqui envelheceu sem ninguém notar.

### Liberação e data prevista

Cada pagamento grava ao nascer o Prazo de liberação que a loja tem naquele momento para o método dele (`payments.release_days`, interno) e, na confirmação, a data prevista da Liberação, `expectedReleaseAt` (`docs/adr/0016`). A conta é em dias corridos no calendário de Brasília, qualquer que seja o fuso do servidor: a virada do dia, tantos dias depois da confirmação quanto o prazo mandar; com 0 dias, a própria confirmação.

| Confirmado em (Brasília) | Prazo   | `expectedReleaseAt` (Brasília)         | Em UTC, como a API devolve |
| ------------------------ | ------- | -------------------------------------- | -------------------------- |
| seg 28/12 10:00          | 0 dias  | seg 28/12 10:00, a própria confirmação | `2026-12-28T13:00:00.000Z` |
| seg 28/12 10:00          | 1 dia   | ter 29/12 00:00                        | `2026-12-29T03:00:00.000Z` |
| seg 28/12 23:30          | 1 dia   | ter 29/12 00:00                        | `2026-12-29T03:00:00.000Z` |
| seg 28/12 10:00          | 2 dias  | qua 30/12 00:00                        | `2026-12-30T03:00:00.000Z` |
| seg 28/12 10:00          | 30 dias | qua 27/01 00:00                        | `2027-01-27T03:00:00.000Z` |

O campo aparece onde `releasedAt` aparece para a loja e para a mesa, e nos eventos `payment.*`; fica ausente até a confirmação, e nos pagamentos que já tinham sido liberados antes de ele existir. A data não muda com a condição da loja, com estorno parcial nem com Disputa. `releasedAt` continua dizendo quando o dinheiro liberou de fato.

A próxima Liberação sai junto do saldo, em `nextRelease`: `GET /accounts/me` (sessão ou API key) a devolve ao lado de `account`, e a Visão geral (`GET /dashboard/overview`), dentro de `balance`, a mesma qualquer que seja o período.

```json
{ "account": { "pending": 19762 }, "nextRelease": { "at": "2026-12-30T03:00:00.000Z", "amount": 9881 } }
```

- `at` é a data prevista mais próxima entre os pagamentos `CONFIRMED` da loja no ambiente de quem chama. Pode já ter vencido, enquanto espera a próxima execução do job.
- `amount`, em centavos, soma o líquido dos que caem no mesmo dia de Brasília, o mesmo que o job vai liberar: sem o que já foi estornado, com a taxa devolvida em cada estorno. Uma data vencida conta como hoje, então as vencidas somam com as de hoje.
- Sem nada a receber, `nextRelease` é `null`.

"A receber", em Saldo e na Visão geral, mostra "R$ 98,81 em 30/12", ou "R$ 98,81 hoje" quando a data é de hoje ou já venceu, no fuso de Brasília.

O `SettlementJob` do worker libera, por store ativa, os payments `CONFIRMED` com `expectedReleaseAt` vencido em ordem `(expectedReleaseAt, id)`, em lotes de 100 com cursor, até esvaziar o backlog elegível. Payments cuja liberação falha não travam os seguintes e voltam na execução seguinte. Teto de 50 lotes por store por execução, com aviso no log quando atingido. Ele roda a cada 15 minutos por padrão, então um pagamento cai em até 15 minutos depois da data. **Um `.env` antigo, com `WORKER_CRON_SETTLEMENT="0 0 * * *"`, continua com uma execução por dia, na meia-noite do servidor, até ser trocado à mão** por `"*/15 * * * *"`.

Para ver a Liberação automática sem esperar dias: com a sessão de operador, ponha `releaseDays` em `0` na linha `PIX` da condição da loja (a chamada leva as duas linhas), crie e confirme um Pix novo e espere a próxima execução do job. Um pagamento que já existia, mesmo `PENDING`, mantém o prazo com que nasceu, e um cartão segue o prazo da linha dele. Para liberar na hora em TEST, sem olhar a data, use `/dev/simulate/PAYMENT_ID/release`. `pnpm smoke:operator` executa esta receita na CI.

### Expiração

Expiração tem fallback dual: fila BullMQ após create e cron que varre pendentes expirados. Ler um pagamento `PENDING` vencido (`GET /payments/:id` ou o pagamento do histórico do cliente) também o expira, pelo mesmo caminho do job, com a linha travada, e emite `payment.expired`; as listas não expiram nada (ver [CURRENT_STATE.md, "Expiração"](CURRENT_STATE.md#expiracao)).

## Troubleshooting

| Sintoma                                       | Verificação                                                                                                                                                             |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health/live` falha                      | API fora do ar ou porta errada.                                                                                                                                         |
| `GET /health/ready` falha                     | Banco indisponível, migrations pendentes ou `DATABASE_URL` incorreta.                                                                                                   |
| Payment cria mas webhook não chega            | Worker fora do ar ou Redis diferente entre API e worker.                                                                                                                |
| Jobs não processam                            | Conferir `REDIS_HOST`, `REDIS_PORT` e cron envs do worker.                                                                                                              |
| `smoke:docker` falha antes de subir           | Alguma porta reservada já está ocupada.                                                                                                                                 |
| `401` em endpoints de dashboard               | Fazer login com cookie jar (`curl -c/-b`) ou usar a sessão do app web.                                                                                                  |
| `401` em endpoints de integração              | Conferir API key `hk_test_...`/`hk_live_...` e ambiente.                                                                                                                |
| Saque não pode ser criado                     | Conferir saldo `available`, bank account verificada, limites e `Idempotency-Key`.                                                                                       |
| `429` no `fulfill` do checkout                | Teto de 10 chamadas por minuto por token de sessão (`THROTTLE_PUBLIC_MUTATION_LIMIT`), além do teto global por IP; esperar a janela (`THROTTLE_TTL_MS`).                |
| Achar a entrega de um evento no log do worker | O log da entrega (`warn` na falha, `debug` no sucesso) traz `outboxEventId` (o evento) e `deliveryIds` (o `X-Hockpay-Webhook-Id` de cada destino, o id do webhook log). |

## Critérios de Aceite Local

- Store criada pela API tem account.
- `smoke:p0` entrega webhook confirmado.
- `smoke:payment-link` valida PixCharge paga após tentativa final.
- `smoke:withdrawals` valida reserva, envio, reversão e dashboard links.
- Dashboard permite investigar payment, receipt, webhook, financials e withdrawal sem abrir o banco.
