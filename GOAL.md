# Hockpay - Pendencias

So o que esta em aberto, e por que esta parado. As decisoes que valem estao em
`docs/adr/`; o que ja foi feito esta no `git log`.

## Achados sem dono

- **A API nao tem `trust proxy`.** Atras de um balanceador, todos os limites por IP
  (inclusive o de login) viram um balde so. Ligar quando o deploy existir.
- **Nada revoga access token em voo**, nem a decisao da mesa: quem rebaixa a sessao
  e o proximo refresh. Nao custa dinheiro (ver `docs/adr/0005` e `0006`).
- **Deletar store com saque falha**: `withdrawals.bank_account_id` e `RESTRICT`. A
  aplicacao nao deleta store.
- **Dependencias de dev com aviso de seguranca.** Sem versao corrigida ainda;
  atualizar quando sair.

## Disputa: o que ficou de fora

A spec #58 esta toda entregue (`docs/adr/0015`). Fora dela, para depois:

- Suspeita por taxa de Disputa no Motor de risco.
- Upload de arquivo como Evidencia.
- Disputa em Pix (MED).
- Tarifa de Disputa por loja ou por metodo.
- Segunda rodada de contestacao (pre-arbitration).
- Aviso ao lojista alem do webhook e do Alerta (e-mail, push).
- Disputa parcial.
- Abertura de Disputa pela mesa.
