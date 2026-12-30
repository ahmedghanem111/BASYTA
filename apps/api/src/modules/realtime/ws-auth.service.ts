import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, UserRole, UserStatus } from '@prisma/client';
import { verifyJwtHs256 } from '../../common/crypto/crypto.util';
import { PrismaService } from '../../prisma/prisma.service';
import { RealtimePrincipal } from './realtime.types';

export class WsAuthException extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

@Injectable()
export class WsAuthService {
  constructor(
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async authenticateToken(
    token: string | undefined,
    db: PrismaService | Prisma.TransactionClient = this.prisma,
  ): Promise<RealtimePrincipal> {
    if (!token || token.trim().length === 0) {
      throw new WsAuthException('UNAUTHORIZED', 'Missing authentication token');
    }

    const secret = this.configService.getOrThrow<string>('JWT_ACCESS_SECRET');
    const payload = verifyJwtHs256(token.trim(), secret);
    if (!payload) {
      throw new WsAuthException('INVALID_OR_EXPIRED_TOKEN', 'Invalid or expired JWT');
    }

    if (payload.sid) {
      const session = await db.refreshSession.findUnique({
        where: { id: payload.sid },
        select: { id: true, userId: true, revokedAt: true, expiresAt: true },
      });
      if (
        !session ||
        session.userId !== payload.sub ||
        session.revokedAt !== null ||
        session.expiresAt.getTime() <= Date.now()
      ) {
        throw new WsAuthException('SESSION_REVOKED', 'Session has been revoked or expired');
      }
    }

    const user = await db.user.findUnique({
      where: { id: payload.sub },
      include: {
        adminRole: {
          include: {
            permissions: {
              include: { permission: true },
            },
          },
        },
      },
    });

    if (!user || user.status !== UserStatus.ACTIVE) {
      throw new WsAuthException('ACCOUNT_SUSPENDED_OR_MISSING', 'Account is suspended or inactive');
    }

    const permissions =
      user.role === UserRole.ADMIN && user.adminRole
        ? user.adminRole.permissions.map((rp) => rp.permission.code)
        : [];

    return {
      userId: user.id,
      role: user.role,
      permissions,
      sessionId: payload.sid,
      jwtExp: payload.exp,
    };
  }
}
