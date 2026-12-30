import { Injectable } from '@nestjs/common';
import { CaptainApprovalStatus, CaptainAvailability, Prisma, UserRole, UserStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class AdminRepository {
  constructor(private readonly prisma: PrismaService) {}

  private phoneSearchTerms(phone?: string): string[] {
    if (!phone) return [];
    let digits = phone.replace(/[^\d]/g, '').replace(/^00/, '');
    if (digits.startsWith('20') && digits.length >= 10) digits = digits.slice(2);
    if (!digits) return [];
    const local = digits.startsWith('0') ? digits : `0${digits}`;
    const international = `+20${digits.replace(/^0/, '')}`;
    const countryDigits = international.slice(1);
    return Array.from(new Set([local, international, countryDigits].filter(Boolean)));
  }

  async listCustomers(page: number, limit: number, phone?: string) {
    const skip = (page - 1) * limit;
    const searchTerms = this.phoneSearchTerms(phone);
    const where: Prisma.UserWhereInput = {
      role: UserRole.CUSTOMER,
      ...(phone
        ? { OR: searchTerms.map((term) => ({ phone: { startsWith: term } })) }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        select: {
          id: true,
          phone: true,
          status: true,
          preferredLang: true,
          createdAt: true,
          customerProfile: true,
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.user.count({ where }),
    ]);
    return { items, total, page, limit };
  }

  async findCustomerById(userId: string) {
    return this.prisma.user.findFirst({
      where: { id: userId, role: UserRole.CUSTOMER },
      select: { id: true, status: true, role: true },
    });
  }

  async updateUserStatusAndRevokeIfSuspended(userId: string, status: UserStatus) {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id: userId },
        data: { status },
        select: { id: true, status: true, role: true },
      });
      if (status === UserStatus.SUSPENDED) {
        await tx.refreshSession.updateMany({
          where: { userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      return updated;
    });
  }

  async listCaptains(page: number, limit: number, phone?: string) {
    const skip = (page - 1) * limit;
    const searchTerms = this.phoneSearchTerms(phone);
    const where: Prisma.CaptainProfileWhereInput = phone
      ? { user: { is: { OR: searchTerms.map((term) => ({ phone: { startsWith: term } })) } } }
      : {};
    const [items, total] = await Promise.all([
      this.prisma.captainProfile.findMany({
        where,
        include: {
          user: { select: { id: true, phone: true, status: true, createdAt: true } },
          documents: true,
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.captainProfile.count({ where }),
    ]);
    return { items, total, page, limit };
  }

  async findCaptainById(userId: string) {
    return this.prisma.captainProfile.findUnique({ where: { userId } });
  }

  async updateCaptainDecision(
    userId: string,
    approvalStatus: CaptainApprovalStatus,
    rejectionReason?: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.captainProfile.update({
        where: { userId },
        data: {
          approvalStatus,
          rejectionReason: approvalStatus === CaptainApprovalStatus.REJECTED ? rejectionReason ?? null : null,
          ...(approvalStatus !== CaptainApprovalStatus.APPROVED
            ? { availability: CaptainAvailability.UNAVAILABLE }
            : {}),
        },
      });
      if (approvalStatus === CaptainApprovalStatus.SUSPENDED) {
        await tx.user.update({ where: { id: userId }, data: { status: UserStatus.SUSPENDED } });
        await tx.refreshSession.updateMany({
          where: { userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      return updated;
    });
  }

  async listSettings() {
    return this.prisma.platformSetting.findMany({ orderBy: { key: 'asc' } });
  }

  async findSetting(key: string) {
    return this.prisma.platformSetting.findUnique({ where: { key } });
  }

  async updateSetting(key: string, valueJson: Prisma.InputJsonValue, updatedBy: string) {
    return this.prisma.platformSetting.update({
      where: { key },
      data: { valueJson, updatedBy },
    });
  }
}
