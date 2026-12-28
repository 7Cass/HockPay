import {
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  Max,
  Min,
} from 'class-validator';
import { Transform } from 'class-transformer';
import { PaymentMethod, PaymentStatus } from '@hockpay/core';
import type { PaymentCard } from '@hockpay/core';

export class ListCustomerHistoryPaymentsQueryDto {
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
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  endDate?: string;
}

export class CustomerHistoryPaymentDto {
  id: string;
  externalId?: string;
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
  /** So no cartao: Bandeira, final e validade. Nunca o numero nem o CVV. */
  card?: PaymentCard;
  pixTxId?: string;
  /** Ausente no cartao, que nasce decidido e nao expira. */
  expiresAt?: Date;
  paidAt?: Date;
  /** Quando a Liberacao esta prevista; ausente ate a confirmacao. */
  expectedReleaseAt?: Date;
  releasedAt?: Date;
  /** No cartao recusado, o motivo da Recusa (`insufficient_funds`...). */
  failedReason?: string;
  failedAt?: Date;
  /** A checkout session que originou o pagamento, inclusive numa Recusa. */
  checkoutSessionId?: string;
  createdAt: Date;
  updatedAt: Date;
}

export class ListCustomerHistoryPaymentsResponseDto {
  payments: CustomerHistoryPaymentDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export class GetCustomerHistoryPaymentResponseDto {
  payment: CustomerHistoryPaymentDto;
}
