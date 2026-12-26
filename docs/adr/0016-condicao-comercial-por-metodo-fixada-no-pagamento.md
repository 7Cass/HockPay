# A condicao comercial e por metodo, e cada pagamento nasce com a taxa e o prazo dele

A Condicao comercial da loja tem uma linha por metodo de pagamento, Pix e cartao, cada uma com taxa percentual, taxa fixa e **Prazo de liberacao**. A mesa muda a condicao inteira de uma vez, com um motivo: nao ha setter solto nem mudanca de uma linha so, para a Trilha carregar as duas linhas dos dois lados. A faixa (0-10%, 0-1000 centavos, 0-90 dias) e a mesma para todo metodo, protege contra erro de digitacao e nao e regra de mercado. As linhas ficam numa tabela propria, uma por loja e metodo, e um metodo novo e mais uma linha.

A taxa e o prazo sao gravados no pagamento quando ele nasce, e mudar a condicao so alcanca pagamento novo. Na confirmacao o pagamento ganha a data prevista da **Liberacao**: a virada do dia, no calendario de Brasilia, tantos dias corridos depois quanto o prazo mandar; com prazo de 0 dias, a propria confirmacao. A liberacao olha so essa data, e nao a loja. E isso que deixa o lojista e o integrador verem quando cada venda cai. O custo e que a mesa nao consegue mais antecipar o que ja esta em `pending` encurtando o prazo.

## Considered Options

- **Uma condicao so, com o prazo lido da loja na hora de liberar.** Era assim ate aqui, na `0008`, que esta substitui. Encurtar o prazo antecipava o que ja estava pendente e alongar o segurava, entao nenhuma tela podia prometer uma data. E Pix e cartao pagavam a mesma taxa e tinham o mesmo prazo, ao contrario de um gateway real como a [Stripe](https://stripe.com/br/payments/pricing).
- **Prazo em blocos de 24 horas.** Tambem era assim. Com a liberacao a meia-noite, um Pix pago na segunda as 10h com prazo de 1 dia so caia na quarta. A data dependia da hora da venda e do relogio do servidor.
- **Tres colunas a mais na loja por metodo.** Cada metodo novo exigiria migration e mais tres campos em toda leitura da loja.

Reabre com parcelamento, em que um pagamento tem varias datas de Liberacao, com antecipacao de recebiveis ou com prazo em dias uteis.
