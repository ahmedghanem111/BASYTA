import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { FinancialTransactionType, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { Money } from './money/money.util';
import { FinancialProjectionsService } from './projections/financial-projections.service';
import { UpdateFinancialSettingDto } from './dto/financial.dto';

const ALLOWED_FINANCIAL_SETTINGS = new Set([
  'ride_commission_rate',
  'delivery_commission_rate',
  'cancellation_fee',
  'max_customer_due_limit',
  'captain_debt_threshold',
  'cancellation_fee_split_moving',
  'cancellation_fee_split_default',
]);

@Injectable()
export class AdminFinancialService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projections: FinancialProjectionsService,
  ) {}

  async getOverview() {
    const [
      walletAgg,
      customerAgg,
      pendingPaymentsCount,
      openObjectionsCount,
      commissionAgg,
      cancelRevAgg,
    ] = await Promise.all([
      this.prisma.captainWalletProjection.aggregate({
        _sum: {
          economicEntitlements: true,
          directCashCollected: true,
          heldByPlatform: true,
          platformDebt: true,
          totalConfirmedPayments: true,
        },
        _count: { captainId: true },
      }),
      this.prisma.customerFinancialProjection.aggregate({
        _sum: { outstandingDebt: true, totalAssessedFees: true, totalCollectedFees: true },
      }),
      this.prisma.captainPayment.count({ where: { status: { in: ['PENDING', 'UNDER_REVIEW'] } } }),
      this.prisma.settlementObjection.count({ where: { status: { in: ['SUBMITTED', 'UNDER_REVIEW'] } } }),
      this.prisma.commissionSnapshot.aggregate({
        _sum: { baseAmount: true, commissionAmount: true, captainNetAmount: true },
        _count: { id: true },
      }),
      this.prisma.cancellationFeeRecord.aggregate({
        where: { status: { not: 'REVERSED' } },
        _sum: { feeAmount: true, platformAmount: true, captainAmount: true },
      }),
    ]);

    return {
      currency: 'EGP',
      totalCaptainEntitlements: (walletAgg._sum.economicEntitlements ?? new Prisma.Decimal(0)).toFixed(2),
      totalCaptainDirectCash: (walletAgg._sum.directCashCollected ?? new Prisma.Decimal(0)).toFixed(2),
      totalHeldByPlatform: (walletAgg._sum.heldByPlatform ?? new Prisma.Decimal(0)).toFixed(2),
      totalCaptainDebt: (walletAgg._sum.platformDebt ?? new Prisma.Decimal(0)).toFixed(2),
      totalConfirmedCaptainPayments: (walletAgg._sum.totalConfirmedPayments ?? new Prisma.Decimal(0)).toFixed(2),
      totalCustomerOutstandingDebt: (customerAgg._sum.outstandingDebt ?? new Prisma.Decimal(0)).toFixed(2),
      totalPlatformCommissions: (commissionAgg._sum.commissionAmount ?? new Prisma.Decimal(0)).toFixed(2),
      totalCancellationPlatformShare: (cancelRevAgg._sum.platformAmount ?? new Prisma.Decimal(0)).toFixed(2),
      completedCommissionedOrders: commissionAgg._count.id,
      pendingPaymentsCount,
      openObjectionsCount,
    };
  }

  async listChartOfAccounts() {
    return this.prisma.chartOfAccount.findMany({ orderBy: { code: 'asc' } });
  }

  async listLedger(page = 1, limit = 20, transactionType?: FinancialTransactionType) {
    const skip = (page - 1) * limit;
    const where = transactionType ? { transactionType } : {};
    const [items, total] = await Promise.all([
      this.prisma.financialTransaction.findMany({
        where,
        orderBy: { postedAt: 'desc' },
        skip,
        take: limit,
        include: {
          journalEntries: {
            include: {
              lines: {
                include: { account: { select: { code: true, nameAr: true, nameEn: true } } },
              },
            },
          },
        },
      }),
      this.prisma.financialTransaction.count({ where }),
    ]);
    return { items, total, page, limit };
  }

  async listCaptainAccounts(page = 1, limit = 20) {
    const skip = (page - 1) * limit;
    const [profiles, total] = await Promise.all([
      this.prisma.captainProfile.findMany({
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: { user: { select: { phone: true, status: true } } },
      }),
      this.prisma.captainProfile.count(),
    ]);

    const ids = profiles.map((p) => p.userId);
    const wallets = await this.prisma.captainWalletProjection.findMany({
      where: { captainId: { in: ids } },
    });
    const walletMap = new Map(wallets.map((w) => [w.captainId, w]));

    return {
      items: profiles.map((p) => {
        const w = walletMap.get(p.userId);
        return {
          captainId: p.userId,
          fullName: p.fullName,
          phone: p.user.phone,
          approvalStatus: p.approvalStatus,
          availability: p.availability,
          economicEntitlements: (w?.economicEntitlements ?? new Prisma.Decimal(0)).toFixed(2),
          directCashCollected: (w?.directCashCollected ?? new Prisma.Decimal(0)).toFixed(2),
          heldByPlatform: (w?.heldByPlatform ?? new Prisma.Decimal(0)).toFixed(2),
          platformDebt: (w?.platformDebt ?? new Prisma.Decimal(0)).toFixed(2),
          netBalance: (w?.netBalance ?? new Prisma.Decimal(0)).toFixed(2),
          financialRestricted: w?.financialRestricted ?? false,
        };
      }),
      total,
      page,
      limit,
    };
  }

  async listCustomerDebts(page = 1, limit = 20) {
    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      this.prisma.customerProfile.findMany({
        where: { customerDueBalance: { gt: 0 } },
        orderBy: { customerDueBalance: 'desc' },
        skip,
        take: limit,
        include: { user: { select: { phone: true, status: true } } },
      }),
      this.prisma.customerProfile.count({ where: { customerDueBalance: { gt: 0 } } }),
    ]);

    return {
      items: items.map((c) => ({
        customerId: c.userId,
        fullName: c.fullName,
        phone: c.user.phone,
        status: c.user.status,
        outstandingDebt: c.customerDueBalance.toFixed(2),
        currency: 'EGP',
      })),
      total,
      page,
      limit,
    };
  }

  async listCancellationFees(page = 1, limit = 20) {
    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      this.prisma.cancellationFeeRecord.findMany({
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.cancellationFeeRecord.count(),
    ]);
    return { items, total, page, limit };
  }

  async getReports() {
    const [rides, deliveries] = await Promise.all([
      this.prisma.commissionSnapshot.aggregate({
        where: { orderType: 'RIDE' },
        _sum: { baseAmount: true, commissionAmount: true, captainNetAmount: true },
        _count: { id: true },
      }),
      this.prisma.commissionSnapshot.aggregate({
        where: { orderType: 'DELIVERY' },
        _sum: { baseAmount: true, commissionAmount: true, captainNetAmount: true },
        _count: { id: true },
      }),
    ]);

    return {
      currency: 'EGP',
      rides: {
        count: rides._count.id,
        grossFares: (rides._sum.baseAmount ?? new Prisma.Decimal(0)).toFixed(2),
        platformCommission: (rides._sum.commissionAmount ?? new Prisma.Decimal(0)).toFixed(2),
        captainNet: (rides._sum.captainNetAmount ?? new Prisma.Decimal(0)).toFixed(2),
      },
      deliveries: {
        count: deliveries._count.id,
        grossDeliveryFees: (deliveries._sum.baseAmount ?? new Prisma.Decimal(0)).toFixed(2),
        platformCommission: (deliveries._sum.commissionAmount ?? new Prisma.Decimal(0)).toFixed(2),
        captainNet: (deliveries._sum.captainNetAmount ?? new Prisma.Decimal(0)).toFixed(2),
      },
    };
  }

  async listFinancialSettings() {
    return this.prisma.platformSetting.findMany({
      where: { key: { in: [...ALLOWED_FINANCIAL_SETTINGS] } },
      orderBy: { key: 'asc' },
    });
  }

  async updateFinancialSetting(
    adminUserId: string,
    key: string,
    dto: UpdateFinancialSettingDto,
    requestId?: string,
  ) {
    if (!ALLOWED_FINANCIAL_SETTINGS.has(key)) {
      throw new BadRequestException({ code: 'INVALID_FINANCIAL_SETTING', message: `Unsupported setting ${key}` });
    }

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.platformSetting.findUnique({ where: { key } });
      if (!existing) {
        throw new NotFoundException({ code: 'SETTING_NOT_FOUND', message: 'Setting not found' });
      }

      let nextValue: Prisma.InputJsonValue;
      if (key === 'ride_commission_rate' || key === 'delivery_commission_rate') {
        if (typeof dto.ratePercent !== 'number') {
          throw new BadRequestException({ code: 'INVALID_SETTING_VALUE', message: 'ratePercent is required' });
        }
        nextValue = { ratePercent: dto.ratePercent };
      } else if (key === 'captain_debt_threshold') {
        nextValue =
          dto.amount === null || dto.amount === undefined
            ? { amount: null, currency: 'EGP', configured: false }
            : { amount: dto.amount, currency: 'EGP', configured: true };
      } else {
        if (typeof dto.amount !== 'number') {
          throw new BadRequestException({ code: 'INVALID_SETTING_VALUE', message: 'amount is required' });
        }
        nextValue = { amount: dto.amount, currency: 'EGP' };
      }

      const updated = await tx.platformSetting.update({
        where: { key },
        data: { valueJson: nextValue, updatedBy: adminUserId },
      });

      // If captain_debt_threshold changed, recompute restriction flags atomically
      if (key === 'captain_debt_threshold') {
        const wallets = await tx.captainWalletProjection.findMany();
        for (const w of wallets) {
          const restricted = await this.projections.isDebtAboveThreshold(tx, Money.fromDecimal(w.platformDebt));
          if (restricted !== w.financialRestricted) {
            await tx.captainWalletProjection.update({
              where: { captainId: w.captainId },
              data: { financialRestricted: restricted },
            });
          }
        }
      }

      await tx.auditLog.create({
        data: {
          actorUserId: adminUserId,
          actorRole: 'ADMIN',
          action: 'FINANCIAL_SETTING_UPDATED',
          targetType: 'PlatformSetting',
          targetId: key,
          beforeJson: existing.valueJson as Prisma.InputJsonValue,
          afterJson: nextValue,
          requestId,
        },
      });

      return updated;
    });
  }

  async listFinancialAuditLogs(page = 1, limit = 20) {
    const skip = (page - 1) * limit;
    const financialActions = [
      'FINANCIAL_TRANSACTION_REVERSED',
      'CAPTAIN_PAYMENT_CONFIRMED',
      'CAPTAIN_PAYMENT_REJECTED',
      'CANCELLATION_FEE_COLLECTED',
      'SETTLEMENT_OBJECTION_RESOLVED',
      'SETTLEMENT_APPROVED',
      'SETTLEMENT_CLOSED',
      'FINANCIAL_SETTING_UPDATED',
    ];
    const [items, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where: { action: { in: financialActions } },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.auditLog.count({ where: { action: { in: financialActions } } }),
    ]);
    return { items, total, page, limit };
  }
}
