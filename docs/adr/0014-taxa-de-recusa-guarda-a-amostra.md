# A Taxa de Recusa so e julgada com amostra minima, e a amostra fica numa coluna nula

A Taxa de Recusa e o primeiro tipo de Suspeita que nao cabe no molde puro da `0012`. Uma taxa sem o tamanho da amostra nao diz nada: 1 Recusa em 1 tentativa ja e 100%, e 7 em 10 nao e o mesmo que 140 em 200. Entao este tipo tem uma condicao antes do molde, e a evidencia dele guarda um numero que os outros nao tem.

A condicao e a amostra minima: com menos de 10 tentativas de cartao LIVE na janela, a varredura nao levanta nada, qualquer que seja a taxa. Na historia vale o mesmo corte, mas o efeito e outro: com menos de 10 tentativas nos 30 dias antes da janela, a taxa historica vale 0 e o piso de 50% vence. Passada a amostra, o resto e o molde de sempre: a medida da janela, `floor(10000 x recusas / tentativas)`, contra `max(teto(2 x taxa historica), 5000)`. Uma loja que vive acima de 50% de Recusa tem Limiar acima de `10000` e nunca dispara: para ela, recusar e o normal.

A evidencia continua nas colunas da `0012`, numa unidade so para a linha, que aqui e **pontos-base**: `7000` sao 70%. Inteiros mantem "medida >= limiar gravado" exato, como nos outros tipos. Os pagamentos da evidencia sao as Recusas da janela. O tamanho da amostra, as tentativas da janela, vai para uma coluna nova, `sample_size`, inteira e nula, que so a Taxa de Recusa preenche. A API a devolve como `sampleSize` ao lado dos numeros crus, e a mesa le "70% (7 de 10 tentativas)".

Esta ADR emenda a `0012` so nesse ponto. A independencia entre os tipos, o corte de janela por tipo e a unidade unica por linha continuam valendo.

## Considered Options

- **Evidencia em JSON.** Caberia a amostra e qualquer coisa que o proximo tipo quisesse, mas a `0012` ja recusou: o banco e a leitura perdem os campos tipados por causa de um numero.
- **Calcular a amostra na leitura, a partir dos pagamentos.** A Suspeita e uma foto: um pagamento estornado ou um tipo que mude depois mudaria a evidencia. E as tentativas aprovadas nao estao em `payment_ids`, entao a contagem nem e possivel sem guardar mais ids.
- **Guardar a amostra e nao a taxa.** A medida, o Limiar e a Referencia deixariam de estar na unidade de uma comparacao, e "medida >= limiar" deixaria de ser a regra lida direto da linha.
- **Sem amostra minima, so com o piso.** Uma loja nova com 1 cartao recusado levantaria uma Suspeita de 100%.

Emendada pela `0017`: o Indice de Disputa tambem preenche `sample_size`, com os cartoes aprovados. A amostra minima dele e de Disputas, e nao de tentativas.

Reabre quando outro tipo precisar de um numero que nao seja da mesma unidade da linha.
