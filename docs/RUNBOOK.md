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

O compose publica Postgres e Redis so em `127.0.0.1` (a senha padrao esta versionada e o Redis nao tem senha). Se a porta ja estiver ocupada na sua maquina (ex.: outro Postgres em `127.0.0.1:5432`), troque com `HOCKPAY_POSTGRES_PORT=127.0.0.1:55432` ou `HOCKPAY_REDIS_PORT=127.0.0.1:56379` no `docker compose up` e ajuste `DATABASE_URL`/`REDIS_URL` no `.env`. Confira quem escuta antes com `lsof -nP -iTCP:5432 -sTCP:LISTEN`: um servico local na mesma porta captura `localhost` sem aviso.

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
| `OPERATOR_JWT_SECRET`            | Assinatura de JWT do operador; a API nao sobe sem ele e nao cai no `JWT_SECRET`                                                       | placeholder forte local, diferente do `JWT_SECRET`                               |
| `ENCRYPTION_KEY`                 | Chave hex de 32 bytes para segredos sensíveis                                                                                         | 64 caracteres hex placeholder                                                    |
| `REDIS_URL`                      | Redis operacional de API, worker, throttling, idempotência/cache e BullMQ                                                             | `redis://localhost:6379`                                                         |
| `REDIS_HOST` / `REDIS_PORT`      | Forma alternativa para o mesmo Redis operacional                                                                                      | `localhost` / `6379`                                                             |
| `THROTTLE_LIMIT`                 | Requisicoes por IP em cada janela; nos GET publicos do checkout, por token da URL                                                     | `100`                                                                            |
| `THROTTLE_TTL_MS`                | Tamanho da janela do rate limit da API, em ms                                                                                         | `60000`                                                                          |
| `THROTTLE_LOGIN_LIMIT`           | Tentativas de `POST /auth/login` e `POST /operator/auth/login` por IP na mesma janela                                                 | `5`                                                                              |
| `THROTTLE_PUBLIC_MUTATION_LIMIT` | Mutacoes publicas na mesma janela: pay/fail publico do link por IP, `fulfill` do checkout por token (alem do `THROTTLE_LIMIT` por IP) | `10`                                                                             |

> `NODE_ENV` nao e cosmetico no worker: fora de `development`/`dev`/`local`/`test` a politica de URL recusa todo destino HTTP, inclusive `127.0.0.1`. Um worker sem `NODE_ENV` entrega zero webhook em dev, e a falha aparece so no `last_error` do `webhook_logs`.

API e worker aceitam `REDIS_URL` somente, `REDIS_HOST`/`REDIS_PORT` somente, ou os dois formatos quando apontam para o mesmo host e porta. Se `REDIS_URL` divergir de `REDIS_HOST`/`REDIS_PORT`, o processo falha no startup com erro de configuracao para evitar API, worker e filas em Redis diferentes.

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
| `WORKER_CRON_SETTLEMENT`                   | Liberacao simulada, pela data prevista de cada pagamento; em dev, `*/30 * * * * *`                   | `*/15 * * * *`                                   |
| `WORKER_CRON_WITHDRAWAL_PROCESSING`        | Processamento de saques simulados                                                                    | `*/15 * * * * *`                                 |
| `WORKER_CRON_CLEANUP_LOGS`                 | Limpeza de logs                                                                                      | `0 3 * * *`                                      |
| `WORKER_CRON_CLEANUP_IDEMPOTENCY_KEYS`     | Limpeza de chaves idempotentes                                                                       | `0 4 * * *`                                      |
| `WORKER_CRON_RISK_SWEEP`                   | Varredura do motor de risco (Suspeitas de cada tipo); em dev, `*/30 * * * * *`                       | `*/5 * * * *`                                    |
| `WORKER_CRON_DISPUTES`                     | Relogio da Disputa (abre as agendadas, perde as vencidas); em dev, `*/10 * * * * *`                  | `* * * * *`                                      |
| `WORKER_CRON_LOCK_TTL_MS`                  | TTL do lock distribuído                                                                              | `300000`                                         |
| `WEBHOOK_DELIVERY_CONCURRENCY`             | Entregas de webhook em paralelo por worker                                                           | `5`                                              |
| `WEBHOOK_CIRCUIT_FAILURE_THRESHOLD`        | Falhas de transporte seguidas antes de abrir o circuito de um destino                                | `5`                                              |
| `WEBHOOK_CIRCUIT_OPEN_MS`                  | Quanto tempo o destino fica aberto antes de nova tentativa                                           | `60000`                                          |
| `WEBHOOK_DELIVERY_TIMEOUT_MS`              | Timeout de cada entrega de webhook. E ele que define quanto tempo um destino pendurado ocupa um slot | `30000`                                          |
| `WITHDRAWAL_SIMULATOR_FORCE_FAILURE`       | Força falha técnica de saque quando `true`                                                           | `false`                                          |

Health do worker:

```bash
curl http://localhost:3001/health/live
curl http://localhost:3001/health/ready
```

`/health/live` confirma processo vivo. `/health/ready` consulta PostgreSQL via Prisma e Redis usado por BullMQ; em falha retorna `503` identificando `database` ou `redis`.

### Checkout

Lidas de `apps/checkout/.env.local` (modelo em `apps/checkout/.env.example`), nao do `.env` da raiz.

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

Nenhum processo le estas variaveis do `.env` da raiz: exporte no shell antes de rodar (ex.: `HOCKPAY_SMOKE_SUITE=p0 pnpm run smoke:docker`). Os smokes que abrem `PrismaClient` sozinhos (`smoke:idempotency*`, `smoke:db-concurrency`, `dlq`) carregam o `.env` da raiz se existir, sem sobrescrever o que ja esta no ambiente.

