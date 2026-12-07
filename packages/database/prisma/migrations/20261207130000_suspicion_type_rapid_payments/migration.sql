-- Suspeita de Transacoes rapidas (docs/adr/0012, spec #45).
--
-- As colunas da Suspeita nao mudam: a evidencia tem a mesma forma, e o tipo
-- diz a unidade (centesimos de pagamento nas Transacoes rapidas: 2000 sao 20
-- pagamentos). O indice parcial de uma aberta por (loja, tipo) tambem nao muda
-- e passa a valer para o tipo novo.

-- AlterEnum
ALTER TYPE "SuspicionType" ADD VALUE 'RAPID_PAYMENTS';

-- A varredura conta os pagamentos LIVE criados de uma loja por created_at, em
-- qualquer status, como ja soma os pagos por paid_at.
-- CreateIndex
CREATE INDEX "payments_store_id_environment_created_at_idx" ON "payments"("store_id", "environment", "created_at");
