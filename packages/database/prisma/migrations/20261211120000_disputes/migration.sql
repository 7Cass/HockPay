-- Disputa de cartao (docs/adr/0015, spec #58, ticket #59).
--
-- O emissor contesta um pagamento de cartao confirmado. Uma Disputa por
-- pagamento, garantida pelo indice unico em payment_id. O valor e o bruto
-- ainda nao estornado na abertura, e a tarifa e a constante de 1.500
-- centavos, gravada na linha para o extrato e a tela nao dependerem do codigo
-- de hoje. A Evidencia e o desfecho ficam nulos ate acontecerem.
--
-- O ledger ganha tres tipos: DISPUTE_OPENED (disponivel para bloqueado),
-- DISPUTE_WON (bloqueado para disponivel) e DISPUTE_LOST (sai do bloqueado).
-- O disponivel da conta pode ficar negativo; nenhuma restricao do banco o
-- impedia, e a regra mora no dominio.
--
-- `payments.dispute_scheduled_at` nasce nulo e sem uso: o Cartao de teste que
-- contesta (ticket #60) marca ali quando a Disputa abre.

-- AlterEnum
ALTER TYPE "TransactionType" ADD VALUE 'DISPUTE_OPENED';
ALTER TYPE "TransactionType" ADD VALUE 'DISPUTE_WON';
ALTER TYPE "TransactionType" ADD VALUE 'DISPUTE_LOST';

-- CreateEnum
CREATE TYPE "DisputeStatus" AS ENUM ('OPEN', 'UNDER_REVIEW', 'WON', 'LOST');

-- CreateEnum
CREATE TYPE "DisputeReason" AS ENUM ('fraudulent', 'product_not_received', 'product_unacceptable', 'duplicate');

-- CreateEnum
CREATE TYPE "DisputeDecider" AS ENUM ('OPERATOR', 'SYSTEM', 'SIMULATION');

-- AlterTable
ALTER TABLE "payments" ADD COLUMN "dispute_scheduled_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "disputes" (
    "id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "environment" "Environment" NOT NULL,
    "payment_id" TEXT NOT NULL,
    "status" "DisputeStatus" NOT NULL DEFAULT 'OPEN',
    "reason" "DisputeReason" NOT NULL,
    "amount" INTEGER NOT NULL,
    "fee" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'BRL',
    "respond_by" TIMESTAMP(3) NOT NULL,
    "evidence_text" TEXT,
    "evidence_tracking_code" TEXT,
    "evidence_delivered_at" TIMESTAMP(3),
    "evidence_order_url" TEXT,
    "evidence_submitted_at" TIMESTAMP(3),
    "decided_by" "DisputeDecider",
    "decided_by_operator_id" TEXT,
    "decision_reason" TEXT,
    "decided_at" TIMESTAMP(3),
    "closed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "disputes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "disputes_payment_id_key" ON "disputes"("payment_id");

-- CreateIndex
CREATE INDEX "disputes_store_id_environment_created_at_idx" ON "disputes"("store_id", "environment", "created_at" DESC);

-- CreateIndex
CREATE INDEX "disputes_status_respond_by_idx" ON "disputes"("status", "respond_by");

-- AddForeignKey
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "disputes" ADD CONSTRAINT "disputes_decided_by_operator_id_fkey" FOREIGN KEY ("decided_by_operator_id") REFERENCES "operators"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
