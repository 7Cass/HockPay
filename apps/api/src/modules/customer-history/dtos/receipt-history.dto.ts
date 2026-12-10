import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { PaymentMethod, ReceiptCard, ReceiptStatus } from '@hockpay/core';

export class ListCustomerHistoryReceiptsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  @IsOptional()
  @IsString()
  receiptNumber?: string;
}

export class CustomerHistoryReceiptDto {
  id: string;
  receiptNumber: string;
  paymentId: string;
  payerName?: string;
  payerDocument?: string;
  payerEmail?: string;
  payeeName: string;
  payeeDocument?: string;
  amount: number;
  fee: number;
  netAmount: number;
  currency: string;
  description?: string;
  paymentMethod: PaymentMethod;
  /** So no cartao: a Bandeira e o final. Nunca o numero nem o CVV. */
  card?: ReceiptCard;
  status: ReceiptStatus;
  issuedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export class ListCustomerHistoryReceiptsResponseDto {
  receipts: CustomerHistoryReceiptDto[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export class GetCustomerHistoryReceiptResponseDto {
  receipt: CustomerHistoryReceiptDto;
}
