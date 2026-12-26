# Cada tipo de Suspeita e independente e grava a mesma evidencia, na unidade dele

Volume, valor atipico e transacoes rapidas seguem o mesmo molde: a medida da janela contra `max(k x media da loja, piso)`. Cada tipo tem a sua Suspeita aberta por loja, o seu corte de janela e a sua transacao na varredura, e nenhum cala o outro. Eles respondem a perguntas diferentes: quanto dinheiro entrou, quao fora do padrao foi um pagamento, quao rapido os pagamentos foram criados. Por isso o mesmo pico pode levantar duas Suspeitas da mesma loja, e a mesa decide cada uma.

A evidencia fica nas colunas que a Suspeita de volume ja tinha, e e o tipo que diz a unidade, a mesma para todas as colunas da linha. `measure`, `store_average`, `floor` e `threshold` sao centavos no volume e no valor atipico, e centesimos de pagamento nas transacoes rapidas: `2000` sao 20 pagamentos. `store_average` e sempre uma media da loja: por hora no volume, por pagamento no valor atipico e por 10 min nas transacoes rapidas. `reference` continua dizendo qual termo do `max` venceu. A API devolve os numeros crus com o `type`, e quem formata e a mesa.

Os centesimos existem porque a media das transacoes rapidas quase sempre fica abaixo de 1: uma loja com 3.000 pagamentos no mes faz 0,69 a cada 10 min. Em pagamentos inteiros ela seria gravada como 0 em quase toda Suspeita. Com a linha inteira em centesimos, "medida >= limiar gravado" continua exato em inteiros, como no volume.

## Considered Options

- **Um tipo cala o outro.** Uma prioridade entre os tipos poupa a mesa de ver a mesma loja duas vezes, mas a evidencia do tipo calado nunca e gravada, e o corte de janela dele passa a depender de outro tipo.
- **Evidencia em JSON.** Cada tipo teria a forma que quisesse. Em troca, o banco e a leitura deixam de ter os campos tipados, e isso para tres regras que cabem no mesmo molde.
- **Colunas por tipo.** Exige migration e cria colunas nulas a cada tipo novo.
- **Transacoes rapidas em pagamentos inteiros.** A media arredondada para baixo seria 0 em quase toda Suspeita. Guardar so a media em centesimos poria duas unidades na mesma linha.

Reabre quando um tipo nao couber no molde. A Taxa de Recusa, por exemplo, precisa do tamanho da amostra.

Emendada pela `0014`: a Taxa de Recusa tem amostra minima antes do molde e guarda o tamanho da amostra em `sample_size`, uma coluna nula que so ela preenche. O resto desta decisao continua valendo.

Emendada pela `0017`: no Indice de Disputa o Limiar e so o piso, e o corte da janela vale para as Disputas, e nao para as vendas.
