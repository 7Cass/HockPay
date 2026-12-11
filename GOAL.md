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

## Disputa: o que falta e o que ficou de fora

A Disputa existe pela API, pela simulacao em TEST e pelo Cartao de teste `4000000000000259`, que o `DisputeJob` abre 2 minutos depois da aprovacao, perdendo no prazo as que ficam sem resposta (`docs/adr/0015`, spec #58). Proximos, nos tickets da spec: as telas do lojista (#61) e a decisao pela mesa (#62).

Fora da spec, para depois:

- Suspeita por taxa de Disputa no Motor de risco.
- Upload de arquivo como Evidencia.
- Disputa em Pix (MED).
- Tarifa de Disputa por loja ou por metodo.
- Segunda rodada de contestacao (pre-arbitration).
- Aviso ao lojista alem do webhook e do Alerta (e-mail, push).
- Disputa parcial.
- Abertura de Disputa pela mesa.
