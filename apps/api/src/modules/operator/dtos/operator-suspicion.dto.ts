import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { SUSPICION_DECISIONS, type SuspicionDecision } from '@hockpay/core';

/**
 * The desk's verdict on a Suspicion.
 *
 * `reason` is only shaped here: its presence is the use case's rule, so a
 * missing reason answers with the same error every desk decision uses.
 */
export class ResolveSuspicionDto {
  // IsIn, como a decisao de LIVE: o 400 lista os vereditos aceitos.
  @IsIn([...SUSPICION_DECISIONS])
  verdict!: SuspicionDecision;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
