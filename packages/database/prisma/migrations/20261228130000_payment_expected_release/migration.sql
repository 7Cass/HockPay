-- Data prevista da Liberacao, fixada no pagamento (docs/adr/0016, spec #69).
--
-- O pagamento passa a gravar ao nascer o Prazo de liberacao da loja
-- (`release_days`) e, na confirmacao, a data prevista
-- (`expected_release_at`). O SettlementJob libera por ela e deixa de ler o
-- prazo da loja.

-- AlterTable
ALTER TABLE "payments"
    ADD COLUMN "release_days" INTEGER,
    ADD COLUMN "expected_release_at" TIMESTAMP(3);

-- Backfill: quem ainda vai ser liberado recebe o prazo que a loja tem hoje,
-- que era o que o job leria. Os demais, inclusive os ja liberados, ficam nulos.
UPDATE "payments" AS p
SET "release_days" = s."settlement_days"
FROM "stores" AS s
WHERE s."id" = p."store_id"
  AND p."status" IN ('PENDING', 'CONFIRMED');

-- A mesma conta de `expectedReleaseDate`, no core: com 0 dias, a propria
-- confirmacao; senao, a virada do dia em Brasilia. As colunas sao UTC sem
-- fuso, entao a ida e a volta dizem os dois fusos e nao dependem do fuso da
-- sessao. O comeco do dia vem antes das 24 horas cheias da regra antiga, entao
-- nenhuma Liberacao atrasa.
UPDATE "payments"
SET "expected_release_at" = CASE
    WHEN "release_days" = 0 THEN "paid_at"
    ELSE (
        date_trunc('day', "paid_at" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo')
        + make_interval(days => "release_days")
    ) AT TIME ZONE 'America/Sao_Paulo' AT TIME ZONE 'UTC'
END
WHERE "status" = 'CONFIRMED'
  AND "paid_at" IS NOT NULL;

-- CreateIndex
CREATE INDEX "payments_store_id_status_expected_release_at_id_idx" ON "payments"("store_id", "status", "expected_release_at", "id");
