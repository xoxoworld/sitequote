import type { Role } from '../generated/prisma/enums.js';

/** The signed-in staff member, loaded from the database on every request. */
export type Principal = {
  id: string;
  tenantId: string;
  role: Role;
  email: string;
  name: string;
};

declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: Principal;
  }
}
