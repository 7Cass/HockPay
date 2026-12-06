# O motor de risco so sinaliza, e e um modulo varrido pelo worker

O motor de risco levanta Suspeitas e nao age: nao recusa pagamento, nao segura liquidacao e nao suspende loja. Quem age e o operador, pelos poderes que ja existem, com motivo e trilha. Um motor que segura dinheiro teria um poder que nem a mesa tem (0007), e sem humano no meio.

Sem decisao no caminho do pagamento, nao sobra razao para ele ser servico. O mercado separa o antifraude pelo scoring sincrono com orcamento de latencia, por time e stack proprios ou por ser de terceiro, e nada disso vale aqui. Entao ele e um modulo de dominio em `packages/core`, disparado por uma varredura periodica no worker, com o `cron-guard` dos outros jobs. O que o cron faz e chamar o modulo; extrair um servico mudaria quem chama, e nao as regras.

## Considered Options

- **Servico separado.** Rede, deploy e contrato entre servicos para quatro consultas sobre dados do mesmo banco, sem ninguem no sandbox perceber a diferenca.
- **Consumir o outbox.** Os tipos de Suspeita sao padroes numa janela, e nao reacao a um evento; e o outbox e o contrato publico de webhook do lojista, que o motor passaria a prender.

Reabre quando o motor precisar decidir no caminho do pagamento.
