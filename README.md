# HockPay

[![CI](https://github.com/7Cass/HockPay/actions/workflows/ci.yml/badge.svg)](https://github.com/7Cass/HockPay/actions/workflows/ci.yml)

HockPay is a developer-first **simulated Pix payments platform**: a full-stack TypeScript monorepo with a payments API, an asynchronous worker, a merchant dashboard, a hosted checkout and an internal operator console.

> **No real money moves through HockPay.** Pix charges, payment links, checkout and withdrawals are simulated for development, demos and study. Pix is Brazil's instant payment system, so the product UI is in Brazilian Portuguese.

**Em português:** [como rodar, passo a passo](./docs/RUNBOOK.md) · [eventos e webhooks](./docs/EVENTS.md)

![Merchant dashboard overview](docs/assets/dashboard-overview.png)

## Highlights

- **Idempotent payments API.** `POST /api/v1/payments` requires an `Idempotency-Key`. Concurrency and Redis-unavailable scenarios each have a dedicated smoke test.
- **Reliable webhooks.** Events are written to a transactional outbox in the same database transaction as the state change, then delivered by a BullMQ worker with HMAC signatures, retries, a dead-letter queue and a per-destination circuit breaker in Redis. Every event shares a versioned envelope (`{ id, type, version, created_at, data }`) documented in an event catalog.
- **Ledger-based financials.** Each store has separate TEST and LIVE accounts with `pending`, `available` and `blocked` balances, plus refunds, receipts, bank accounts and simulated withdrawals that reserve balance through the ledger.
- **TEST/LIVE environments.** Stores start in TEST. LIVE requires operator approval, and the dashboard session carries the active environment.
- **Operator console.** A separate principal with its own authentication approves stores for LIVE, changes commercial terms, investigates stores and moves money on a store's behalf. Every decision is written to an append-only audit trail in the same transaction.
- **Risk engine.** A worker sweep over LIVE stores raises Suspeitas of five independent types (Volume, Valor atipico, Transacoes rapidas, Taxa de Recusa and Indice de Disputa) for the operator to confirm or dismiss. It only raises them: it never refuses a payment or suspends a store.
- **Clean architecture.** Domain rules, ports and use cases live in `packages/core`. Prisma repositories, a `UnitOfWork` and the other adapters live in `packages/infrastructure`.

## Architecture

```mermaid
flowchart LR
  subgraph Clients
    WEB["apps/web<br/>Angular dashboard + operator console"]
    CHK["apps/checkout<br/>Next.js hosted checkout"]
    INT["Merchant integrations<br/>(API keys)"]
  end

  API["apps/api<br/>NestJS REST API"]
  WRK["apps/worker<br/>NestJS + BullMQ"]
  PG[("PostgreSQL<br/>Prisma")]
  RD[("Redis")]
  HOOK["Merchant webhook endpoints"]

  WEB --> API
  CHK --> API
  INT --> API
  API -->|"state change + outbox event<br/>(same transaction)"| PG
  API -->|"jobs"| RD
  WRK -->|"dispatch outbox"| PG
  WRK <-->|"queues, circuit breaker"| RD
  WRK -->|"signed webhooks (HMAC)"| HOOK
```

## Tech Stack

| Layer                                   | Technologies                                                                |
| --------------------------------------- | --------------------------------------------------------------------------- |
| API and worker                          | Node.js, NestJS 11, BullMQ, Redis                                           |
| Data                                    | PostgreSQL 15, Prisma                                                       |
| Merchant dashboard and operator console | Angular 21, Tailwind CSS, in-house design system with light and dark themes |
| Hosted checkout                         | Next.js, React                                                              |
| Monorepo and tooling                    | TypeScript, pnpm workspaces, Turborepo, Docker Compose                      |
| Quality                                 | Jest, Vitest, API end-to-end tests, smoke test suites, GitHub Actions       |

## Monorepo Layout

| Path                      | Role                                                                                                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/api`                | REST API: auth, stores, products, payments, payment links, checkout sessions, webhooks, alerts, receipts, financials, bank accounts, withdrawals and operator endpoints. |
| `apps/worker`             | Async jobs: outbox dispatch, webhook delivery, alerts, expiration, settlement, simulated withdrawals, the risk sweep and cleanup.                                        |
| `apps/web`                | Landing page, auth, merchant dashboard and operator console (`/operator`).                                                                                               |
| `apps/checkout`           | Buyer checkout for checkout sessions and public payment links (`/pay/:token`).                                                                                           |
| `apps/demo-mediakit`      | Reference study case: a merchant integrating hosted checkout and signed webhooks.                                                                                        |
| `packages/core`           | Domain entities, errors, ports, services and use cases.                                                                                                                  |
| `packages/database`       | Prisma schema, migrations and client.                                                                                                                                    |
| `packages/infrastructure` | Prisma repositories, `UnitOfWork`, encryption, HMAC, webhook HTTP client and queue adapters.                                                                             |

## Quick Start

Requirements: Node.js 22.12 or newer, pnpm 9 and Docker.

```bash
pnpm install
docker compose -f infrastructure/docker/docker-compose.yml up -d --wait   # PostgreSQL + Redis
pnpm run db:generate
pnpm run db:migrate
pnpm run dev
```

The API runs at `http://localhost:3000/api/v1`. Copy `.env.example` to `.env` to start. Docker publishes PostgreSQL and Redis on `127.0.0.1` only; if port 5432 or 6379 is already taken locally, see the [Runbook setup](./docs/RUNBOOK.md#setup-local). Per-app environment variables are listed in the [Runbook](./docs/RUNBOOK.md#vari%C3%A1veis-de-ambiente-por-app).

To load a demo merchant with sample data:

```bash
pnpm run seed:demo --email you@example.com
```

The account has to exist. The script asks for its password and creates a store with six months of sales.

## Testing and CI

GitHub Actions runs on every pull request:

- a production dependency audit, lint and format checks;
- a full workspace build and a typecheck with specs included in `api`, `worker`, `checkout`, `core` and `infrastructure` (the Angular tests compile the web specs);
- unit tests for `core`, `infrastructure`, `api`, `worker`, the checkout, the root scripts and the Angular dashboard;
- API end-to-end tests;
- smoke suites against Dockerized PostgreSQL and Redis: database concurrency, idempotency (including Redis going down), the TEST/LIVE environment selector, webhook isolation, the operator console and credit card.

A smaller smoke suite (`p0`, `payment-link`) also runs daily on a schedule and on demand.

Run the same checks locally:

```bash
pnpm build
pnpm test
pnpm --filter @hockpay/api test:e2e
```

Smoke suites exercise full flows against running services:

```bash
pnpm run smoke:p0                 # core payment flow
pnpm run smoke:payment-link       # payment link lifecycle
pnpm run smoke:webhook-isolation  # a hanging webhook endpoint must not block other stores
pnpm run smoke:idempotency        # concurrent requests with the same Idempotency-Key
pnpm run smoke:db-concurrency     # database concurrency
pnpm run smoke:withdrawals        # withdrawal lifecycle
pnpm run smoke:operator           # operator console, including the risk engine recipes
pnpm run smoke:card               # credit card with test cards, on payments and checkout sessions
pnpm run smoke:system             # higher-volume system run
pnpm run smoke:docker             # starts PostgreSQL/Redis in Docker and runs the default suite
```

## Scope

Implemented and covered by tests:

- simulated Pix payments and payment links;
- simulated credit card payments, decided on the spot by a public catalog of test cards;
- simulated card disputes (chargebacks), with evidence, a response deadline and the operator's decision;
- checkout sessions and a product catalog;
- webhooks, alerts, receipts and refunds;
- financials and withdrawals;
- TEST/LIVE environments and the operator console;
- a risk engine that raises Suspeitas on LIVE activity for the operator (it never blocks a payment).

Out of scope for now:

- real card processing (credit card is simulated, with no acquirer);
- boleto and debit (modeled in the schema only; the API rejects them);
- automatic anti-fraud actions (the risk engine raises Suspeitas, the operator decides);
- marketplace and split payments.

[Current State](./docs/CURRENT_STATE.md) is the canonical, feature-by-feature status.

## Documentation

The detailed docs are written in Portuguese:

- [Current State](./docs/CURRENT_STATE.md): what the code does today
- [Product](./docs/PRODUCT.md)
- [Data Model](./docs/DATA_MODEL.md)
- [Event Catalog](./docs/EVENTS.md)
- [Runbook](./docs/RUNBOOK.md)
- [Target Architecture](./docs/TARGET_ARCHITECTURE.md)
- [Architecture decisions (ADRs)](./docs/adr/)
- [Open items](./GOAL.md)

## License

[MIT](./LICENSE)
