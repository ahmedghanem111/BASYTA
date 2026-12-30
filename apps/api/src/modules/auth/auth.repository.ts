import { Injectable } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class AuthRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findLatestActiveChallenge(phone: string, purpose: string) {
    return this.prisma.otpChallenge.findFirst({
      where: {
        phone,
        purpose,
        consumedAt: null,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async createOtpChallenge(data: {
    phone: string;
    purpose: string;
    salt: string;
    otpHmac: string;
    expiresAt: Date;
    resendCount: number;
  }) {
    return this.prisma.otpChallenge.create({ data });
  }

  async invalidateOpenChallenges(phone: string, purpose: string) {
    return this.prisma.otpChallenge.updateMany({
      where: { phone, purpose, consumedAt: null },
      data: { consumedAt: new Date() },
    });
  }

  async incrementChallengeAttempts(id: string) {
    return this.prisma.otpChallenge.update({
      where: { id },
      data: { attempts: { increment: 1 } },
    });
  }

  async consumeChallengeAtomically(id: string): Promise<boolean> {
    const result = await this.prisma.otpChallenge.updateMany({
      where: {
        id,
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
      data: { consumedAt: new Date() },
    });
    return result.count === 1;
  }

  async findUserByPhone(phone: string) {
    return this.prisma.user.findUnique({ where: { phone } });
  }

  async findAdminByEmail(email: string) {
    return this.prisma.user.findUnique({
      where: { email },
      include: {
        adminRole: {
          include: {
            permissions: { include: { permission: true } },
          },
        },
      },
    });
  }

  async createCustomerUser(phone: string) {
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          phone,
          role: UserRole.CUSTOMER,
        },
      });
      await tx.customerProfile.create({
        data: { userId: user.id },
      });
      return user;
    });
  }

  async createCaptainUser(phone: string) {
    return this.prisma.user.create({
      data: {
        phone,
        role: UserRole.CAPTAIN,
      },
    });
  }

  async createRefreshSession(data: {
    id?: string;
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    ipAddress?: string;
    userAgent?: string;
  }) {
    return this.prisma.refreshSession.create({ data });
  }

  async findRefreshSessionByHash(tokenHash: string) {
    return this.prisma.refreshSession.findUnique({
      where: { tokenHash },
      include: {
        user: {
          include: {
            adminRole: {
              include: {
                permissions: { include: { permission: true } },
              },
            },
          },
        },
      },
    });
  }

  async revokeRefreshSession(id: string) {
    return this.prisma.refreshSession.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async revokeAllUserSessions(userId: string) {
    return this.prisma.refreshSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}
