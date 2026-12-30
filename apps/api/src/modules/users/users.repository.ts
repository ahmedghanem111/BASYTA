import { Injectable } from '@nestjs/common';
import { SupportedLang } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class UsersRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findPublicUserById(id: string) {
    return this.prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        phone: true,
        email: true,
        role: true,
        status: true,
        preferredLang: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  async updatePreferredLang(id: string, preferredLang: SupportedLang) {
    return this.prisma.user.update({
      where: { id },
      data: { preferredLang },
      select: {
        id: true,
        phone: true,
        email: true,
        role: true,
        status: true,
        preferredLang: true,
        updatedAt: true,
      },
    });
  }

  async findCustomerProfile(userId: string) {
    return this.prisma.customerProfile.findUnique({
      where: { userId },
      include: {
        user: {
          select: { id: true, phone: true, status: true, preferredLang: true },
        },
      },
    });
  }

  async upsertCustomerProfile(userId: string, fullName?: string) {
    return this.prisma.customerProfile.upsert({
      where: { userId },
      update: fullName !== undefined ? { fullName } : {},
      create: { userId, fullName: fullName ?? null },
    });
  }

  async getMaxCustomerDueLimit(): Promise<number> {
    const setting = await this.prisma.platformSetting.findUnique({
      where: { key: 'max_customer_due_limit' },
    });
    const val = setting?.valueJson as { amount?: number } | null;
    return typeof val?.amount === 'number' ? val.amount : 100;
  }
}
