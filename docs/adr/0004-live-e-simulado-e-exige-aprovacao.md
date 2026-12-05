# LIVE tambem e simulado, e so a mesa abre a porta

LIVE e simulado como TEST, mas liberado so para loja com `liveStatus === APPROVED` (opcao B de 2026-09-06). Havia duas alternativas: deixar LIVE vazio ate existir adquirente, o que tornaria a aprovacao uma cerimonia sem efeito, ou fazer a mesa registrar entrada de dinheiro, o que daria ao operador poder sobre saldo. A diferenca que o produto ensina entre TEST e LIVE e **quem pode operar e sob que cerimonia**, e nao de onde vem o dinheiro.

- TEST nunca consulta habilitacao, em nenhum dos cinco estados.
- `liveStatus` e um enum (`NOT_REQUESTED`, `PENDING`, `APPROVED`, `REJECTED`, `SUSPENDED`). As transicoes moram em `Store` (`requestLive`, `approveLive`...). O operador nao aprova quem nunca pediu, e o lojista nao sai de `SUSPENDED` sozinho.
- A decisao da mesa exige `reason`, checado no use case e nao no DTO, porque um cliente HTTP direto nao passa pela tela.
- A tela nunca mostra LIVE sem o rotulo "simulado".
- `isApproved` foi removido, e nao reaproveitado como kill-switch: um campo sempre `true` ao lado de `liveStatus` seria escolhido errado pela proxima pessoa.

Reabre com adquirente de verdade.