| Variável                                                                                                           | Uso                                                                                                             | Default local                                                 |
| ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `HOCKPAY_API_URL`                                                                                                  | Base completa da API usada por smokes, incluindo `/api/v1`                                                      | `http://localhost:3000/api/v1`                                |
| `HOCKPAY_CHECKOUT_URL`                                                                                             | Base do checkout nos smokes de Payment Link/studycase/system                                                    | `http://localhost:3333`                                       |
| `HOCKPAY_WEB_URL` / `HOCKPAY_DASHBOARD_URL`                                                                        | Base do dashboard em validações visuais/links                                                                   | `http://localhost:4200`                                       |
| `HOCKPAY_STUDYCASE_DEMO_URL`                                                                                       | URL da demo Media Kit                                                                                           | `http://localhost:3005`                                       |
| `HOCKPAY_STUDYCASE_DEMO_PORT`                                                                                      | Porta para iniciar a demo no smoke                                                                              | `3005`                                                        |
| `HOCKPAY_STUDYCASE_START_DEMO`                                                                                     | Use `false` para nao iniciar a demo automaticamente                                                             | inicia por default                                            |
| `HOCKPAY_SMOKE_SUITE`                                                                                              | Lista de suites do `smoke:docker`, separada por virgulas                                                        | `p0,payment-link,p3,studycase,system,withdrawals`             |
| `HOCKPAY_SMOKE_API_PORT`                                                                                           | Porta local da API iniciada pelo runner Docker                                                                  | `3000`                                                        |
| `HOCKPAY_SMOKE_WORKER_PORT`                                                                                        | Porta local do worker iniciado pelo runner Docker                                                               | `3001`                                                        |
| `HOCKPAY_SMOKE_CHECKOUT_PORT`                                                                                      | Porta local do checkout iniciado pelo runner Docker                                                             | `3333`                                                        |
| `HOCKPAY_SMOKE_STUDYCASE_PORT`                                                                                     | Porta local da demo studycase iniciada pelo runner Docker                                                       | `3005`                                                        |
| `HOCKPAY_SMOKE_WEBHOOK_PORT`                                                                                       | Porta do receiver local de webhook nos smokes `p0`, `p3` e `system`                                             | `3999`                                                        |
| `HOCKPAY_SMOKE_HEALTH_TIMEOUT_MS`                                                                                  | Timeout do runner para Postgres, Redis e health checks HTTP da API/worker                                       | `90000`                                                       |
| `HOCKPAY_SMOKE_HTTP_REQUEST_TIMEOUT_MS`                                                                            | Timeout por tentativa de health check HTTP no runner                                                            | `5000`                                                        |
| `HOCKPAY_SMOKE_ARTIFACT_DIR`                                                                                       | Diretório para diagnosticos quando `smoke:docker` falha                                                         | `artifacts/smoke`                                             |
| `HOCKPAY_SMOKE_TIMEOUT_MS`                                                                                         | Timeout repassado aos scripts filhos; exporte `180000` para a suite default completa porque ela inclui `system` | fallback interno por script, de 30 s a 60 s                   |
| `HOCKPAY_SMOKE_POSTGRES_USER`                                                                                      | Usuario do Postgres de smoke Docker                                                                             | `hockpay`                                                     |
| `HOCKPAY_SMOKE_POSTGRES_PASSWORD`                                                                                  | Senha do Postgres de smoke Docker; se ausente, o runner gera uma senha temporaria                               | obrigatório no compose, gerado pelo runner quando ausente     |
| `HOCKPAY_SMOKE_POSTGRES_DB`                                                                                        | Banco do Postgres de smoke Docker                                                                               | `hockpay_smoke`                                               |
| `HOCKPAY_SMOKE_MIGRATE_MODE`                                                                                       | Modo de migration do runner: `deploy` usa `db:deploy`, `dev` usa `db:migrate`                                   | `deploy`                                                      |
| `HOCKPAY_SMOKE_CLEAN_VOLUMES`                                                                                      | Use `true` para recriar volumes Docker antes da execucao                                                        | `false`; tambem limpa quando a senha foi gerada               |
| `HOCKPAY_SMOKE_KEEP_ALIVE`                                                                                         | Use `true` para manter processos e containers vivos apos os smokes                                              | `false`                                                       |
| `HOCKPAY_SMOKE_CUSTOMERS` / `HOCKPAY_SMOKE_PAYMENTS` / `HOCKPAY_SMOKE_PAYMENT_LINKS` / `HOCKPAY_SMOKE_CONCURRENCY` | Volume e paralelismo do smoke `system`                                                                          | `50` / `200` / `30` / `8`                                     |
| `HOCKPAY_SMOKE_IDEMPOTENCY_CONCURRENCY`                                                                            | Concorrencia do smoke `idempotency`                                                                             | `6`                                                           |
| `HOCKPAY_SMOKE_REDIS_CONTAINER`                                                                                    | Container Redis que o smoke `idempotency-redis-unavailable` para e reinicia                                     | `hockpay-smoke-redis`                                         |
| `HOCKPAY_SMOKE_DISCORD_WEBHOOK_URL`                                                                                | Webhook real opcional para validar entrega externa de alerta Discord no smoke `system`                          | vazio; sem valor, usa destino fake e nao entrega externamente |

`HOCKPAY_SMOKE_GENERATED_POSTGRES_PASSWORD` e um marcador interno do runner quando ele gera a senha temporaria do Postgres. Nao adicione essa variavel ao `.env.example`.

## Smoke Docker Local

```bash
pnpm run smoke:docker
```

Esse runner sobe Postgres e Redis em Docker usando `infrastructure/docker/docker-compose.smoke.yml` (em `127.0.0.1:15432` e `127.0.0.1:16379`), aplica migrations e inicia API, worker e checkout como processos Node no host. Ele confere so as portas que a suite escolhida usa: infra e API para as suites api-only; mais worker e receiver de webhook (`3001`, `3999`) para `webhook-isolation`; e tudo (`3333` do checkout e `3005` da demo inclusive) para as demais.

Antes de executar suites que dependem do worker, o runner aguarda `http://localhost:3001/health/live` e `http://localhost:3001/health/ready`. Suites API-only (`idempotency`, `idempotency-redis-unavailable`, `db-concurrency`) continuam subindo apenas API, Postgres e Redis. Em falha, o runner grava diagnosticos em `artifacts/smoke` por default, incluindo `docker-compose-ps.txt`, logs dos containers de Postgres/Redis e `failure.txt`.

Suite default real:

```text
p0,payment-link,p3,studycase,system,withdrawals
```

Opcoes uteis:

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

Suites suportadas por `HOCKPAY_SMOKE_SUITE`: `p0`, `payment-link`, `p3`, `studycase`, `system`, `withdrawals`, `idempotency`, `idempotency-redis-unavailable`, `db-concurrency`, `environment`, `webhook-isolation`, `operator`, `card` e `dispute`. Quando a suite contem apenas `idempotency`, `idempotency-redis-unavailable`, `db-concurrency` e/ou `environment`, o runner sobe somente API, Postgres e Redis; com `webhook-isolation`, `operator`, `card` ou `dispute` (e no maximo essas), sobe tambem o worker, mas nao o checkout.

## Smokes

