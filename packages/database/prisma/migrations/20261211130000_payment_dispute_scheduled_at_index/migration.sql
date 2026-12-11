-- Cartao de teste que contesta e DisputeJob (spec #58, ticket #60).
--
-- O Cartao de teste 4000000000000259 grava em `payments.dispute_scheduled_at`
-- quando a Disputa abre, e o DisputeJob procura os marcadores vencidos a cada
-- minuto. Quase todo pagamento tem o marcador nulo, e o job apaga o que ja
-- usou; o indice deixa a busca andar so pelos poucos preenchidos.

-- CreateIndex
CREATE INDEX "payments_dispute_scheduled_at_idx" ON "payments"("dispute_scheduled_at");
