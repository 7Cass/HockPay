# Condicao comercial muda como um objeto, com faixa na entidade

`Store.updateCommercialTerms` move `feePercent`, `feeFixed` e `settlementDays` juntos: nao ha setter solto nem mudanca parcial, para a trilha carregar a condicao inteira dos dois lados. A faixa (0-10%, 0-1000 centavos, 0-90 dias) protege contra erro de digitacao, e nao e regra de mercado.

A taxa nao e retroativa, porque `Payment.fee` e gravado na criacao. `settlementDays` e: ele e lido pelo `SettlementJob` na hora de liberar, entao encurtar o prazo antecipa o que ja esta em `pending`.
