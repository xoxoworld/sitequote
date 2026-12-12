import {
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import {
  PasswordHasher,
  TokenService,
  type IssuedTokens,
} from '@nestjs/authentication';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { SignInDto, SignUpDto } from './auth.dto.js';

export const PASSWORD_SIGN_IN = {
  method: 'password',
  claims: { amr: ['pwd'] },
} as const;

export function isUniqueViolation(err: unknown): boolean {
  return (
    err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
  );
}

/** Account-level work. Uses the raw client: sign-in looks users up across companies by email. */
@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly hasher: PasswordHasher,
    private readonly tokens: TokenService,
  ) {}

  /** Creates the company and its first owner in one transaction. Emails arrive normalized. */
  async signUp(dto: SignUpDto): Promise<IssuedTokens> {
    const passwordHash = await this.hasher.hash(dto.password);
    let userId: string;
    try {
      userId = await this.prisma.$transaction(async (tx) => {
        const tenant = await tx.tenant.create({
          data: { name: dto.companyName },
        });
        const user = await tx.user.create({
          data: {
            tenantId: tenant.id,
            email: dto.email,
            name: dto.name,
            passwordHash,
            role: 'owner',
          },
        });
        return user.id;
      });
    } catch (err) {
      if (isUniqueViolation(err))
        throw new ConflictException('Email is already registered');
      throw err;
    }
    return this.tokens.issue(userId, PASSWORD_SIGN_IN);
  }

  async signIn(dto: SignInDto): Promise<IssuedTokens> {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });
    // With no user, verify() checks a dummy hash: the response time doesn't reveal the email.
    const valid = await this.hasher.verify(dto.password, user?.passwordHash);
    if (!user || !valid)
      throw new UnauthorizedException('Invalid email or password');
    if (this.hasher.needsRehash(user.passwordHash)) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: { passwordHash: await this.hasher.hash(dto.password) },
      });
    }
    return this.tokens.issue(user.id, PASSWORD_SIGN_IN);
  }
}
