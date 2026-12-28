import {
  IsOptional,
  IsInt,
  Min,
  Max,
  IsEnum,
  IsDateString,
  IsString,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { PaymentMethod, PaymentStatus } from '@hockpay/core';
import type { PaymentCard, PaymentDisputeSummary } from '@hockpay/core';

/**
 * Query DTO for listing payments.
 */
export class ListPaymentsQueryDto {
  @IsOptional()
  @Transform(({ value }) => parseInt(value, 10))
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Transform(({ value }) => parseInt(value, 10))
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @IsOptional()
  @IsEnum(PaymentStatus)
  status?: PaymentStatus;

  @IsOptional()
  @IsString()
  customerId?: string;

  @IsOptional()
  @IsString()
  externalId?: string;

  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  endDate?: string;
}

/**
 * Response DTO for list payments endpoint.
 */
export class ListPaymentsResponseDto {
  payments: {
    id: string;
    storeId: string;
    customerId?: string;
    externalId?: string;
    paymentLinkId?: string;
    paymentOrigin?: string;
    attemptNumber?: number;
    attemptCount?: number;
    isLatestAttempt?: boolean;
    amount: number;
    fee: number;
    netAmount: number;
    currency: string;
    description?: string;
    payerName?: string;
    payerDocument?: string;
    payerEmail?: string;
    status: PaymentStatus;
    paymentMethod: PaymentMethod;
    /** So no cartao: Bandeira, final e validade. */
    card?: PaymentCard;
    pixChargeId?: string;
    pixCharge?: {
      id: string;
      status: string;
      pixTxId: string;
    };
    checkoutUrl?: string;
    expiresAt?: Date;
    paidAt?: Date;
    /** Quando a Liberacao esta prevista; ausente ate a confirmacao. */
    expectedReleaseAt?: Date;
    releasedAt?: Date;
    failedReason?: string;
    failedAt?: Date;
    /** A Disputa do pagamento, ou nulo: o status do pagamento nao muda com ela. */
    dispute?: PaymentDisputeSummary | null;
    createdAt: Date;
    updatedAt: Date;
  }[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}
