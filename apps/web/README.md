# `@hockpay/web`

Aplicação Angular principal do Hockpay. Ela reúne a landing, a entrada do lojista (login e cadastro), o console do lojista e a mesa de operação num único app.

## Estado Atual

- Angular 21
- `provideZonelessChangeDetection`
- Tailwind CSS v4 (só os tokens e utilitários da landing; cada superfície tem a própria camada de design)
- Porta padrão de desenvolvimento: `4200`

## Pastas por quem entra

O código de tela fica em `src/app/`, numa pasta por quem entra ([ADR 0009](../../docs/adr/0009-web-pastas-por-quem-entra.md)). Cada uma fala com o resto do app por um arquivo só, `domain/api-contracts.ts`, e um `boundary.spec.ts` na pasta garante isso.

| Pasta       | Quem entra                                                         | Rotas                      |
| ----------- | ------------------------------------------------------------------ | -------------------------- |
| `visitor/`  | quem chega sem sessão                                              | `/`, `/login`, `/register` |
| `merchant/` | o lojista                                                          | `/dashboard/**`            |
| `admin/`    | o operador da mesa                                                 | `/operator/**`             |
| `core/`     | ninguém: encanamento HTTP, DTOs da API, sessão do lojista e guards | —                          |

O console do lojista tem quatro camadas numa direção só (`domain` <- `data` <- `ui` <- `pages`), declaradas em `merchant/merchant.routes.ts`: visão geral, pagamentos, links de pagamento, comprovantes, clientes, produtos, saldo e extrato, saques, API, webhooks, alertas e configurações.

## Estilo

- `src/styles.css` traz o Tailwind, os tokens da landing (carvão e osso) e importa `admin/admin.css` e `merchant/merchant.css`.
- Classe global só com prefixo de superfície (`adm-`, `mer-`, `lp-`); o resto é CSS de componente, encapsulado.
- O tema da mesa e o do console moram na raiz de cada um (`.adm-root`, `.mer-root`), nunca em `:root`, porque os dois dividem a origem.

## Observações

- O app assume integração com a API principal em `http://localhost:3000/api/v1` por meio dos serviços Angular.
- Products e uma area CRUD real; checkout sessions com items permanecem API-first no MVP.
- Settings edita nome publico e cidade do EMV; nao e painel de taxa, prazo de liberacao ou aprovacao.

## Documentação Canônica

- [Estado atual](../../docs/CURRENT_STATE.md)
- [Produto](../../docs/PRODUCT.md)
- [Runbook](../../docs/RUNBOOK.md)

## Scripts

```bash
pnpm dev
pnpm build
pnpm test
```

[Voltar ao README raiz](../../README.md)
