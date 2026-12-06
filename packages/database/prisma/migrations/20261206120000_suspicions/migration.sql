-- Suspeitas do motor de risco (docs/adr/0011, spec #41).
--
-- O motor varre o movimento LIVE das lojas aprovadas e levanta uma Suspeita
-- quando o valor pago na janela passa do limiar. A evidencia e congelada aqui:
-- valores em centavos e os ids dos pagamentos, sem FK, porque e a foto do que
-- o motor viu. O veredito da mesa e o proprio status; motivo, operador e
-- instante ficam nulos ate a resolucao. O motor nao escreve na trilha.
--
-- Sem retencao, como a trilha (docs/adr/0002).

-- CreateEnum
CREATE TYPE "SuspicionType" AS ENUM ('VOLUME');

-- CreateEnum
CREATE TYPE "SuspicionStatus" AS ENUM ('OPEN', 'CONFIRMED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "SuspicionReference" AS ENUM ('STORE_AVERAGE', 'FLOOR');

-- CreateTable
CREATE TABLE "suspicions" (
    "id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "type" "SuspicionType" NOT NULL,
    "status" "SuspicionStatus" NOT NULL DEFAULT 'OPEN',
    "measure" BIGINT NOT NULL,
    "store_average" BIGINT NOT NULL,
    "floor" BIGINT NOT NULL,
    "threshold" BIGINT NOT NULL,
    "reference" "SuspicionReference" NOT NULL,
    "window_start" TIMESTAMP(3) NOT NULL,
    "window_end" TIMESTAMP(3) NOT NULL,
    "payment_ids" TEXT[],
    "reason" TEXT,
    "resolved_by_id" TEXT,
    "resolved_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "suspicions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "suspicions_status_created_at_idx" ON "suspicions"("status", "created_at");

-- CreateIndex
CREATE INDEX "suspicions_store_id_created_at_idx" ON "suspicions"("store_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "suspicions_store_id_type_window_end_idx" ON "suspicions"("store_id", "type", "window_end" DESC);

-- A varredura soma o LIVE de uma loja por paid_at.
-- CreateIndex
CREATE INDEX "payments_store_id_environment_paid_at_idx" ON "payments"("store_id", "environment", "paid_at");

-- AddForeignKey
ALTER TABLE "suspicions" ADD CONSTRAINT "suspicions_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "suspicions" ADD CONSTRAINT "suspicions_resolved_by_id_fkey" FOREIGN KEY ("resolved_by_id") REFERENCES "operators"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- No maximo uma Suspeita aberta por loja e tipo. E a defesa do banco por baixo
-- da trava distribuida do cron: duas varreduras simultaneas nao levantam duas.
-- O Prisma nao declara indice parcial; o schema so o cita num comentario.
CREATE UNIQUE INDEX "suspicions_one_open_per_store_type_idx"
ON "suspicions" ("store_id", "type")
WHERE "status" = 'OPEN';
