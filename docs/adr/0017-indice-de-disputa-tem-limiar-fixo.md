# O Indice de Disputa tem Limiar fixo e divide as Disputas novas pelas vendas de 30 dias

O Indice de Disputa e o quinto Tipo de Suspeita: as Disputas LIVE abertas nos ultimos 30 dias, divididas pelos cartoes LIVE aprovados nos mesmos 30 dias. A Disputa conta na data em que abriu, e nao na da venda, e conta qualquer que seja o desfecho. A evidencia fica nas colunas da `0012`, em pontos-base, com a amostra da `0014`, que aqui sao os cartoes aprovados. O tipo foge do molde em tres pontos.

O Limiar e so o piso, 150 pontos-base (1,5%). Nos outros tipos a Media da loja sobe o Limiar, porque o normal de uma loja nao e suspeito. Aqui isso protegeria a pior loja: quem vive com 3% de Disputas so dispararia em 6%. 1,5% e o nivel em que a [Mastercard enquadra uma loja por excesso de contestacoes](https://merchantservices.chase.com/content/dam/jpm/merchant-services/documents/payment-network-updates/MC_ExcessiveChargebacks_FAQ_02092022.pdf). A Media, o indice dos 30 dias antes da janela, fica na evidencia so para leitura.

O corte da janela vale para as Disputas, e nao para as vendas. Depois de uma Suspeita so contam as Disputas abertas desde que ela foi levantada, como nos outros tipos, mas as vendas continuam sendo as dos 30 dias inteiros. Cortar as duas daria 3% a uma loja de 1.000 cartoes por mes com 3 Disputas novas em 3 dias, que sao 0,3% do mes.

A amostra minima e de Disputas, e nao de vendas: com menos de 3 na janela nada dispara. Vendas nao tem minimo, porque o caso mais grave e a loja que vendeu, sacou e sumiu, e as Disputas dela chegam sem venda nenhuma no periodo. Sem venda o indice vale 100%, que e tambem o teto dele.

## Considered Options

- **O molde puro da `0012`, com a Media subindo o Limiar.** A loja com mais Disputas seria a mais dificil de sinalizar.
- **Cortar as vendas junto com as Disputas.** Dispensaria regra propria, mas a Suspeita voltaria poucos dias depois de encerrada, por falta de vendas no denominador.
- **Minimo de vendas, como as tentativas na Taxa de Recusa.** Calaria a loja que sumiu.
- **Dividir pelas vendas do mes anterior, como a Mastercard.** A mesa leria dois periodos na mesma linha, e uma loja no primeiro mes cairia em 100% com 3 Disputas.
- **Descontar a Disputa ganha.** Ela foi uma contestacao do mesmo jeito, e na Mastercard contestar nao a tira da conta.

Reabre com Disputa em Pix (MED), que pede outro denominador.
