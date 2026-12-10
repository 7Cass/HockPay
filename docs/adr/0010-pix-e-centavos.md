# So Pix e escrito, e dinheiro e inteiro em centavos

O enum `PaymentMethod` mantem cartao, boleto e debito para ler linhas antigas, mas `POST /payments` recusa qualquer metodo que nao seja `PIX`. Aceitar e gerar QR Pix fazia o integrador achar que tinha criado uma cobranca de cartao. Reabre quando existir processador para o metodo.

Valores sao `number` em centavos inteiros, e as invariantes ficam em entidades e policies. O VO `Money` foi removido em vez de adotado pela metade: ele nao aceitava zero, entao nao representava saldo nem taxa.

Reaberto para cartao de credito em `0013`: `POST /payments` aceita `PIX` e `CREDIT_CARD`, e segue recusando boleto e debito.
