import { Transform } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import {
  DISPUTE_STATUS,
  Environment,
  type DisputeOutcome,
  type DisputeStatus,
} from '@hockpay/core';
import { OperatorOffsetPageQueryDto } from './operator-offset-page-query.dto';

const STATUSES = Object.values(DISPUTE_STATUS);
const OUTCOMES = [DISPUTE_STATUS.WON, DISPUTE_STATUS.LOST] as const;

/**
 * The desk's queue of Disputas. Every filter is optional: the queue is of all
 * stores and both environments, and each item carries its own.
 *
 * `status` takes one status or several, comma separated: `OPEN,UNDER_REVIEW`
 * is "still open", the count the store page shows.
 */
export class ListOperatorDisputesQueryDto extends OperatorOffsetPageQueryDto {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string'
      ? value
          .split(',')
          .map((status) => status.trim())
          .filter(Boolean)
      : value,
  )
  @IsArray()
  @ArrayNotEmpty()
  @IsIn(STATUSES, { each: true })
  status?: DisputeStatus[];

  @IsOptional()
  @IsEnum(Environment)
  environment?: Environment;

  @IsOptional()
  @IsString()
  storeId?: string;
}

/**
 * The desk's decision on a Disputa UNDER_REVIEW.
 *
 * `environment` is a confirmation, as in the desk's refund: a mismatch is
 * refused. `reason` is only shaped here: its presence is the use case's rule,
 * so a missing reason answers with the same 422 every desk decision uses.
 */
export class DecideDisputeDto {
  // IsIn, como os vereditos da Suspeita: o 400 lista os desfechos aceitos.
  @IsIn([...OUTCOMES])
  outcome!: DisputeOutcome;

  @IsEnum(Environment)
  environment!: Environment;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
