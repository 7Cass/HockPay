-- O recibo diz o metodo do pagamento e, no cartao, a Bandeira e o final
-- (spec #49, ticket #51).
--
-- Como o resto do recibo, sao copiados do pagamento no instante da emissao.
-- A validade do cartao fica so no pagamento; o numero inteiro e o CVV nao tem
-- coluna em lugar nenhum (docs/adr/0013).
--
-- Os recibos que ja existem copiam o metodo e o cartao do proprio pagamento,
-- para que um cartao aprovado antes desta migracao tambem mostre "Visa final
-- 4242". Antes do cartao todo recibo era de Pix, que e o padrao da coluna.

-- AlterTable
ALTER TABLE "receipts"
    ADD COLUMN "payment_method" "PaymentMethod" NOT NULL DEFAULT 'PIX',
    ADD COLUMN "card_brand" "CardBrand",
    ADD COLUMN "card_last4" TEXT;

-- Backfill
UPDATE "receipts" AS r
SET "payment_method" = p."payment_method",
    "card_brand" = p."card_brand",
    "card_last4" = p."card_last4"
FROM "payments" AS p
WHERE p."id" = r."payment_id";
