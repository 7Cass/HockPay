-- Condicao comercial por metodo (docs/adr/0016, spec #69).
--
-- A taxa e o prazo saem das tres colunas da loja e vao para uma tabela propria,
-- com uma linha por loja e metodo.

-- CreateTable
CREATE TABLE "store_commercial_terms" (
    "store_id" TEXT NOT NULL,
    "payment_method" "PaymentMethod" NOT NULL,
    "fee_percent" DECIMAL(5,2) NOT NULL,
    "fee_fixed" INTEGER NOT NULL,
    "release_days" INTEGER NOT NULL,

    CONSTRAINT "store_commercial_terms_pkey" PRIMARY KEY ("store_id","payment_method")
);

-- AddForeignKey
ALTER TABLE "store_commercial_terms" ADD CONSTRAINT "store_commercial_terms_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill: a loja que ja existe leva a condicao de hoje para os dois metodos.
-- Nenhum numero muda ate a mesa mudar.
INSERT INTO "store_commercial_terms" ("store_id", "payment_method", "fee_percent", "fee_fixed", "release_days")
SELECT s."id", m."method", s."fee_percent", s."fee_fixed", s."settlement_days"
FROM "stores" AS s
CROSS JOIN (VALUES ('PIX'::"PaymentMethod"), ('CREDIT_CARD'::"PaymentMethod")) AS m("method");

-- AlterTable
ALTER TABLE "stores"
    DROP COLUMN "fee_percent",
    DROP COLUMN "fee_fixed",
    DROP COLUMN "settlement_days";
