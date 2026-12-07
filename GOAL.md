# Hockpay - Pendencias

So o que esta em aberto, e por que esta parado. As decisoes que valem estao em
`docs/adr/`; o que ja foi feito esta no `git log`.

## Esperando decisao

- **Antifraude: valor atipico e transacoes rapidas.** A primeira fatia (volume, spec
  #41) esta feita: motor, Suspeita e resolucao pela mesa. As regras dos dois tipos
  estao decididas (`docs/adr/0012`, vocabulario em `GLOSSARY.md`), e falta virarem spec.
- **Antifraude: taxa de falha espera cartao em LIVE.** Em LIVE so existe Pix
  (`CreatePaymentUseCase` recusa os outros metodos), e uma falha de Pix e o proprio
  lojista dizendo que o pagamento falhou. Nao ha emissor recusando nem teste de cartao,
  que e o que a regra existiria para pegar. Quando voltar, vai precisar do instante da
  falha (payments nao tem `failed_at`) e do tamanho da amostra na evidencia (`0012`).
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
