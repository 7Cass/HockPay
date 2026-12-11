import {
  Allow,
  IsString,
  IsOptional,
  IsInt,
  Min,
  Max,
  IsDateString,
  IsObject,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  MAX_AMOUNT_CENTS,
  MAX_AMOUNT_LABEL,
  PaymentMethod,
} from '@hockpay/core';
import type { CardInput } from '@hockpay/core';

const CUSTOMER_DOCUMENT_PATTERN =
  /^(\d{11}|\d{14}|\d{3}\.\d{3}\.\d{3}-\d{2}|\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})$/;

/**
 * DTO for customer data in payment creation.
 * Customer will be created on-the-fly if not exists.
 */
export class PaymentCustomerDto {
  /**
   * Identificador do cliente no sistema do integrador. O use case acha o
   * cliente por ele, pelo documento ou pelos dois.
   */
  @IsOptional()
  @IsString()
  @MaxLength(255)
  externalId?: string;

  /**
   * CPF ou CNPJ, so digitos ou com a pontuacao usual (o Document do core
   * normaliza). Opcional porque o cliente pode vir so por `externalId`.
   */
  @IsOptional()
  @IsString()
  @Matches(CUSTOMER_DOCUMENT_PATTERN, {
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

  @IsOptional()
  @IsString()
  @MaxLength(20)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  street?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  number?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  complement?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  city?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2)
  state?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d{5}-?\d{3}$/, {
    message: 'zipCode must be in format 00000-000 or 00000000',
  })
  zipCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2)
  country?: string;
}

/**
 * DTO for creating a payment.
 */
export class CreatePaymentDto {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  externalId?: string;

  @IsInt()
  @Min(1, { message: 'amount must be at least 1 cent' })
  @Max(MAX_AMOUNT_CENTS, {
    message: `amount cannot exceed ${MAX_AMOUNT_LABEL}`,
  })
  amount: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  /** `PIX` (padrao) ou `CREDIT_CARD`. Boleto e debito sao recusados. */
  @IsOptional()
  @IsString()
  @MaxLength(50)
  paymentMethod?: PaymentMethod;

  /**
   * Obrigatorio em `CREDIT_CARD`: `{ number, expMonth, expYear, cvc,
   * holderName }`, com um Cartao de teste do catalogo. Passa cru de
   * proposito: o formato e regra do dominio, e a falha dele e 422
   * `INVALID_CARD`, nao o 400 generico de validacao -- inclusive um campo
   * que o cartao nao tem, que o `forbidNonWhitelisted` nao alcanca aqui
   * dentro. Nunca e gravado inteiro.
   */
  @Allow()
  card?: CardInput;

  @IsOptional()
  @IsObject()
  paymentDetails?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  acquirerId?: string;

  @IsObject()
  @ValidateNested()
  @Type(() => PaymentCustomerDto)
  customer: PaymentCustomerDto;

  @IsOptional()
  @IsDateString()
  expiresAt?: string;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}
