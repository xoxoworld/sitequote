import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';

export class CreateIntegrationKeyDto {
  /** What the key is for, e.g. "jayeon 홈페이지". */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Length(1, 50)
  name!: string;
}
