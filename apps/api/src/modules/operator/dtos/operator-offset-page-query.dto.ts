import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

/**
 * Pagina por offset das listagens da mesa (fila e trilha).
 *
 * Mora num lugar so porque o defeito era o mesmo nas duas: sem DTO,
 * `limit=abc` virava `NaN`, passava pelo `??` e pelo clamp do use case e
 * chegava ao Prisma. A faixa (1 a 100) e a mesma que o use case aplica; aqui
 * ela vira 400 em vez de ser corrigida em silencio.
 */
export class OperatorOffsetPageQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;
}
