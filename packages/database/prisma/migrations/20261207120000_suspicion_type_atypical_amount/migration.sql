-- Suspeita de Valor atipico (docs/adr/0012, spec #45).
--
-- O motor passa a levantar Suspeitas de mais de um tipo. As colunas da
-- Suspeita nao mudam: a evidencia tem a mesma forma, e o tipo diz a unidade
-- (centavos no Valor atipico, como no Volume). O indice parcial de uma aberta
-- por (loja, tipo) tambem nao muda e passa a valer para o tipo novo.

-- AlterEnum
ALTER TYPE "SuspicionType" ADD VALUE 'ATYPICAL_AMOUNT';
