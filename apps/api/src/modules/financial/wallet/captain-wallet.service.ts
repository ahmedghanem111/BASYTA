import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { CURRENCY_EGP } from '../money/money.util';

@Injectable()
export class CaptainWalletService {
  constructor(private readonly prisma: PrismaService) {}

  async getCaptainWallet(captainId: string) {
    const [projection, thresholdSetting] = await Promise.all([
      this.prisma.captainWalletProjection.upsert({
        where: { captainId },
        update: {},
        create: { captainId },
      }),
      this.prisma.platformSetting.findUnique({ where: { key: 'captain_debt_threshold' } }),
    ]);

    const thresholdVal = thresholdSetting?.valueJson as {
      amount?: number | null;
      configured?: boolean;
    } | null;

    return {
      captainId,
      currency: CURRENCY_EGP,
      economicEntitlements: projection.economicEntitlements.toFixed(2),
      directCashCollected: projection.directCashCollected.toFixed(2),
      heldByPlatform: projection.heldByPlatform.toFixed(2),
      platformDebt: projection.platformDebt.toFixed(2),
      netBalance: projection.netBalance.toFixed(2),
      totalConfirmedPayments: projection.totalConfirmedPayments.toFixed(2),
      financialRestricted: projection.financialRestricted,
      debtThreshold: {
        configured: thresholdVal?.configured === true && typeof thresholdVal.amount === 'number',
        amount: typeof thresholdVal?.amount === 'number' ? thresholdVal.amount.toFixed(2) : null,
      },
      updatedAt: projection.updatedAt,
    };
  }

  async getCaptainTransactions(captainId: string, page = 1, limit = 20) {
    const skip = (page - 1) * limit;
    const [lines, total] = await Promise.all([
      this.prisma.journalLine.findMany({
        where: { captainId },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
        include: {
          account: { select: { code: true, nameAr: true, nameEn: true } },
          entry: {
            select: {
              entryNumber: true,
              postedAt: true,
              transaction: {
                select: {
                  id: true,
                  transactionNumber: true,
                  transactionType: true,
                  status: true,
                  sourceType: true,
                  sourceId: true,
                  description: true,
                },
              },
            },
          },
        },
      }),
      this.prisma.journalLine.count({ where: { captainId } }),
    ]);

    return {
      items: lines.map((l) => ({
        id: l.id,
        transactionId: l.entry.transaction.id,
        transactionNumber: l.entry.transaction.transactionNumber,
        transactionType: l.entry.transaction.transactionType,
        transactionStatus: l.entry.transaction.status,
        accountCode: l.account.code,
        accountNameAr: l.account.nameAr,
        accountNameEn: l.account.nameEn,
        debitAmount: l.debitAmount.toFixed(2),
        creditAmount: l.creditAmount.toFixed(2),
        currency: l.currency,
        orderType: l.orderType,
        orderId: l.orderId,
        memo: l.memo,
        postedAt: l.entry.postedAt,
      })),
      total,
      page,
      limit,
    };
  }
}