| Script                                         | Valida                                                                                                                                                                                                                                                                                                                                                           |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm run smoke:p0`                            | Merchant/store/API key, pagamento direto, confirmacao TEST, webhook entregue pelo worker, e o lojista editando pelo id o cliente sem `externalId` que o pagamento criou (troca o e-mail, limpa o telefone com `null`) sem mudar o pagador do pagamento.                                                                                                          |
| `pnpm run smoke:payment-link`                  | Criacao de Payment Link, abertura, tentativa falha, tentativa paga e estado da `PixCharge`.                                                                                                                                                                                                                                                                      |
| `pnpm run smoke:webhook-isolation`             | Um destino pendurado com 50 eventos na fila nao atrasa a entrega de outra loja; o circuito do destino travado abre. Precisa de worker.                                                                                                                                                                                                                           |
| `pnpm run smoke:card`                          | Cartao pela API: cada Cartao de teste, o vencido, os 422, o replay, as 409 e o `release`, o saldo, o estorno, o checkout pela API (Recusa que deixa a sessao aberta, aprovado que a fecha), os webhooks sem numero nem CVV, LIVE aprovado e nao aprovado e o Valor atipico. Precisa de worker.                                                                   |
| `pnpm run smoke:dispute`                       | Disputa: abertura simulada (valor, tarifa, negativo, bloqueado), as 409, a Evidencia com replay, ganho e perda, estorno apos cada desfecho, o saque recusado e `NEGATIVE_COMPENSATED`, os webhooks `dispute.*`, a decisao da mesa e a recusa de decidir `OPEN`, o isolamento TEST/LIVE, o `DisputeJob` (cartao `4000000000000259`, o prazo) e a Suspeita de Indice de Disputa. Precisa de worker. |
| `pnpm run smoke:operator`                      | Mesa do operador contra a API e o banco reais: fronteira de autenticacao, habilitacao LIVE, condicao comercial, Liberacao automatica pela data prevista, leituras de investigacao, saque e estorno pela loja, trilha e as receitas de Suspeita, menos a de Indice de Disputa (`smoke:dispute`). Precisa de worker. |
| `pnpm run smoke:environment`                   | Seletor TEST/LIVE: troca, persistencia, leituras e escritas no ledger da sessao e a fronteira entre ambientes.                                                                                                                                                                                                                                                   |
| `pnpm run smoke:p3:visual`                     | Dados para dashboard: payments em estados principais, receipt, timeline e financials.                                                                                                                                                                                                                                                                            |
| `pnpm run smoke:studycase:mediakit`            | Demo integrada com checkout hospedado, webhook assinado e estado final renderizavel.                                                                                                                                                                                                                                                                             |
| `pnpm run smoke:system`                        | Volume leve cobrindo APIs principais, Payment Links, alerts, bank accounts e withdrawals.                                                                                                                                                                                                                                                                        |
| `pnpm run smoke:withdrawals`                   | Fluxo E2E de saques, bank accounts, saldo, ledger, listagem, detalhe e dashboard links.                                                                                                                                                                                                                                                                          |
| `pnpm run smoke:idempotency`                   | Concorrencia de idempotency keys com Redis disponivel.                                                                                                                                                                                                                                                                                                           |
| `pnpm run smoke:idempotency-redis-unavailable` | Degradacao de idempotencia quando o container Redis fica indisponivel e volta.                                                                                                                                                                                                                                                                                   |
| `pnpm run smoke:db-concurrency`                | Concorrencia de saldo, ledger e withdrawals apoiada pelo banco.                                                                                                                                                                                                                                                                                                  |
| `pnpm run smoke:docker`                        | Orquestra infra Docker local e smokes sequenciais.                                                                                                                                                                                                                                                                                                               |

## Smoke de Withdrawals

Com PostgreSQL, Redis e API rodando:

```bash
pnpm run smoke:withdrawals
```

O smoke cria merchant, store, API key TEST, conta Pix verificada, pagamento de funding, release para saldo disponivel e dois saques. Ele valida:

- `POST /api/v1/withdrawals` com `Idempotency-Key`.
- listagem, filtros, summary e detalhe.
- `POST /api/v1/dev/withdrawals/:id/complete`.
- `POST /api/v1/dev/withdrawals/:id/fail`.
- ledger com `WITHDRAWAL_RESERVED`, `WITHDRAWAL_SENT` e `WITHDRAWAL_REVERSED`.
- protecao contra remocao de bank account com saques vinculados.
- links para `/dashboard/withdrawals`, detalhe do saque e `/dashboard/financials`.

Para evitar que o worker complete saques antes das assertions manuais, o runner Docker-backed usa cron raro para `WORKER_CRON_WITHDRAWAL_PROCESSING`. Em execucoes manuais, use:

```bash
WORKER_CRON_WITHDRAWAL_PROCESSING="0 0 0 1 1 *" pnpm --filter @hockpay/worker dev
```

O runner tambem acelera `WORKER_CRON_OUTBOX_DISPATCHER` para `* * * * * *`. O dispatcher default claim 50 eventos a cada 10 segundos — 300 por minuto — e o smoke `system` gera quase 500 webhooks que ele espera ver entregues em 60 segundos. Sem a aceleracao, a espera acaba antes de o outbox escoar. Ambas as variaveis continuam respeitando o valor do ambiente quando ele ja existe.

## Fluxos Manuais Uteis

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

### Cobrar com cartao de credito

Cartao de credito a vista, com captura automatica, em TEST e em LIVE para loja aprovada (`docs/adr/0013`). A resposta do `POST /payments` ja traz o resultado da autorizacao: aprovado volta `201` `CONFIRMED` com `paidAt`, recusado volta `201` `FAILED` com o motivo da Recusa em `failedReason` e o instante em `failedAt`. Nao ha QR code, copia-e-cola nem `expiresAt`, e os eventos sao os do Pix: `payment.confirmed` ou `payment.failed`.

Quem decide o resultado e o **Cartao de teste**. O catalogo e publico, fechado e o mesmo em TEST e em LIVE, porque LIVE tambem e simulado:

| Numero             | Bandeira   | Resultado                       |
| ------------------ | ---------- | ------------------------------- |
| `4242424242424242` | Visa       | aprova                          |
| `5555555555554444` | Mastercard | aprova                          |
| `4000000000000259` | Visa       | aprova e e contestado em 2 min  |
| `4000000000009995` | Visa       | recusa com `insufficient_funds` |
| `4000000000009979` | Visa       | recusa com `stolen_card`        |
| `4000000000000127` | Visa       | recusa com `incorrect_cvc`      |
| `4000000000000069` | Visa       | recusa com `expired_card`       |
| `4000000000000002` | Visa       | recusa com `generic_decline`    |

A ordem das checagens e o contrato:

1. Formato: so `number`, `expMonth`, `expYear`, `cvc` e `holderName` (um `cvv` ou qualquer outro campo a mais e recusado), numero que passa no Luhn, `expMonth` de 1 a 12, `expYear` com 2 ou 4 digitos (`30` vira `2030`), `cvc` em texto com 3 digitos e `holderName` nao vazio. Se falhar, e `422` `INVALID_CARD`, e nenhum pagamento e criado.
2. Numero fora do catalogo, mesmo valido no Luhn: `422` `UNKNOWN_TEST_CARD` ("use um Cartao de teste"). E a guarda de que nenhum cartao de verdade entra no simulador.
3. Validade no passado (vale ate o fim do mes): recusa com `expired_card`, qualquer que seja o numero.
4. O resultado do catalogo.

Do cartao o Hockpay guarda e devolve so a Bandeira, os 4 ultimos digitos e a validade, em `card: { brand, last4, expMonth, expYear }`. O numero inteiro e o CVV nunca sao gravados, logados nem devolvidos. Boleto e debito continuam `422` `UNSUPPORTED_PAYMENT_METHOD`.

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

O liquido entra no saldo a liberar com a taxa da linha do cartao na condicao comercial da loja e e liberado na data prevista (`expectedReleaseAt`, que a resposta ja traz), como o Pix; o recibo e emitido. Cada Recusa, uma por chamada:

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

Vencido pela data, com um numero que aprovaria: troque `"expMonth": 12, "expYear": 2030` por `"expMonth": 1, "expYear": 2020` no exemplo do aprovado. Volta `FAILED` com `expired_card`.

Os dois `422`: `"number": "4242424242424241"` (falha no Luhn) ou um `"cvv": "123"` dentro de `card` voltam `INVALID_CARD`, e `"number": "4111111111111111"` (valido, fora do catalogo) volta `UNKNOWN_TEST_CARD`.

A mesma `Idempotency-Key` devolve o mesmo pagamento, com `x-idempotency-replayed: true`, sem autorizar de novo.

O resultado do cartao foi decidido na autorizacao, entao `confirm`, `fail` e `expire` em `/dev/simulate/:id/...` voltam `409` `CARD_PAYMENT_ALREADY_DECIDED`. `release` vale, para liberar na hora sem esperar a data prevista, como no Pix:

```bash
curl -X POST http://localhost:3000/api/v1/dev/simulate/PAYMENT_ID/release \
  -H "Authorization: Bearer hk_test_xxx"
```

O estorno de um cartao aprovado e o de sempre, pela sessao do dashboard (ver **Abrir sessao de dashboard** abaixo):

```bash
curl -X POST http://localhost:3000/api/v1/refunds \
  -b /tmp/hockpay.cookies \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: estorno-cartao-$(date +%s)" \
  -d '{"paymentId":"PAYMENT_ID","amount":10000,"reason":"Cliente desistiu"}'
