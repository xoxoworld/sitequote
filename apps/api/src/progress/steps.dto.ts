import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import type { StepStatus } from '../generated/prisma/enums.js';

const STATUSES: StepStatus[] = ['pending', 'in_progress', 'done'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class AddStepDto {
  /** Trimmed, 1–100 characters. */
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  name!: string;
}

/** Only the fields given change; null clears a date or the memo. */
export class PatchStepDto {
  /** Owner and manager only. */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  name?: string;

  /** YYYY-MM-DD or null. */
  @ValidateIf((_o, v) => v !== null && v !== undefined)
  @Matches(DATE, { message: 'startDate must be YYYY-MM-DD' })
  startDate?: string | null;

  /** YYYY-MM-DD or null; not before startDate. */
  @ValidateIf((_o, v) => v !== null && v !== undefined)
  @Matches(DATE, { message: 'endDate must be YYYY-MM-DD' })
  endDate?: string | null;

  @IsOptional()
  @IsIn(STATUSES)
  status?: StepStatus;

  /** 0–100, only while the step is (or becomes) in progress. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  percent?: number;

  /** Staff only; up to 2,000 characters, or null. */
  @ValidateIf((_o, v) => v !== null && v !== undefined)
  @IsString()
  @MaxLength(2000)
  memo?: string | null;
}

export class StepOrderDto {
  /** Every step id of the version, in the new order. */
  @IsArray()
  @ArrayMaxSize(300)
  @IsUUID('all', { each: true })
  stepIds!: string[];
}
