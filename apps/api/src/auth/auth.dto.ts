import { Transform } from 'class-transformer';
import { IsEmail, IsString, Length, MaxLength } from 'class-validator';
import { normalizeEmail } from './normalize-email.js';

const toEmail = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? normalizeEmail(value) : value;

export class SignInDto {
  @Transform(toEmail)
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @IsString()
  @MaxLength(128)
  password!: string;
}

export class NewPasswordFields {
  /** 10 to 128 characters. */
  @IsString()
  @Length(10, 128)
  password!: string;

  @IsString()
  @Length(1, 50)
  name!: string;
}

export class SignUpDto extends NewPasswordFields {
  @IsString()
  @Length(1, 100)
  companyName!: string;

  @Transform(toEmail)
  @IsEmail()
  @MaxLength(254)
  email!: string;
}

export class RefreshTokenDto {
  @IsString()
  @MaxLength(512)
  refreshToken!: string;
}