```

Em LIVE, a mesma chamada com uma key `hk_live_` de loja aprovada pela mesa usa os mesmos Cartoes de teste e credita o ledger LIVE. Numa loja nao aprovada, volta a recusa de LIVE de sempre, `422` `STORE_LIVE_NOT_ENABLED`. Um cartao LIVE aprovado de R$ 3.000 numa loja sem historico levanta a Suspeita de Valor atipico como o Pix da receita mais abaixo: o motor nao olha o metodo. `pnpm smoke:card` executa estas receitas na CI.

### Simular uma Disputa

A Disputa e o emissor contestando um cartao ja aprovado, liberado ou nao (`docs/adr/0015`). Em TEST ela nasce pela simulacao, com a API key ou a sessao do dashboard; em LIVE as tres rotas de simulacao voltam `422` `LIVE_ENVIRONMENT_NOT_ALLOWED`. So disputa cartao `CONFIRMED` ou `RELEASED`, sem Disputa e nao totalmente estornado (senao `409` `PAYMENT_NOT_DISPUTABLE` ou `PAYMENT_ALREADY_DISPUTED`). O `reason` e opcional: `fraudulent` (padrao), `product_not_received`, `product_unacceptable` ou `duplicate`.

```bash
curl -X POST http://localhost:3000/api/v1/payments/PAYMENT_ID/simulate/dispute \
  -H "Authorization: Bearer hk_test_xxx" \
  -H "Content-Type: application/json" \
  -d '{"reason":"product_not_received"}'
```

A resposta e `{ dispute, payment }`. O valor e o bruto nao estornado: sai do disponivel para o bloqueado, e a Tarifa de Disputa de R$ 15,00 sai do disponivel, que pode ficar negativo. O pagamento mantem o status (`CONFIRMED` ou `RELEASED`) e ganha `dispute { id, status, reason, amount }`. Enquanto a Disputa estiver aberta ou em analise, o estorno volta `409` `PAYMENT_DISPUTED`; com o disponivel negativo, o saque e recusado.

A resposta do lojista, uma so, passa a Disputa a `UNDER_REVIEW`. A mesma `Idempotency-Key` devolve a mesma resposta; uma segunda resposta, ou uma resposta depois do `respondBy` (mesmo antes de o DisputeJob perder a Disputa), e `409` `DISPUTE_NOT_OPEN`:

```bash
curl -X POST http://localhost:3000/api/v1/disputes/DISPUTE_ID/evidence \
  -H "Authorization: Bearer hk_test_xxx" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: evidencia-$(date +%s)" \
  -d '{"text":"Pedido entregue com assinatura.","trackingCode":"BR123456789","deliveredAt":"2026-12-01T15:00:00Z","orderUrl":"https://loja.example.com/pedidos/1"}'
```

O desfecho, de uma Disputa `OPEN` ou `UNDER_REVIEW`: `win` devolve o valor ao disponivel, `lose` o tira do bloqueado. A tarifa nao volta em nenhum dos dois.

```bash
curl -X POST http://localhost:3000/api/v1/disputes/DISPUTE_ID/simulate/lose \
  -H "Authorization: Bearer hk_test_xxx"
```

Leitura: `GET /api/v1/disputes?status=OPEN&page=1&limit=20` e `GET /api/v1/disputes/DISPUTE_ID`, so do ambiente da key. A lista traz `summary { heldCount, heldAmount }`: quanto do bloqueado as Disputas abertas e em analise seguram, qualquer que seja o filtro. A proxima liberacao (`/dev/simulate/PAYMENT_ID/release` ou o settlement) cobre o disponivel negativo e grava um `NEGATIVE_COMPENSATED` no extrato. `pnpm smoke:dispute` executa estas receitas na CI.

### Decidir uma Disputa pela mesa

A mesa decide a Disputa **em analise**, depois que o lojista respondeu: uma Disputa `OPEN` ainda e do lojista, que tem o prazo inteiro. Com a sessao de operador (veja "Mesa do operador"), a fila e de todas as lojas e dos dois ambientes; `status` aceita um ou varios, separados por virgula, e `OPEN,UNDER_REVIEW` e "em aberto", a contagem que a pagina da loja mostra:

```bash
curl "http://localhost:3000/api/v1/operator/disputes?status=UNDER_REVIEW&environment=TEST&storeId=STORE_ID&limit=50&offset=0" \
  -b /tmp/hockpay-op.cookies
curl http://localhost:3000/api/v1/operator/disputes/DISPUTE_ID -b /tmp/hockpay-op.cookies
```

O detalhe traz a loja, o pagamento, o motivo cru do emissor, o prazo e a Evidencia. Decidir pede o desfecho, o ambiente da Disputa (confirmacao, como no estorno pela mesa) e o motivo:

```bash
curl -X POST http://localhost:3000/api/v1/operator/disputes/DISPUTE_ID/decision \
  -b /tmp/hockpay-op.cookies \
  -H "Content-Type: application/json" \
  -d '{"outcome":"WON","environment":"TEST","reason":"Rastreio confirma a entrega"}'
```

`WON` devolve o valor do bloqueado ao disponivel (`DISPUTE_WON`, `dispute.won`); `LOST` o tira do bloqueado (`DISPUTE_LOST`, `dispute.lost`). A tarifa nao volta. A Disputa fecha com `decision { by: "OPERATOR", operatorId, reason }`, e a trilha grava `store.dispute_won` ou `store.dispute_lost`, com a loja como alvo, `before { disputeStatus }` e `after { disputeId, paymentId, environment, disputeStatus, amount }`, na mesma transacao. Sem motivo, `422` `OPERATOR_DECISION_REASON_REQUIRED`; uma Disputa `OPEN` ou ja fechada, `409` `DISPUTE_NOT_UNDER_REVIEW`; o ambiente errado, `422` `LIVE_ENVIRONMENT_NOT_ALLOWED`. Na tela, e a pagina **Disputas** da mesa (`/operator/disputes`, atalho `g d`); a aba "Saldo e extrato" da loja mostra as Disputas em aberto do ambiente, com link para a fila filtrada, e o disponivel negativo em destaque. `pnpm smoke:dispute` executa esta receita na CI.

### Disputa pelo Cartao de teste e pelo prazo

O emissor tambem abre a Disputa sozinho. O Cartao de teste `4000000000000259` aprova como os outros, em TEST e em LIVE, pela API e pelo checkout, e marca o pagamento para ser contestado 2 minutos depois da aprovacao (`payments.dispute_scheduled_at`, que a API nao devolve). Quem abre e o `DisputeJob` do worker, que roda com `WORKER_CRON_DISPUTES` (a cada minuto por padrao; em dev, `*/10 * * * * *` no `.env`). A abertura e a mesma da simulacao, com `fraudulent`: o bruto nao estornado vai para o bloqueado, a tarifa sai do disponivel, `DISPUTE_OPENED` e `FEE_CHARGED` no extrato e `dispute.opened` no webhook. Num pagamento totalmente estornado ou ja disputado antes disso, o job so apaga o marcador. Nao ha gate de habilitacao de LIVE: como o settlement, e o relogio, nao o lojista.

```bash
curl -X POST http://localhost:3000/api/v1/payments \
  -H "Authorization: Bearer hk_test_xxx" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: cartao-contestado-$(date +%s)" \
  -d '{"amount":10000,"paymentMethod":"CREDIT_CARD","card":{"number":"4000000000000259","expMonth":12,"expYear":2030,"cvc":"123","holderName":"ANA RIBEIRO"},"customer":{"name":"Ana Ribeiro"}}'
