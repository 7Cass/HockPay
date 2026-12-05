-- Webhook por ambiente: cada config pertence a TEST ou a LIVE.
--
-- Ate aqui o config era da loja, e uma chave TEST criava, trocava a URL,
-- desativava, lia os logs e reenviava entregas de um destino que recebia
-- eventos LIVE (e vice-versa). A partir daqui o config so recebe evento do
-- proprio ambiente e so e visto por quem fala nele.
--
-- Backfill: todo config existente vira TEST (decisao do produto). O DEFAULT da
-- coluna faz o backfill na mesma instrucao. Quem precisar de um destino LIVE
-- cria de novo com uma chave LIVE -- e recebe um secret novo, o que e o certo
-- para um destino que passa a receber dinheiro de verdade.

ALTER TABLE "webhook_configs" ADD COLUMN "environment" "Environment" NOT NULL DEFAULT 'TEST';

CREATE INDEX "webhook_configs_store_id_environment_is_active_idx" ON "webhook_configs"("store_id", "environment", "is_active");
