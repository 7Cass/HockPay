-- Cartao no checkout hospedado (spec #49, ticket #52).
--
-- A checkout session declara os metodos que o comprador pode escolher. O
-- padrao e so Pix, entao toda sessao existente e toda criada sem
-- `paymentMethods` continua como antes.
--
-- Um cartao recusado nao fecha a sessao: cada tentativa vira um pagamento
-- ligado a sessao que o originou por `checkout_session_id`. O `payment_id` da
-- sessao continua unico e aponta so o pagamento que a fechou (cartao aprovado
-- ou Pix gerado). Sem backfill: os pagamentos antigos ficam sem a ligacao.

-- AlterTable
ALTER TABLE "checkout_sessions" ADD COLUMN "payment_methods" "PaymentMethod"[] DEFAULT ARRAY['PIX']::"PaymentMethod"[];

-- AlterTable
ALTER TABLE "payments" ADD COLUMN "checkout_session_id" TEXT;

-- CreateIndex
CREATE INDEX "payments_checkout_session_id_idx" ON "payments"("checkout_session_id");

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_checkout_session_id_fkey" FOREIGN KEY ("checkout_session_id") REFERENCES "checkout_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;