```

Volta `201` `CONFIRMED` sem `dispute`. Uns 2 minutos depois (mais uma volta do job), `GET /api/v1/payments/PAYMENT_ID` traz `dispute { status: "OPEN", reason: "fraudulent" }`. Para nao esperar, volte o marcador no banco de dev:

```sql
UPDATE payments SET dispute_scheduled_at = now() WHERE id = 'PAYMENT_ID';
```

O mesmo job perde no prazo: toda Disputa `OPEN` com o `respondBy` vencido (7 dias depois da abertura) fecha `LOST`, com `decision.by` `SYSTEM` e `decision.reason` "Prazo de resposta vencido sem Evidencia" (o que a mesa le no detalhe), `DISPUTE_LOST` no extrato e `dispute.lost` no webhook. Uma Disputa `UNDER_REVIEW` ja respondeu e espera a mesa: o prazo nao a toca. Para ver a perda sem esperar 7 dias:

```sql
UPDATE disputes SET respond_by = now() WHERE id = 'DISPUTE_ID';
```

Na volta seguinte do job, `GET /api/v1/disputes/DISPUTE_ID` traz `status: "LOST"`. O `smoke:dispute` faz as duas coisas, com o job a cada segundo no `smoke:docker`.

### Checkout hospedado com cartao

A checkout session declara os metodos que o comprador pode escolher em `paymentMethods`, um subconjunto nao vazio de `PIX` e `CREDIT_CARD`. Sem ele, a sessao fica so com Pix, como antes. Qualquer outro valor (boleto, debito, lista vazia) e `422` `INVALID_CHECKOUT_PAYMENT_METHODS`. O payment link continua so Pix.

```bash
curl -X POST http://localhost:3000/api/v1/checkout-sessions \
  -H "Authorization: Bearer hk_test_xxx" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: checkout-cartao-$(date +%s)" \
  -d '{"amount":10000,"customerCollectionMode":"GUEST","paymentMethods":["PIX","CREDIT_CARD"]}'
```

A resposta traz `checkoutToken`, `checkoutUrl` e `paymentMethods`. Em `http://localhost:3333/TOKEN` o comprador escolhe entre Pix e cartao (a escolha so aparece com mais de um metodo), e a tela confere Luhn, Bandeira e validade antes de enviar. O link "Cartoes de teste" abre o catalogo acima; no LIVE ele vem com o rotulo "simulado".

O que a tela faz, pela API publica do checkout (sem credencial). O metodo vai em `paymentMethod` (sem ele, Pix) e o cartao em `card`, no mesmo formato do `POST /payments`. Uma Recusa:

```bash
curl -X POST http://localhost:3000/api/v1/checkout-sessions/TOKEN/fulfill \
  -H "Content-Type: application/json" \
  -d '{"customer":{"name":"Ana Ribeiro"},"paymentMethod":"CREDIT_CARD","card":{"number":"4000000000009995","expMonth":12,"expYear":2030,"cvc":"123","holderName":"ANA RIBEIRO"}}'
```

Volta `200` com `sessionStatus: "OPEN"` e o pagamento da tentativa: `FAILED`, `card` resumido e o codigo da Recusa em `declineReason`, que a tela traduz ("Saldo insuficiente"). A sessao continua aberta e sem `paymentId`; a tentativa fica gravada como pagamento `FAILED` com `checkoutSessionId` apontando a sessao, e o integrador recebe `payment.failed` dela. Repita com `4242424242424242`: volta `sessionStatus: "COMPLETED"` e o pagamento `CONFIRMED`, sem QR nem `expiresAt`, e o `paymentId` da sessao passa a apontar esse pagamento. Trocar para Pix depois da Recusa e o mesmo fulfill com `"paymentMethod":"PIX"` e sem `card`: o Pix gerado tambem fecha a sessao.

Cada metodo da sessao precisa cobrir a propria taxa. Na condicao default, uma sessao de R$ 0,30 com Pix e cartao e `400` `INVALID_PAYMENT_AMOUNT`, com `CREDIT_CARD` na mensagem, porque o cartao custaria R$ 0,40; so com Pix ela passa, e o pagamento sai com taxa zero. O cartao cabe a partir de R$ 0,42.

Cartao numa sessao que nao aceita cartao (ou Pix numa sessao so de cartao) e `422` `PAYMENT_METHOD_NOT_ACCEPTED`. Formato invalido e numero fora do catalogo sao os mesmos `422` do `POST /payments` e nao gravam tentativa. Um segundo envio numa sessao ja fechada devolve o pagamento que a fechou, sem autorizar de novo. Nao ha limite total de tentativas por sessao, mas o fulfill tem teto de 10 chamadas por minuto por token: a 11a na janela volta `429` `RATE_LIMIT_EXCEEDED`, e nada e gravado. `pnpm smoke:card` executa esta receita na CI.

### Abrir sessao de dashboard

Algumas rotas so aceitam a sessao do dashboard (cookie JWT), e nunca API key: criar saque, criar estorno e mexer em destino Pix. O login grava os cookies `hockpay_at` e `hockpay_rt` no arquivo indicado por `-c`; os exemplos seguintes reusam esse arquivo com `-b`.

```bash
curl -X POST http://localhost:3000/api/v1/auth/login \
  -c /tmp/hockpay.cookies \
  -H "Content-Type: application/json" \
  -d '{"email":"lojista@hockpay.local","password":"SENHA"}'
```

A sessao vale para a loja e o ambiente correntes do lojista (`currentStoreId`, `currentEnvironment`). Sem loja ainda, crie uma em `POST /api/v1/stores` com o mesmo `-b`/`-c`: a resposta re-emite os cookies ja com a loja nova.

### Editar cliente

O cliente e da loja, sem ambiente: a edicao vale para TEST e LIVE. Pelo id interno (o `id` do cliente, ou o `customerId` do pagamento) alcanca qualquer cliente da loja, inclusive o que nasceu no payment link ou no checkout sem `externalId`. Aceita sessao ou API key. Campo ausente nao muda; `null` limpa. Documento e `externalId` nao se editam (o pipe responde `400`).

```bash
curl -X PATCH http://localhost:3000/api/v1/customers/id/CUSTOMER_ID \
  -b /tmp/hockpay.cookies \
  -H "Content-Type: application/json" \
  -d '{"email":"novo@exemplo.com","phone":null}'
```

A resposta e o cadastro gravado, com o e-mail novo e sem `phone`. `GET /api/v1/customers/id/CUSTOMER_ID` le de volta. Pagamentos e recibos ja emitidos continuam com o `payerEmail` de antes. O integrador faz o mesmo por `PATCH /api/v1/customers/EXTERNAL_ID`, com o mesmo corpo e o mesmo `null`. E-mail invalido e CEP fora de `00000-000`/`00000000` respondem `400`.

### Criar Payment Link

Aceita sessao ou API key, e exige `Idempotency-Key`.

```bash
curl -X POST http://localhost:3000/api/v1/payment-links \
  -b /tmp/hockpay.cookies \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: link-123" \
  -d '{"amount":2500,"title":"Cobranca avulsa"}'
```

O checkout publico abre o token em:

```text
http://localhost:3333/pay/PUBLIC_TOKEN
```

### Criar saque

Saque e **so sessao de dashboard**: com API key a API recusa (`INSUFFICIENT_PERMISSIONS`). Primeiro o destino Pix, que tambem e so sessao. O titular tem de ser o documento do lojista, e saque so sai para destino verificado -- o que hoje so acontece quando a chave e CPF/CNPJ igual a esse documento. Chave de e-mail, telefone ou aleatoria e aceita, mas fica sem verificacao e o saque responde `BANK_ACCOUNT_NOT_VERIFIED`.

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

Depois o saque, com o `id` devolvido acima e saldo disponivel no ambiente da sessao:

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

O operador e outro principal: cookie, segredo e rotas proprios, todos sob `/api/v1/operator`. Ele nao se cadastra pela API; cria-se pela linha de comando, com a senha pedida no terminal (ou lida do stdin):

```bash
pnpm operator:create --email operador@hockpay.local --name "Mesa"
```

Login (os cookies `hockpay_op_at` e `hockpay_op_rt` tem path proprio, entao use um arquivo separado do lojista):

```bash
curl -X POST http://localhost:3000/api/v1/operator/auth/login \
  -c /tmp/hockpay-op.cookies \
  -H "Content-Type: application/json" \
  -d '{"email":"operador@hockpay.local","password":"SENHA"}'
```

