-- Cartao de credito pela API (docs/adr/0013, spec #49).
--
-- O cartao e autorizado na hora pelo catalogo de Cartoes de teste e nasce
-- CONFIRMED ou FAILED. Dele so ficam a Bandeira, os 4 ultimos digitos e a
-- validade; o numero inteiro e o CVV nao tem coluna. As colunas sao nulas e so
-- ficam preenchidas em CREDIT_CARD.
--
-- O cartao nao expira, entao `expires_at` passa a aceitar nulo. Os jobs de
-- expiracao filtram `expires_at < now()`, que ja deixa o nulo de fora.
--
-- `failed_at` e gravado em toda transicao para FAILED dali em diante, Pix ou
-- cartao. Sem backfill: os FAILED antigos ficam nulos.

-- CreateEnum
CREATE TYPE "CardBrand" AS ENUM ('VISA', 'MASTERCARD');

-- AlterTable
ALTER TABLE "payments"
    ADD COLUMN "card_brand" "CardBrand",
    ADD COLUMN "card_last4" TEXT,
    ADD COLUMN "card_exp_month" INTEGER,
    ADD COLUMN "card_exp_year" INTEGER,
    ADD COLUMN "failed_at" TIMESTAMP(3),
    ALTER COLUMN "expires_at" DROP NOT NULL;
