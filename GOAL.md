# Hockpay - Pendencias

So o que esta em aberto, e por que esta parado. As decisoes que valem estao em
`docs/adr/`; o que ja foi feito esta no `git log`.

## Esperando decisao

- **Antifraude** (o ultimo poder da mesa que falta). PRD na issue #41, em triagem; a
  forma esta em `docs/adr/0011` e o vocabulario em `GLOSSARY.md`. Falta fixar os
  limiares e a cadencia da varredura.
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