| Rota                                                             | O que faz                                                                                                                                     |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /operator/me`                                               | Quem esta logado.                                                                                                                             |
| `POST /operator/auth/refresh` / `POST /operator/auth/logout`     | Renova e encerra a sessao (o logout revoga pelo operador autenticado).                                                                        |
| `GET /operator/stores?liveStatus=PENDING&limit=&offset=`         | Fila de lojas; sem `liveStatus`, todas.                                                                                                       |
| `POST /operator/stores/:id/live-status`                          | `{"decision":"approve"\|"reject"\|"suspend","reason":"..."}`.                                                                                 |
| `POST /operator/stores/:id/commercial-terms`                     | `{"commercialTerms","reason"}`, com as linhas `PIX` e `CREDIT_CARD` juntas (exemplo abaixo). Vale so para pagamento novo.                     |
| `GET /operator/stores/:id`                                       | Abre a investigacao; grava `store.investigated` na trilha.                                                                                    |
| `GET /operator/stores/:id/payments`, `/account`, `/transactions` | Leituras da loja; exigem `?environment=TEST\|LIVE`, sem default.                                                                              |
| `GET /operator/stores/:id/payments/:paymentId/timeline`          | Linha do tempo de um pagamento (tambem com `environment`).                                                                                    |
| `GET /operator/stores/:id/bank-accounts`                         | Destinos Pix da loja (sem ambiente).                                                                                                          |
| `GET /operator/stores/:id/webhooks`, `/webhooks/logs`            | Configuracao (sem secret) e entregas.                                                                                                         |
| `GET /operator/stores/:id/suspicions?limit=&offset=`             | Suspeitas da loja, abertas e resolvidas, mais recente primeiro, com `total`. Sem `environment`. Leitura pura: nao grava `store.investigated`. |
| `POST /operator/stores/:id/withdrawals`                          | Saque pela loja: `{"bankAccountId","amount","environment","reason"}` e `Idempotency-Key`.                                                     |
| `POST /operator/stores/:id/refunds`                              | Estorno pela loja: `{"paymentId","amount","environment","reason"}` e `Idempotency-Key`.                                                       |
| `GET /operator/audit-logs?limit=&offset=&operatorId=`            | Trilha append-only.                                                                                                                           |
| `GET /operator/suspicions?limit=&offset=`                        | Suspeitas abertas do motor de risco, mais antiga primeiro, com `total`. Sem `environment`: Suspeita so existe em LIVE. Leitura pura.          |
| `POST /operator/suspicions/:id/decision`                         | `{"verdict":"confirmed"\|"dismissed","reason":"..."}`. So veredito, definitivo: a segunda decisao e 409. Sem `environment`.                   |
| `GET /operator/disputes?status=&environment=&storeId=`           | Disputas de todas as lojas, mais recente primeiro, com `total`. Filtros opcionais; `status` aceita varios. Leitura pura.                      |
| `GET /operator/disputes/:id`                                     | A Disputa com loja, pagamento, motivo cru, prazo e Evidencia. Leitura pura.                                                                   |
| `POST /operator/disputes/:id/decision`                           | `{"outcome":"WON"\|"LOST","environment","reason"}`, so em `UNDER_REVIEW`; grava a linha na trilha.                                            |

Loja nova nasce com a tabela publica da Stripe no Brasil, [precos](https://stripe.com/br/payments/pricing) e [prazos](https://support.stripe.com/questions/brazil-specific-payout-schedule-and-payment-availability), em dezembro de 2026:

| Metodo | Taxa            | Prazo de liberacao | R$ 100,00 deixam                  |
| ------ | --------------- | ------------------ | --------------------------------- |
| Pix    | 1,19%, sem fixa | 2 dias             | taxa de R$ 1,19, liquido R$ 98,81 |
| Cartao | 3,99% + R$ 0,39 | 30 dias            | taxa de R$ 4,38, liquido R$ 95,62 |

A loja que ja existia fica com a condicao dela ate a mesa mudar. A condicao comercial vai inteira, com os dois metodos e os tres campos de cada um:

```json
{
  "commercialTerms": {
    "PIX": { "feePercent": 2.5, "feeFixed": 50, "releaseDays": 7 },
    "CREDIT_CARD": { "feePercent": 4, "feeFixed": 100, "releaseDays": 14 }
  },
  "reason": "condicao negociada"
}
```

Falta de um metodo ou de um campo e metodo desconhecido sao `400`. Fora da faixa (0-10%, 0-1000 centavos, 0-90 dias) em qualquer linha e `422` `INVALID_COMMERCIAL_TERMS`.

Toda rota de escrita grava sua linha na trilha na mesma transacao da mudanca, com o motivo.

### Provocar uma Suspeita de volume

O motor de risco (`docs/adr/0011`) varre o movimento LIVE das lojas aprovadas e levanta uma **Suspeita** quando o valor pago na ultima hora chega a `max(5 x media horaria da loja nos 30 dias anteriores, R$ 5.000)`. Loja sem historico tem media zero, entao o piso de R$ 5.000 vence: 5 Pix de R$ 1.000 bastam. A receita e o que um gateway faz com um pico de volume, vista do lado da mesa -- o lojista nao ve nada, e nenhum pagamento e recusado.

1. A loja pede LIVE (`POST /stores/:id/live-request`, ou em Settings) e a mesa aprova (`POST /operator/stores/:id/live-status` com `{"decision":"approve","reason":"..."}`).
2. Com uma key `hk_live_` da loja, crie e confirme 5 pagamentos de R$ 1.000 (10 chamadas, folgado no rate limit de 100 por minuto). Em LIVE quem confirma e o proprio lojista, pelo mesmo `/dev/simulate`:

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

3. Espere uma varredura (em dev `WORKER_CRON_RISK_SWEEP="*/30 * * * * *"`, entao ate 30 s; o default de producao e 5 min) e abra **Suspeitas** na mesa, ou:

```bash
curl -b /tmp/hockpay-op.cookies http://localhost:3000/api/v1/operator/suspicions
```

A Suspeita traz a evidencia congelada: medida `500000`, media da loja `0`, piso e limiar `500000`, referencia `FLOOR`, a janela de uma hora e os 5 ids. Enquanto ela estiver aberta, a loja nao levanta outra; a proxima deteccao so conta pagamentos posteriores a essa janela. O mesmo volume em TEST nao levanta nada.

4. Na mesa, **Confirmar** ou **Descartar** a Suspeita, com motivo, ou:

```bash
curl -b /tmp/hockpay-op.cookies -X POST \
  http://localhost:3000/api/v1/operator/suspicions/$SUSPICION_ID/decision \
  -H "Content-Type: application/json" \
  -d '{"verdict":"confirmed","reason":"pico sem historico"}'
