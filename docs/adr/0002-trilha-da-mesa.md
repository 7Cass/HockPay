# A trilha da mesa so se escreve pela transacao, e nao tem retencao

`IOperatorAuditLogRepository` tem `append`, `list` e `count`: nada de `update` ou `delete`. Ele so existe dentro de `ITransactedRepositories`, entao uma linha so e gravada na mesma transacao da mudanca que descreve. Auditoria que pode falhar sozinha conta uma historia diferente da que aconteceu.

- **Leitura entra por investigacao, nao por request.** `GET /operator/stores/:id` grava `store.investigated`; as sub-leituras (payments, ledger, timeline...) sao puras. Um `GET` que escreve e deliberado: um `POST /investigate` separado registraria so quem foi educado. A linha nao e deduplicada; recarregar grava outra.
- **O pedido do lojista nao entra.** `operatorId` e obrigatorio, e um id sintetico viraria a trilha numa timeline de qualquer um. O pedido de LIVE fica em `Store.liveStatusChangedAt`.
- **O motor de risco nao entra**, pela mesma razao. Ele levanta alertas em tabela propria; na trilha entra o que o operador decide sobre o alerta. Assim o volume da trilha acompanha o trabalho da mesa, e nao o trafego de pagamentos.
- **Sem retencao nem purga.** A trilha cresce para sempre, o que e aceitavel num simulador local. Reabre com instancia hospedada ou multiusuario, quando retencao (e MFA) deixam de ser opcionais.
