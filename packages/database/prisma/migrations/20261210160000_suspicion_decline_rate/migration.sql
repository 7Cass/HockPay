-- Suspeita de Taxa de Recusa (docs/adr/0014, spec #53, ticket #54).
--
-- A evidencia continua nas mesmas colunas, em pontos-base na Taxa de Recusa:
-- 7000 sao 70%. A taxa precisa do tamanho da amostra, porque 1 Recusa em 1
-- tentativa ja e 100%, e ele ganha coluna propria, inteira e nula: so a Taxa
-- de Recusa a preenche. Sem backfill: as Suspeitas que ja existem sao de
-- outros tipos, e ficam com nulo.
--
-- A varredura conta as tentativas de cartao LIVE por created_at, no indice
-- (store_id, environment, created_at) das Transacoes rapidas.

-- AlterEnum
ALTER TYPE "SuspicionType" ADD VALUE 'DECLINE_RATE';

-- AlterTable
ALTER TABLE "suspicions" ADD COLUMN "sample_size" INTEGER;
