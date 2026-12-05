# O ledger e separado por ambiente na conta, e so na conta

Cada loja tem duas `Account`, uma por `(storeId, environment)`, criadas juntas. `Transaction` nao tem coluna de ambiente: ela pendura na conta, e uma segunda fonte de verdade poderia divergir. Saque, pagamento e payment link gravam o ambiente; `Customer`, `BankAccount`, `Receipt` e `Refund` sao da loja (store-wide) e herdam o ambiente de quem os referencia.

A porta do repositorio nao aceita resolver conta sem ambiente: `findByStoreId` foi **removido**, e nao ganhou parametro opcional. Assim o compilador apontou cada caminho a migrar, em vez de uma revisao linha a linha. Vale como padrao para a proxima mudanca de assinatura que mexa em dinheiro.
