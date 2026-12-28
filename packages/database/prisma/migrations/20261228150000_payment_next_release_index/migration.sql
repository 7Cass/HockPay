-- A proxima Liberacao, ao lado do saldo (docs/adr/0016, spec #69, ticket #71).
--
-- `GET /accounts/me` e a Visao geral leem a data prevista mais proxima entre os
-- `CONFIRMED` da loja num ambiente, e somam os que caem naquele dia. O indice
-- do SettlementJob nao tem o ambiente: com ele, uma loja que so tem pagamento
-- em TEST faria a leitura do LIVE andar por todos eles.

-- CreateIndex
CREATE INDEX "payments_store_id_environment_status_expected_release_at_idx" ON "payments"("store_id", "environment", "status", "expected_release_at");
