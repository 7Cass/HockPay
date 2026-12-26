# O cartao e decidido na hora pelo Cartao de teste, e o numero nunca e guardado

Cartao de credito e a vista, com captura automatica, e a autorizacao e sincrona: o `POST /payments` ja volta com o pagamento aprovado (`CONFIRMED`) ou recusado (`FAILED`, com o motivo da Recusa em `failedReason`). Quem decide e o numero, num catalogo publico e fechado de oito **Cartoes de teste**: um Visa e um Mastercard que aprovam, um para cada motivo de Recusa (`insufficient_funds`, `stolen_card`, `incorrect_cvc`, `expired_card`, `generic_decline`) e o `4000000000000259`, que aprova e e contestado depois (`0015`). O catalogo e o mesmo em TEST e em LIVE, porque LIVE tambem e simulado (`0004`); o que separa os dois continua sendo a habilitacao da loja, e nao de onde vem o resultado.

A ordem das checagens e contrato. Formato invalido (Luhn, mes, ano, CVV, titular) e `422` `INVALID_CARD`; numero fora do catalogo e `422` `UNKNOWN_TEST_CARD`; validade no passado recusa com `expired_card`, qualquer que seja o numero; o resto e o que o catalogo diz. Os dois primeiros sao erro de quem integra e nao criam pagamento. A Recusa e resposta do emissor: `201` com o pagamento `FAILED`, porque a requisicao estava certa. Um numero de verdade nunca passa da porta, e essa e a guarda do simulador.

Do cartao o Hockpay guarda so a **Bandeira**, os 4 ultimos digitos e a validade, em colunas tipadas do pagamento. O numero inteiro e o CVV nao tem coluna, nao entram em resposta, evento ou log, e o request so deixa no banco o hash que a idempotencia ja guardava. Um replay devolve a resposta guardada e nao autoriza de novo.

O cartao nao passa por `PENDING`, nao cria cobranca Pix e nao expira (`expires_at` nulo). Aprovado segue o acerto do Pix confirmado, com a taxa e o prazo da linha do cartao na condicao comercial (`0016`); recusado nao toca no ledger. Como o resultado ja foi decidido, as simulacoes `confirm`, `fail` e `expire` recusam cartao com `409`; `release` continua valendo.

## Considered Options

- **Autorizacao assincrona (PENDING e depois webhook).** E como alguns adquirentes respondem, mas obriga o integrador a esperar um evento para um resultado que o simulador ja sabe, e cria um `PENDING` que ninguem resolve.
- **Resultado pelo valor (centavos magicos) ou por campo de controle.** Deixa o integrador mandar um cartao qualquer, inclusive um de verdade, e o simulador teria que aceita-lo. O catalogo fechado recusa tudo que nao e de teste.
- **Recusar Cartao de teste em LIVE.** Deixaria LIVE sem cartao ate existir adquirente, como era o Pix antes de `0004`.
- **Guardar o cartao em JSON (`payment_details`) ou tokenizado.** O JSON esconde o modelo e abre a porta para o numero entrar por engano. Token so faz sentido com cobranca recorrente, que esta fora do escopo.

Emendada pela `0015`: o oitavo Cartao de teste, `4000000000000259`, aprova como os outros e agenda uma Disputa para 2 minutos depois da aprovacao, que o `DisputeJob` abre em TEST e em LIVE. O resto desta decisao continua valendo.

Emendada pela `0016`: o cartao tinha a mesma taxa e o mesmo prazo do Pix, e passou a ter os dele.

Reabre com adquirente de verdade.
