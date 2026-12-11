# A Disputa retem do disponivel, o disponivel pode ficar negativo e a liberacao o compensa

O pagamento de cartao aprovado pode sofrer uma **Disputa**: o emissor contesta a compra depois. Aprovado e `CONFIRMED` ou `RELEASED`, ainda nao estornado por inteiro: a maioria das Disputas chega depois da liberacao, e e por isso que a retencao sai do disponivel, onde o dinheiro de um pagamento liberado ja esta. Na abertura, o valor bruto ainda nao estornado sai do disponivel e fica bloqueado, e a Tarifa de Disputa (1.500 centavos, constante, fora da Condicao comercial) sai do disponivel tambem. Ganhar devolve o valor do bloqueado ao disponivel; perder tira o valor do bloqueado de vez. A tarifa nunca volta, e perder nao devolve a taxa do pagamento, ao contrario do estorno. Os dois desvios sao de proposito: e assim nos gateways reais.

Isso emenda a regra da `Account`. Ate aqui nenhum saldo ficava negativo. Agora o `available`, e so ele, pode ficar negativo, e so por dois caminhos: a retencao da Disputa (`holdForDispute`) e a cobranca da tarifa (`chargeFee`). O `pending` e o `blocked` continuam nao negativos, e todo outro debito do disponivel (saque, estorno) continua exigindo saldo. O saque exige disponivel suficiente, entao um disponivel negativo o barra sem regra nova.

O `pending` nunca e tocado pela Disputa. O `pending` de um pagamento guarda so o liquido dele, e a liberacao e por pagamento: tirar a Disputa do `pending` tiraria o mesmo dinheiro duas vezes, uma na abertura e outra quando a liberacao achasse o `pending` menor.

A liberacao (o settlement e o `release` de TEST) nao muda o calculo: o liquido vai do `pending` para o `available` como sempre, e um disponivel negativo se cobre sozinho pela soma. Quando o disponivel estava negativo antes dela, a liberacao grava, alem do `PAYMENT_RELEASED`, um `NEGATIVE_COMPENSATED` informativo com `min(liberado, -disponivel anterior)`, referenciando o pagamento liberado. Esse lancamento nao move saldo: existe para o extrato contar a historia. Quem soma o ledger para reconstruir o saldo o ignora.

O ledger ganha `DISPUTE_OPENED`, `DISPUTE_WON` e `DISPUTE_LOST`, e a tarifa e um `FEE_CHARGED` com `referenceType` `DISPUTE`. O status do pagamento nao muda com a Disputa: ele continua `CONFIRMED` ou `RELEASED` e ganha um resumo `dispute { id, status, reason, amount }`, para quem ja trata `CONFIRMED` nao quebrar. O estorno de um pagamento com Disputa `OPEN`, `UNDER_REVIEW` ou `LOST` e 409 `PAYMENT_DISPUTED`; depois de `WON`, volta a valer sobre o nao estornado e sai de onde sempre saiu: do pendente num pagamento `CONFIRMED`, do disponivel num `RELEASED`.

## Considered Options

- **Debitar a Disputa do `pending` quando o pagamento ainda nao foi liberado.** Contaria a Disputa duas vezes, como dito acima, ou exigiria marcar o pagamento para a liberacao pular, que e o calculo da liberacao mudando por causa da Disputa.
- **Recusar a Disputa sem disponivel suficiente, ou limitar a retencao ao disponivel.** O emissor nao pergunta se a loja tem saldo. Uma loja que sacou tudo ficaria imune.
- **Uma conta de divida separada.** Mais um saldo para o lojista e para a mesa lerem, e o saque precisaria olhar dois numeros. O disponivel negativo e o mesmo efeito num numero que todos ja leem.
- **Compensar movendo saldo num lancamento proprio.** O `PAYMENT_RELEASED` ja move o dinheiro; um segundo lancamento que movesse contaria a cobertura duas vezes.

Reabre quando houver Disputa parcial, segunda rodada (pre-arbitration) ou tarifa por loja.
