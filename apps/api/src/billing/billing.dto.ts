import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Why staff cancel a claim round; kept by billing, shown to staff only. */
export class CancelClaimDto {
  @Transform(trim)
  @IsString()
  @Length(1, 200)
  reason!: string;
}