```

A trilha ganha `store.suspicion_confirmed` com a loja como alvo, e `after.type` diz o tipo da Suspeita. Confirmar nao suspende a loja: se for o caso, suspenda pela Fila, com o proprio motivo. A resolvida sai da lista de abertas e continua no detalhe da loja (link "investigar"), na secao **Suspeitas**, com veredito, motivo, operador e data (`GET /operator/stores/:id/suspicions`). `pnpm smoke:operator` executa esta receita na CI.

Estes 5 Pix nao levantam **Valor atipico**: cada um fica abaixo do piso de R$ 3.000 dele. Tambem nao levantam **Transacoes rapidas**: 5 criados ficam abaixo do piso de 20.

### Provocar uma Suspeita de Valor atipico

O motor tambem levanta uma Suspeita de **Valor atipico** (`ATYPICAL_AMOUNT`) quando o maior pagamento LIVE pago na ultima hora chega a `max(10 x ticket medio da loja nos 30 dias anteriores, R$ 3.000)`. O ticket medio e a soma dividida pela quantidade dos pagamentos LIVE pagos nesses 30 dias. Loja sem historico tem ticket medio zero, entao o piso de R$ 3.000 vence: 1 Pix de R$ 3.000 basta. Os tipos sao independentes (`docs/adr/0012`): cada um tem a sua Suspeita aberta e o seu corte de janela, e o mesmo pico pode levantar uma de cada.

1. Aprove a loja para LIVE como na receita de volume. Use uma loja sem pagamentos LIVE, para o numero sair exato.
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

A Suspeita traz `type` `ATYPICAL_AMOUNT` e a evidencia em centavos, como a de volume: medida (o maior pagamento da janela) e limiar `300000`, media da loja (o ticket medio, arredondado para baixo) `0`, piso `300000`, referencia `FLOOR` e o id do pagamento. A evidencia traz todos os pagamentos da janela a partir do limiar, nao so o maior. So conta pagamento pago: uma cobranca grande criada e nunca paga nao levanta nada. R$ 3.000 fica abaixo do piso do volume (R$ 5.000), entao esta receita nao levanta Volume. O mesmo Pix em TEST nao levanta nada.

4. Decida pela mesma rota da receita de volume, com motivo. Descartar grava `store.suspicion_dismissed` com `after.type` `ATYPICAL_AMOUNT`. `pnpm smoke:operator` executa esta receita na CI.

### Provocar uma Suspeita de Transacoes rapidas

O motor tambem levanta uma Suspeita de **Transacoes rapidas** (`RAPID_PAYMENTS`) quando a quantidade de pagamentos LIVE criados nos ultimos 10 minutos chega a `max(5 x media da loja por 10 min, 20)`. Conta pagamento criado em qualquer status (pendente, pago, expirado ou falho), por `createdAt`: muitas cobrancas em pouco tempo, que nunca sao pagas, sao justamente o que esta regra procura. A media da loja e a quantidade criada nos 30 dias antes da janela dividida por 4.320 (os periodos de 10 min de 30 dias). Loja sem historico tem media zero, entao o piso de 20 vence: 20 Pix criados bastam, sem confirmar nenhum.

> **A evidencia vem em centesimos de pagamento, nao em centavos** (`docs/adr/0012`). A linha inteira esta nessa unidade: medida `2000` sao 20 pagamentos, piso `2000` sao 20, e uma media de 0,69 pagamento por 10 min vem como `69`. Leia o `curl` dividindo por 100; nao e R$ 20,00 nem R$ 0,69. A mesa ja mostra em pagamentos ("20 pagamentos", "0,69 por 10 min").

1. Aprove a loja para LIVE como na receita de volume. Use uma loja sem pagamentos LIVE, para o numero sair exato.
2. Com uma key `hk_live_` da loja, crie 20 pagamentos e nao confirme nenhum (20 chamadas, dentro do rate limit de 100 por minuto):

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

3. Em ate 10 minutos, espere uma varredura e abra **Suspeitas** na mesa (coluna **Tipo**: "Transações rápidas"), ou leia `GET /operator/suspicions` como acima.

A Suspeita traz `type` `RAPID_PAYMENTS` e a evidencia em centesimos de pagamento: medida e limiar `2000`, media da loja `0`, piso `2000`, referencia `FLOOR`, a janela de 10 minutos e os 20 ids. Os 20 Pix nao sao pagos, entao esta receita nao levanta Volume nem Valor atipico. Os mesmos 20 Pix em TEST nao levantam nada.

4. Decida pela mesma rota da receita de volume, com motivo; a trilha grava `after.type` `RAPID_PAYMENTS`. `pnpm smoke:operator` executa esta receita na CI.

### Provocar uma Suspeita de Taxa de Recusa

O motor tambem levanta uma Suspeita de **Taxa de Recusa** (`DECLINE_RATE`), o teste de cartao: muitas Recusas numa janela curta, poucos aprovados. A medida e a parte das tentativas de cartao LIVE da ultima hora que foi recusada, contra `max(2 x taxa de Recusa da loja nos 30 dias anteriores, 50%)`. Tentativa e todo cartao LIVE criado na janela, aprovado ou recusado, pela API ou pelo checkout; Recusa e o cartao em `FAILED`, de qualquer motivo. Pix falho ou expirado nao conta. Com menos de 10 tentativas na janela nada e levantado, qualquer que seja a taxa; com menos de 10 na historia, a taxa da loja vale zero e o piso de 50% vence (`docs/adr/0014`). Uma loja que vive acima de 50% de Recusa tem limiar acima de 100% e nunca levanta este tipo.

> **A evidencia vem em pontos-base** (`docs/adr/0014`). A linha inteira esta nessa unidade: medida `7000` sao 70%, piso `5000` sao 50%. O `sampleSize` diz de quantas tentativas a medida saiu; alem deste tipo, so o Indice de Disputa o preenche (nos outros vem `null`). A mesa ja mostra "70% (7 de 10 tentativas)".

1. Aprove a loja para LIVE como na receita de volume. Use uma loja sem cartoes LIVE, para o numero sair exato.
2. Com uma key `hk_live_` da loja, faca 10 cartoes de R$ 100 com os [Cartoes de teste](#cobrar-com-cartao-de-credito): 7 que recusam e 3 que aprovam (10 chamadas). O cartao e decidido na hora, nao ha nada para confirmar:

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

A Suspeita traz `type` `DECLINE_RATE` e a evidencia em pontos-base: medida `7000`, media da loja `0`, piso e limiar `5000`, referencia `FLOOR`, `sampleSize` `10`, a janela de uma hora e os ids das 7 Recusas. Cada uma aparece nos pagamentos LIVE da loja no detalhe, com o metodo, o final do cartao e o codigo do motivo. Os 3 aprovados somam R$ 300 e os 10 cartoes ficam abaixo do piso de 20 das Transacoes rapidas, entao esta receita nao levanta Volume, Valor atipico nem Transacoes rapidas. Os mesmos 10 cartoes em TEST nao levantam nada, e 9 cartoes LIVE todos recusados tambem nao: falta uma tentativa para a amostra, e um Pix falho ao lado nao a completa.

4. Decida pela mesma rota da receita de volume, com motivo; a trilha grava `after.type` `DECLINE_RATE`. `pnpm smoke:operator` executa esta receita na CI.

### Provocar uma Suspeita de Indice de Disputa

O motor tambem levanta uma Suspeita de **Indice de Disputa** (`DISPUTE_RATE`), a loja contestada demais: as Disputas LIVE abertas nos ultimos 30 dias, em qualquer status, divididas pelos cartoes LIVE aprovados nos mesmos 30 dias. Dispara em 1,5%, com ao menos 3 Disputas, qualquer que seja a media da loja (`docs/adr/0017`).

> **A evidencia vem em pontos-base**, como na Taxa de Recusa: medida `10000` sao 100%, piso e limiar `150` sao 1,5%. O `sampleSize` sao os cartoes aprovados. A mesa ja mostra "100% (3 Disputas para 3 cartões aprovados em 30 dias)".

1. Aprove a loja para LIVE como na receita de volume. Use uma loja sem cartoes LIVE, para o numero sair exato.
2. Com uma key `hk_live_` da loja, faca 3 cartoes de R$ 100 com o Cartao de teste `4000000000000259`, que aprova e e contestado 2 minutos depois:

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

3. Espere uns 2 minutos, ate o `DisputeJob` abrir as 3 Disputas, ou volte o marcador no banco como em [Disputa pelo Cartao de teste e pelo prazo](#disputa-pelo-cartao-de-teste-e-pelo-prazo). A simulacao `simulate/dispute` nao serve aqui: ela so vale em TEST.
4. Espere uma varredura e abra **Suspeitas** na mesa (coluna **Tipo**: "Índice de Disputa"), ou leia `GET /operator/suspicions` como acima.

A Suspeita traz `type` `DISPUTE_RATE`: medida `10000`, media da loja `0`, piso e limiar `150`, referencia `FLOOR`, `sampleSize` `3`, a janela de 30 dias e os ids dos 3 pagamentos disputados. Os 3 cartoes somam R$ 300, entao esta receita nao levanta os outros tipos. Com 2 cartoes contestados nada e levantado, e em TEST tambem nao.

5. Decida pela mesma rota da receita de volume, com motivo; a trilha grava `after.type` `DISPUTE_RATE`. Depois da decisao as mesmas 3 Disputas nao levantam outra: so contam as abertas desde entao, sobre os cartoes aprovados nos 30 dias inteiros. `pnpm smoke:dispute` executa esta receita na CI.

## CI

O que o workflow `.github/workflows/ci.yml` roda, job por job, esta em [CURRENT_STATE.md, secao "CI e Smokes"](CURRENT_STATE.md#ci-e-smokes). Uma fonte so: a copia que morava aqui envelheceu sem ninguem notar.

### Liberacao e data prevista

Cada pagamento grava ao nascer o Prazo de liberacao que a loja tem naquele momento para o metodo dele (`payments.release_days`, interno) e, na confirmacao, a data prevista da Liberacao, `expectedReleaseAt` (`docs/adr/0016`). A conta e em dias corridos no calendario de Brasilia, qualquer que seja o fuso do servidor: a virada do dia, tantos dias depois da confirmacao quanto o prazo mandar; com 0 dias, a propria confirmacao.

| Confirmado em (Brasilia) | Prazo   | `expectedReleaseAt` (Brasilia)         | Em UTC, como a API devolve |
| ------------------------ | ------- | -------------------------------------- | -------------------------- |
| seg 28/12 10:00          | 0 dias  | seg 28/12 10:00, a propria confirmacao | `2026-12-28T13:00:00.000Z` |
| seg 28/12 10:00          | 1 dia   | ter 29/12 00:00                        | `2026-12-29T03:00:00.000Z` |
| seg 28/12 23:30          | 1 dia   | ter 29/12 00:00                        | `2026-12-29T03:00:00.000Z` |
| seg 28/12 10:00          | 2 dias  | qua 30/12 00:00                        | `2026-12-30T03:00:00.000Z` |
| seg 28/12 10:00          | 30 dias | qua 27/01 00:00                        | `2027-01-27T03:00:00.000Z` |

O campo aparece onde `releasedAt` aparece para a loja e para a mesa, e nos eventos `payment.*`; fica ausente ate a confirmacao, e nos pagamentos que ja tinham sido liberados antes de ele existir. A data nao muda com a condicao da loja, com estorno parcial nem com Disputa. `releasedAt` continua dizendo quando o dinheiro liberou de fato.

A proxima Liberacao sai junto do saldo, em `nextRelease`: `GET /accounts/me` (sessao ou API key) a devolve ao lado de `account`, e a Visao geral (`GET /dashboard/overview`), dentro de `balance`, a mesma qualquer que seja o periodo.

```json
{ "account": { "pending": 19762 }, "nextRelease": { "at": "2026-12-30T03:00:00.000Z", "amount": 9881 } }
```

- `at` e a data prevista mais proxima entre os pagamentos `CONFIRMED` da loja no ambiente de quem chama. Pode ja ter vencido, enquanto espera a proxima execucao do job.
- `amount`, em centavos, soma o liquido dos que caem no mesmo dia de Brasilia, o mesmo que o job vai liberar: sem o que ja foi estornado, com a taxa devolvida em cada estorno. Uma data vencida conta como hoje, entao as vencidas somam com as de hoje.
- Sem nada a receber, `nextRelease` e `null`.

"A receber", em Saldo e na Visao geral, mostra "R$ 98,81 em 30/12", ou "R$ 98,81 hoje" quando a data e de hoje ou ja venceu, no fuso de Brasilia.

O `SettlementJob` do worker libera, por store ativa, os payments `CONFIRMED` com `expectedReleaseAt` vencido em ordem `(expectedReleaseAt, id)`, em lotes de 100 com cursor, ate esvaziar o backlog elegivel. Payments cuja liberacao falha nao travam os seguintes e voltam na execucao seguinte. Teto de 50 lotes por store por execucao, com aviso no log quando atingido. Ele roda a cada 15 minutos por padrao, entao um pagamento cai em ate 15 minutos depois da data. **Um `.env` antigo, com `WORKER_CRON_SETTLEMENT="0 0 * * *"`, continua com uma execucao por dia, na meia-noite do servidor, ate ser trocado a mao** por `"*/15 * * * *"`.

Para ver a Liberacao automatica sem esperar dias: com a sessao de operador, ponha `releaseDays` em `0` na linha `PIX` da condicao da loja (a chamada leva as duas linhas), crie e confirme um Pix novo e espere a proxima execucao do job. Um pagamento que ja existia, mesmo `PENDING`, mantem o prazo com que nasceu, e um cartao segue o prazo da linha dele. Para liberar na hora em TEST, sem olhar a data, use `/dev/simulate/PAYMENT_ID/release`. `pnpm smoke:operator` executa esta receita na CI.

### Expiracao

Expiracao tem fallback dual: fila BullMQ apos create e cron que varre pendentes expirados. Ler um pagamento `PENDING` vencido (`GET /payments/:id` ou o pagamento do historico do cliente) tambem o expira, pelo mesmo caminho do job, com a linha travada, e emite `payment.expired`; as listas nao expiram nada (ver [CURRENT_STATE.md, "Expiracao"](CURRENT_STATE.md#expiracao)).

## Troubleshooting

| Sintoma                                       | Verificacao                                                                                                                                                             |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health/live` falha                      | API fora do ar ou porta errada.                                                                                                                                         |
| `GET /health/ready` falha                     | Banco indisponivel, migrations pendentes ou `DATABASE_URL` incorreta.                                                                                                   |
| Payment cria mas webhook nao chega            | Worker fora do ar ou Redis diferente entre API e worker.                                                                                                                |
| Jobs nao processam                            | Conferir `REDIS_HOST`, `REDIS_PORT` e cron envs do worker.                                                                                                              |
| `smoke:docker` falha antes de subir           | Alguma porta reservada ja esta ocupada.                                                                                                                                 |
| `401` em endpoints de dashboard               | Fazer login com cookie jar (`curl -c/-b`) ou usar a sessao do app web.                                                                                                  |
| `401` em endpoints de integracao              | Conferir API key `hk_test_...`/`hk_live_...` e ambiente.                                                                                                                |
| Saque nao pode ser criado                     | Conferir saldo `available`, bank account verificada, limites e `Idempotency-Key`.                                                                                       |
| `429` no `fulfill` do checkout                | Teto de 10 chamadas por minuto por token de sessao (`THROTTLE_PUBLIC_MUTATION_LIMIT`), alem do teto global por IP; esperar a janela (`THROTTLE_TTL_MS`).                |
| Achar a entrega de um evento no log do worker | O log da entrega (`warn` na falha, `debug` no sucesso) traz `outboxEventId` (o evento) e `deliveryIds` (o `X-Hockpay-Webhook-Id` de cada destino, o id do webhook log). |

## Criterios de Aceite Local

- Store criada pela API tem account.
- `smoke:p0` entrega webhook confirmado.
- `smoke:payment-link` valida PixCharge paga apos tentativa final.
- `smoke:withdrawals` valida reserva, envio, reversao e dashboard links.
- Dashboard permite investigar payment, receipt, webhook, financials e withdrawal sem abrir o banco.
