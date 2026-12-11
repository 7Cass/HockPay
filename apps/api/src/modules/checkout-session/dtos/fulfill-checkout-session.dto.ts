import { Type } from 'class-transformer';
import type { CardInput, PaymentMethod } from '@hockpay/core';
import {
  Allow,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export class FulfillCheckoutCustomerDto {
  @IsOptional()
  @IsString()
  @Matches(/^\d{11}$|^\d{14}$/, {
    message: 'document must be a valid CPF (11 digits) or CNPJ (14 digits)',
  })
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

export class FulfillCheckoutSessionDto {
  @IsObject()
  @ValidateNested()
  @Type(() => FulfillCheckoutCustomerDto)
  customer: FulfillCheckoutCustomerDto;

  /**
   * O metodo que o comprador escolheu, entre os que a sessao aceita. Sem ele,
   * Pix. Um metodo que a sessao nao aceita e 422 `PAYMENT_METHOD_NOT_ACCEPTED`.
   */
  @IsOptional()
  @IsString()
  @MaxLength(50)
  paymentMethod?: PaymentMethod;

  /**
   * Obrigatorio em `CREDIT_CARD`, no mesmo formato do `POST /payments`. Passa
   * cru: o formato e regra do dominio (422 `INVALID_CARD`, inclusive um campo
   * que o cartao nao tem). Nunca e gravado inteiro.
   */
  @Allow()
  card?: CardInput;
}
