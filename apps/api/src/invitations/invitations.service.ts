import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  PasswordHasher,
  TokenService,
  type IssuedTokens,
} from '@nestjs/authentication';
import { createHash, randomBytes } from 'node:crypto';
import { AuditService } from '../audit/audit.service.js';
import { isUniqueViolation, PASSWORD_SIGN_IN } from '../auth/auth.service.js';
import type { Principal } from '../auth/principal.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantDb } from '../tenancy/tenant-db.js';
import type {
  AcceptInvitationDto,
  CreateInvitationDto,
} from './invitations.dto.js';

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const INVALID = 'Invitation is invalid or expired';

const hashToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

const publicFields = {
  id: true,
  email: true,
  role: true,
  expiresAt: true,
  createdAt: true,
} as const;

@Injectable()
export class InvitationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantDb: TenantDb,
    private readonly audit: AuditService,
    private readonly hasher: PasswordHasher,
    private readonly tokens: TokenService,
  ) {}

  /** The token appears only in this result; the database keeps its SHA-256. */
  async create(actor: Principal, dto: CreateInvitationDto) {
    // Email is unique across companies: someone with an account can't be invited anywhere.
    if (
      await this.prisma.user.findUnique({
        where: { email: dto.email },
        select: { id: true },
      })
    ) {
      throw new ConflictException('This email already has an account');
    }
    const token = randomBytes(32).toString('base64url');
    const db = this.tenantDb.for(actor.tenantId);
    const invitation = await db.$transaction(async (tx) => {
      // A new invitation to the same address replaces a pending one.
      await tx.invitation.deleteMany({
        where: { email: dto.email, acceptedAt: null },
      });
      const created = await tx.invitation.create({
        data: {
          tenantId: actor.tenantId,
          email: dto.email,
          role: dto.role,
          tokenHash: hashToken(token),
          invitedById: actor.id,
          expiresAt: new Date(Date.now() + INVITATION_TTL_MS),
        },
        select: publicFields,
      });
      await this.audit.record(tx, actor, 'invitation.created', created.id, {
        email: dto.email,
        role: dto.role,
      });
      return created;
    });
    return { ...invitation, token };
  }

  /** Pending: not accepted and not expired. */
  list(actor: Principal) {
    return this.tenantDb.for(actor.tenantId).invitation.findMany({
      where: { acceptedAt: null, expiresAt: { gt: new Date() } },
      select: publicFields,
      orderBy: { createdAt: 'asc' },
    });
  }

  async cancel(actor: Principal, id: string): Promise<void> {
    await this.tenantDb.for(actor.tenantId).$transaction(async (tx) => {
      const { count } = await tx.invitation.deleteMany({
        where: { id, acceptedAt: null },
      });
      if (count === 0) throw new NotFoundException();
      await this.audit.record(tx, actor, 'invitation.cancelled', id);
    });
  }

  /**
   * Public. Claims the invitation with one conditional update, inside the transaction that
   * creates the user, so a token works once even when two requests race.
   */
  async accept(dto: AcceptInvitationDto): Promise<IssuedTokens> {
    const passwordHash = await this.hasher.hash(dto.password);
    let userId: string;
    try {
      userId = await this.prisma.$transaction(async (tx) => {
        const now = new Date();
        const tokenHash = hashToken(dto.token);
        const { count } = await tx.invitation.updateMany({
          where: { tokenHash, acceptedAt: null, expiresAt: { gt: now } },
          data: { acceptedAt: now },
        });
        if (count === 0) throw new BadRequestException(INVALID);
        const invitation = await tx.invitation.findUniqueOrThrow({
          where: { tokenHash },
        });
        const user = await tx.user.create({
          data: {
            tenantId: invitation.tenantId,
            email: invitation.email,
            name: dto.name,
            passwordHash,
            role: invitation.role,
          },
        });
        return user.id;
      });
    } catch (err) {
      // The address got an account (sign-up or another invitation) after this one was sent.
      if (isUniqueViolation(err))
        throw new ConflictException('This email already has an account');
      throw err;
    }
    return this.tokens.issue(userId, PASSWORD_SIGN_IN);
  }
}
