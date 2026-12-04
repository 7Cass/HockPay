import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class SimulatePaymentDto {
  @IsString()
  @IsNotEmpty()
  checkoutToken!: string;
}

/**
 * `?reason=` do fail simulado. Sem DTO, `?reason=a&reason=b` chegava como
 * array e estourava no Prisma como 500.
 */
export class SimulateFailQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
