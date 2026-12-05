# Operador e um principal separado do merchant

O operador tem tabela propria (`Operator`, sem relacao com `Merchant`), segredo de JWT proprio (`OPERATOR_JWT_SECRET`) e cookies proprios (`hockpay_op_*`). A alternativa, uma coluna `role` em `Merchant`, deixaria um merchant comprometido a um `UPDATE` do acesso total. Com segredos distintos, um token de um lado nao verifica no outro, mesmo que alguem esqueca de checar `aud`.

- `@OperatorRoute()` tira a rota do guard global de merchant **e** instala o `OperatorAuthGuard`; `operator-routes.spec.ts` falha se uma rota do modulo escapar disso.
- API key nunca autentica operador, e o operador nao tem papeis: todo operador e o mesmo ate existir um poder que valha separar.
- O provisionamento e feito por CLI (`pnpm operator:create`), sem cadastro publico e sem operador criado no boot.
