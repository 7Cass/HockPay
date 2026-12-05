-- Alerta por ambiente: cada alerta pertence a TEST ou a LIVE, no molde do
-- webhook (20261205120000_webhook_config_environment).
--
-- Ate aqui o alerta era da loja: um alerta criado numa sessao TEST recebia
-- eventos LIVE, e a sessao TEST listava, alterava, testava e reenviava alertas
-- que recebiam LIVE. A partir daqui o alerta so recebe evento do proprio
-- ambiente e so e visto por quem fala nele. Os logs de entrega nao ganham
-- coluna: herdam o ambiente pelo alerta.
--
-- Backfill: todo alerta existente vira TEST (decisao do produto). O DEFAULT da
-- coluna faz o backfill na mesma instrucao. Quem quiser aviso de evento LIVE
-- cria o alerta de novo numa sessao LIVE.

ALTER TABLE "alert_configs" ADD COLUMN "environment" "Environment" NOT NULL DEFAULT 'TEST';

-- Toda leitura agora filtra por loja e ambiente, e nenhuma por loja e ativo
-- sem ambiente: o indice antigo (loja, ativo) so custaria escrita.
DROP INDEX "alert_configs_store_id_is_active_idx";

CREATE INDEX "alert_configs_store_id_environment_is_active_idx" ON "alert_configs"("store_id", "environment", "is_active");
