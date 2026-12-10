# Hockpay - Pendencias

So o que esta em aberto, e por que esta parado. As decisoes que valem estao em
`docs/adr/`; o que ja foi feito esta no `git log`.

## Esperando decisao

- **Antifraude: taxa de falha espera spec propria.** O cartao LIVE ja existe
  (`docs/adr/0013`): um teste de cartao e o que a regra existiria para pegar, e cada
  Recusa grava o motivo em `failedReason` e o instante em `failed_at` (os FAILED de
  antes do cartao ficam nulos). Falta decidir a regra, e ela vai precisar do tamanho
  da amostra na evidencia (`0012`).
- **Editar cliente no dashboard.** `PATCH /customers/:externalId` existe na API e nao
  tem tela. Em estudo: e decisao de produto, nao acabamento.

## Achados sem dono

- **A API nao tem `trust proxy`.** Atras de um balanceador, todos os limites por IP
  (inclusive o de login) viram um balde so. Ligar quando o deploy existir.
- **Nada revoga access token em voo**, nem a decisao da mesa: quem rebaixa a sessao
  e o proximo refresh. Nao custa dinheiro (ver `docs/adr/0005` e `0006`).
- **Deletar store com saque falha**: `withdrawals.bank_account_id` e `RESTRICT`. A
  aplicacao nao deleta store.
- **Dependencias de dev com aviso de seguranca.** Sem versao corrigida ainda;
  atualizar quando sair.
