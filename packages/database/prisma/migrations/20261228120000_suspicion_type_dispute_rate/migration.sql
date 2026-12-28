-- Suspeita de Indice de Disputa (docs/adr/0017, spec #69, ticket #74).
--
-- A evidencia continua nas mesmas colunas, em pontos-base: 3000 sao 30%. Os
-- cartoes aprovados que dividem as Disputas vao em sample_size.
--
-- A varredura le as Disputas LIVE por created_at e os cartoes LIVE por
-- paid_at, nos indices (store_id, environment, ...) que ja existem.

-- AlterEnum
ALTER TYPE "SuspicionType" ADD VALUE 'DISPUTE_RATE';
