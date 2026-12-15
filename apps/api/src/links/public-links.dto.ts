import { DECLINE_REASONS, type DeclineReason } from '@sitequote/shared';
import { IsIn, IsString, Length, ValidateIf } from 'class-validator';

export class RequestChangesDto {
  /** What the customer wants changed. */
  @IsString()
  @Length(1, 1000)
  reason!: string;
}

export class DeclineDto {
  @IsIn(DECLINE_REASONS)
  reason!: DeclineReason;

  /** Required when the reason is `other`. */
  @ValidateIf((o: DeclineDto) => o.reason === 'other' || o.detail !== undefined)
  @IsString()
  @Length(1, 500)
  detail?: string;
}
