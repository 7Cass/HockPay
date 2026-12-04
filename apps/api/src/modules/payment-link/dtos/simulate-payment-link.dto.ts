import { Type } from 'class-transformer';
import {
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

/**
 * Pagador informado ao simular o pagamento de um Payment Link. So os tipos e
 * tamanhos ficam aqui: a validade do CPF/CNPJ e do Document do core, que
 * aceita o documento com ou sem pontuacao, como o comprador digita.
 */
export class PaymentLinkPayerDto {
  @IsOptional()
  @IsString()
  @MaxLength(32)
  document?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  email?: string;
}

export class PayPaymentLinkDto {
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => PaymentLinkPayerDto)
  customer?: PaymentLinkPayerDto;
}

export class FailPaymentLinkDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
