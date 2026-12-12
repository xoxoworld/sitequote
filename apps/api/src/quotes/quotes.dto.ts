import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export class QuoteItemDto {
  /** 공종명 */
  @IsString()
  @Length(1, 100)
  name!: string;

  /** 규격 */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  spec?: string;

  @IsString()
  @Length(1, 20)
  unit!: string;

  /** Decimal string, up to 3 decimals: "12.5". */
  @IsString()
  @MaxLength(20)
  quantity!: string;

  /** Whole won, 0 to 10,000,000,000. */
  @IsInt()
  unitPrice!: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;
}

export class SaveContentDto {
  /** YYYY-MM-DD, today (Seoul) or later. */
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'validUntil must be YYYY-MM-DD' })
  validUntil!: string;

  /** Replaces every item. At most 200. */
  @IsArray()
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => QuoteItemDto)
  items!: QuoteItemDto[];
}

export class RejectDto {
  /** Why the version goes back to its author. */
  @IsString()
  @Length(1, 500)
  reason!: string;
}
