import { IsOptional, IsString } from 'class-validator';
import { OperatorOffsetPageQueryDto } from './operator-offset-page-query.dto';

/**
 * Filtros da trilha. A paginacao e a mesma da fila, e o mesmo DTO base: os
 * dois defeitos de `limit=abc` eram um so.
 */
export class ListOperatorAuditLogsQueryDto extends OperatorOffsetPageQueryDto {
  @IsOptional()
  @IsString()
  operatorId?: string;
}
