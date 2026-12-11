# A mesa age pelos use cases do lojista, nunca por caminho paralelo

As rotas de operador (leitura, saque, estorno, politica de saque) chamam os mesmos use cases do merchant, trocando so a origem do `storeId`, que vem do path. Um segundo caminho teria a propria nocao de limite, taxa, saldo e do que devolver, e divergiria. A mesa nao tem ajuste manual de saldo: todo movimento continua vindo de um fato do dominio.

- `environment` e obrigatorio nas rotas de operador e nao tem default. Quem investiga varias lojas e recebe o ledger TEST em silencio tira a conclusao errada com dado certo. Excecao: as rotas de Suspeita nao recebem `environment`, porque Suspeita so existe em LIVE (0011) e um parametro de um valor so seria ruido.
- As rotas de Disputa (0015) tem a fila de todas as lojas: ali `environment` e filtro opcional, porque a fila mistura os dois ledgers e cada item traz o proprio, e o detalhe e lido pelo id, que ja nomeia uma Disputa. A decisao move dinheiro e confirma o `environment` no corpo, como o estorno pela mesa: divergente, e recusada. A decisao e o fechamento do proprio dominio, com o motivo e a linha da trilha em volta, e nao um caminho paralelo de saldo.
- Segredo (secret de webhook, chave de API) nao sai. `operator-read-no-secrets.spec.ts` descobre as rotas por reflexao, porque uma lista escrita a mao mente na primeira rota nova. Chave Pix e documento do titular nao sao credencial.
- Rota de operador nao usa `@Idempotent()`: o interceptor tira a loja da sessao de merchant. A reserva e feita no controller, escopada na loja.
- Ao gravar antes/depois de um valor que ela mesma muda, a trilha le o "antes" travado.
