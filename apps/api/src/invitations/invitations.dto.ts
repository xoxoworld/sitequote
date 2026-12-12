import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsString, MaxLength } from 'class-validator';
import { NewPasswordFields } from '../auth/auth.dto.js';
import { normalizeEmail } from '../auth/normalize-email.js';

export const INVITABLE_ROLES = ['manager', 'estimator'] as const;

export class CreateInvitationDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? normalizeEmail(value) : value,
  )
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @IsIn(INVITABLE_ROLES)
  role!: (typeof INVITABLE_ROLES)[number];
}

export class AcceptInvitationDto extends NewPasswordFields {
  @IsString()
  @MaxLength(128)
  token!: string;
}
