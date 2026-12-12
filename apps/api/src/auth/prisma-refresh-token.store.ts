import { Injectable } from '@nestjs/common';
import {
  AuthenticationStorage,
  type RefreshTokenRecord,
  type RefreshTokenStore,
} from '@nestjs/authentication';
import type { InputJsonValue } from '@prisma/client/runtime/client';
import { PrismaService } from '../prisma/prisma.service.js';

/**
 * Refresh tokens in Postgres, stored by the library as SHA-256 ids. Every once-only decision
 * is a single conditional statement, and multi-row revocations lock rows in id order so two
 * parallel revocations of one family cannot deadlock (the loser would answer 500, not 401).
 */
@Injectable()
export class PrismaRefreshTokenStore implements RefreshTokenStore {
  constructor(
    private readonly prisma: PrismaService,
    storage: AuthenticationStorage,
  ) {
    storage.registerSource({ refreshTokens: this });
  }

  async getRefreshToken(id: string): Promise<RefreshTokenRecord | undefined> {
    const row = await this.prisma.refreshToken.findUnique({ where: { id } });
    if (!row) return undefined;
    const { revoked: _revoked, usedAt, claims, ...rest } = row;
    return {
      ...rest,
      usedAt: usedAt ?? undefined,
      claims: (claims ?? undefined) as RefreshTokenRecord['claims'],
    };
  }

  async saveRefreshToken(record: RefreshTokenRecord): Promise<void> {
    const { claims, ...rest } = record;
    await this.prisma.refreshToken.create({
      data: {
        ...rest,
        ...(claims === undefined ? {} : { claims: claims as InputJsonValue }),
      },
    });
    // Families past their absolute lifetime can go; locked in id order like the revocations.
    await this.prisma.$executeRaw`
      DELETE FROM refresh_tokens WHERE id IN (
        SELECT id FROM refresh_tokens WHERE family_expires_at <= ${record.createdAt} ORDER BY id FOR UPDATE
      )`;
  }

  async markRefreshTokenUsed(id: string, at: Date): Promise<boolean> {
    const { count } = await this.prisma.refreshToken.updateMany({
      where: { id, usedAt: null },
      data: { usedAt: at },
    });
    return count === 1;
  }

  async revokeRefreshTokenFamily(familyId: string): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE refresh_tokens SET revoked = true WHERE id IN (
        SELECT id FROM refresh_tokens WHERE family_id = ${familyId} ORDER BY id FOR UPDATE
      )`;
  }

  async isRefreshTokenFamilyRevoked(familyId: string): Promise<boolean> {
    return (
      (await this.prisma.refreshToken.count({
        where: { familyId, revoked: true },
      })) > 0
    );
  }

  async revokeUserRefreshTokens(userId: string): Promise<void> {
    await this.prisma.$executeRaw`
      UPDATE refresh_tokens SET revoked = true WHERE id IN (
        SELECT id FROM refresh_tokens WHERE user_id = ${userId} ORDER BY id FOR UPDATE
      )`;
  }
}
