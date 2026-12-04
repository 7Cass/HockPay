import { Type } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  Max,
  Min,
} from 'class-validator';
import { MAX_AMOUNT_CENTS } from '@hockpay/core';

export class CreateChargeLineItemDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  productId!: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_AMOUNT_CENTS)
  quantity?: number;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}
