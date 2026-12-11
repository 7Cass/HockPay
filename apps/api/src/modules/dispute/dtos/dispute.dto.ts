import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { DISPUTE_STATUS } from '@hockpay/core';
import type { DisputeStatus, DisputeView, PaymentObject } from '@hockpay/core';

/** `GET /disputes`: filter by status, paginated like the other lists. */
export class ListDisputesQueryDto {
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
  @IsIn(Object.values(DISPUTE_STATUS))
  status?: DisputeStatus;
}

/**
 * `POST /disputes/:id/evidence`. The text limits (1 to 2.000 characters,
 * after trimming) are the domain's, so the answer is `INVALID_DISPUTE_EVIDENCE`
 * whichever door the text came in.
 */
export class SubmitDisputeEvidenceDto {
  @IsString()
  text!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  trackingCode?: string;

  @IsOptional()
  @IsISO8601()
  deliveredAt?: string;

  @IsOptional()
  @IsUrl({ require_protocol: true, protocols: ['http', 'https'] })
  @MaxLength(2000)
  orderUrl?: string;
}

/**
 * `POST /payments/:id/simulate/dispute`. The Motivo da Disputa is checked by
 * the domain (`INVALID_DISPUTE_REASON`); `fraudulent` when absent.
 */
export class SimulateDisputeDto {
  @IsOptional()
  @IsString()
  @MaxLength(50)
  reason?: string;
}

export interface DisputeResponseDto {
  dispute: DisputeView;
}

export interface DisputeWithPaymentResponseDto {
  dispute: DisputeView;
  payment: PaymentObject;
}

export interface ListDisputesResponseDto {
  disputes: DisputeView[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  /** How much of `blocked` the OPEN and UNDER_REVIEW Disputas hold. */
  summary: { heldCount: number; heldAmount: number };
}
