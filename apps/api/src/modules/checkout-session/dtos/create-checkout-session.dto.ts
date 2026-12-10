import {
  IsString,
  IsOptional,
  IsInt,
  Min,
  Max,
  IsUrl,
  IsObject,
  MaxLength,
  IsEnum,
  IsArray,
  ValidateNested,
  Matches,
  IsEmail,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  CustomerCollectionMode,
  MAX_AMOUNT_CENTS,
  MAX_AMOUNT_LABEL,
} from '@hockpay/core';
import { CreateChargeLineItemDto } from '../../../common/dtos/line-item.dto';

const RETURN_URL_OPTIONS = {
  require_tld: false,
  require_protocol: true,
  protocols: ['http', 'https'],
};

export class CheckoutSessionPrefillCustomerDto {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  externalId?: string;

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
  @IsEmail()
  @MaxLength(255)
  email?: string;
}

export class CreateCheckoutSessionDto {
  @IsOptional()
  @IsInt()
  @Min(1, { message: 'amount must be at least 1 cent' })
  @Max(MAX_AMOUNT_CENTS, {
    message: `amount cannot exceed ${MAX_AMOUNT_LABEL}`,
  })
  amount?: number;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateChargeLineItemDto)
  items?: CreateChargeLineItemDto[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsEnum(CustomerCollectionMode)
  customerCollectionMode?: CustomerCollectionMode;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => CheckoutSessionPrefillCustomerDto)
  prefillCustomer?: CheckoutSessionPrefillCustomerDto;

  /**
   * Os metodos que o comprador pode escolher: subconjunto nao vazio de `PIX`
   * e `CREDIT_CARD`. Sem ele, so Pix. O conteudo e regra do dominio (422
   * `INVALID_CHECKOUT_PAYMENT_METHODS`); aqui so se exige uma lista.
   */
  @IsOptional()
  @IsArray()
  paymentMethods?: string[];

  // Sem esquema o navegador trata a URL como caminho relativo do checkout e
  // o comprador cai num 404; so http(s) serve de retorno para a loja.
  @IsOptional()
  @IsUrl(RETURN_URL_OPTIONS)
  @MaxLength(2000)
  successUrl?: string;

  @IsOptional()
  @IsUrl(RETURN_URL_OPTIONS)
  @MaxLength(2000)
  cancelUrl?: string;

  @IsOptional()
  @IsInt()
  @Min(60)
  @Max(86400) // max 1 day
  expiresInSeconds?: number;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}
