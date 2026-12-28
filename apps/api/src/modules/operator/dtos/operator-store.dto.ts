import {
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  type CommercialTerms,
  type MethodTerms,
  StoreLiveStatus,
} from '@hockpay/core';
import { OperatorOffsetPageQueryDto } from './operator-offset-page-query.dto';

/**
 * The desk's decision on a store's LIVE enablement.
 *
 * `reason` is validated here for shape, and again in the use case for
 * presence: a direct HTTP client does not go through this DTO's screen, and
 * the audit rule belongs to the domain, not to a class-validator decorator.
 */
export class DecideLiveEnablementDto {
  // IsIn, nao IsEnum: IsEnum com array valida certo, mas monta a mensagem a
  // partir das chaves nao numericas do objeto -- e um array nao tem nenhuma,
  // entao o 400 dizia "one of the following values: " e parava ai.
  @IsIn(['approve', 'reject', 'suspend'])
  decision!: 'approve' | 'reject' | 'suspend';

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class OperatorStoreDto {
  id!: string;
  merchantId!: string;
  name!: string;
  slug!: string;
  liveStatus!: StoreLiveStatus;
  liveStatusReason?: string;
  liveStatusChangedAt?: Date;
  createdAt!: Date;
}

/** One method's line of the commercial condition. */
export class MethodTermsDto implements MethodTerms {
  @IsNumber()
  feePercent!: number;

  @IsInt()
  feeFixed!: number;

  @IsInt()
  releaseDays!: number;
}

/**
 * One line per payment method. A new method is one more property here, and the
 * `implements` is what makes the compiler ask for it.
 */
export class CommercialTermsDto implements CommercialTerms {
  @IsObject()
  @ValidateNested()
  @Type(() => MethodTermsDto)
  PIX!: MethodTermsDto;

  @IsObject()
  @ValidateNested()
  @Type(() => MethodTermsDto)
  CREDIT_CARD!: MethodTermsDto;
}

/**
 * The desk's commercial condition for a store.
 *
 * Every method and every field is required, and an unknown method is refused:
 * there is no partial update, because a before/after that only carries the
 * changed line makes whoever reads the trail reconstruct the rest from older
 * lines.
 *
 * Shape is validated here; the accepted range lives in the `Store` entity, so
 * a direct HTTP client cannot reach an out-of-range value by skipping this DTO.
 */
export class UpdateCommercialTermsDto {
  @IsObject()
  @ValidateNested()
  @Type(() => CommercialTermsDto)
  commercialTerms!: CommercialTermsDto;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

/**
 * Filtros da fila da mesa. Sem DTO, `liveStatus=xyz` e `limit=abc` (NaN)
 * chegavam ao Prisma e voltavam como 500.
 */
export class ListOperatorStoresQueryDto extends OperatorOffsetPageQueryDto {
  @IsOptional()
  @IsEnum(StoreLiveStatus)
  liveStatus?: StoreLiveStatus;
}
