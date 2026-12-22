import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
  NotEquals,
  ValidateNested,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const MAX = 1_000_000_000_000;

export class ChangeLineDto {
  /** The trade: a step name, or a new one. Trimmed, 1–100 characters. */
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  name!: string;

  /** Shown to the customer. */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  description?: string;

  /** Signed supply amount in won, never 0. */
  @IsInt()
  @NotEquals(0)
  @Min(-MAX)
  @Max(MAX)
  amount!: number;
}

export class SaveChangeDto {
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  title!: string;

  /** Replaces every line; one line per trade. */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ChangeLineDto)
  lines!: ChangeLineDto[];
}

export class RejectChangeDto {
  @Transform(trim)
  @IsString()
  @Length(1, 200)
  reason!: string;
}
