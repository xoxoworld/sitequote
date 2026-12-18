import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';
import { normalizeEmail } from '../auth/normalize-email.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const digitsOnly = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.replace(/[\s-]/g, '') : value;

/** What a partner site sends; the rules follow jayeon's inquiry form. */
export class InboundInquiryDto {
  @Transform(trim)
  @IsString()
  @Length(1, 30)
  name!: string;

  /** Korean phone number; dashes and spaces are removed. */
  @Transform(digitsOnly)
  @Matches(/^0\d{8,10}$/, { message: 'phone must be a Korean phone number' })
  phone!: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim() !== ''
      ? normalizeEmail(value)
      : undefined,
  )
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(50)
  category?: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(50)
  region?: string;

  @Transform(trim)
  @IsString()
  @Length(10, 2000)
  description!: string;
}
