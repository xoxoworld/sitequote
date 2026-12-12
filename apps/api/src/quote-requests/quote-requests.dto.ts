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

const digitsOnly = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.replace(/[\s-]/g, '') : value;

export class CreateQuoteRequestDto {
  @IsString()
  @Length(1, 50)
  customerName!: string;

  /** Korean phone number; dashes and spaces are removed. */
  @Transform(digitsOnly)
  @Matches(/^0\d{8,10}$/, {
    message: 'customerPhone must be a Korean phone number',
  })
  customerPhone!: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? normalizeEmail(value) : value,
  )
  @IsEmail()
  @MaxLength(254)
  customerEmail?: string;

  @IsString()
  @Length(1, 50)
  region!: string;

  @IsString()
  @Length(1, 50)
  category!: string;

  @IsString()
  @Length(1, 2000)
  description!: string;
}
