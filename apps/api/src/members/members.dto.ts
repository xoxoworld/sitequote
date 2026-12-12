import { IsIn } from 'class-validator';
import { Role } from '../generated/prisma/enums.js';

export class ChangeRoleDto {
  @IsIn(Object.values(Role))
  role!: Role;
}
