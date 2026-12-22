import { DECLINE_REASONS, type DeclineReason } from '@sitequote/shared';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  Length,
  MaxLength,
  ValidateIf,
} from 'class-validator';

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

export class DeclineChangeDto {
  /** Why the customer declines the contract change, in their own words. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MaxLength(200)
  reason?: string;
}
