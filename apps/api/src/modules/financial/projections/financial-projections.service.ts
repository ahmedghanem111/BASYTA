import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Money } from '../money/money.util';

@Injectable()
export class FinancialProjectionsService {
  async ensureAndLockCaptainWallet(tx: Prisma.TransactionClient, captainId: string) {
    await tx.captainWalletProjection.upsert({
      where: { captainId },
      update: {},
      create: { captainId },
    });

    const rows = await tx.$queryRaw<
      Array<{
        captain_id: string;
        economic_entitlements: Prisma.Decimal;
        direct_cash_collected: Prisma.Decimal;
        held_by_platform: Prisma.Decimal;
        platform_debt: Prisma.Decimal;
        net_balance: Prisma.Decimal;
        total_confirmed_payments: Prisma.Decimal;
        financial_restricted: boolean;
      }>
    >`
      SELECT
        "captain_id"::text,
        "economic_entitlements",
        "direct_cash_collected",
        "held_by_platform",
        "platform_debt",
        "net_balance",
        "total_confirmed_payments",
        "financial_restricted"
      FROM "captain_wallet_projections"
      WHERE "captain_id" = ${captainId}::uuid
      FOR UPDATE
    `;
    return rows[0];
  }

  async ensureAndLockCustomerFinancial(tx: Prisma.TransactionClient, customerId: string) {
    await tx.customerFinancialProjection.upsert({
      where: { customerId },
      update: {},
      create: { customerId },
    });

    // Lock both projection and customer_profiles row in deterministic order
    await tx.$queryRaw`
      SELECT "user_id"::text FROM "customer_profiles" WHERE "user_id" = ${customerId}::uuid FOR UPDATE
    `;
    const rows = await tx.$queryRaw<
      Array<{
        customer_id: string;
        outstanding_debt: Prisma.Decimal;
        total_assessed_fees: Prisma.Decimal;
        total_collected_fees: Prisma.Decimal;
      }>
    >`
      SELECT
        "customer_id"::text,
        "outstanding_debt",
        "total_assessed_fees",
        "total_collected_fees"
      FROM "customer_financial_projections"
      WHERE "customer_id" = ${customerId}::uuid
      FOR UPDATE
    `;
    return rows[0];
  }

  async isDebtAboveThreshold(tx: Prisma.TransactionClient, platformDebt: Money): Promise<boolean> {
    const setting = await tx.platformSetting.findUnique({
      where: { key: 'captain_debt_threshold' },
    });
    const val = setting?.valueJson as { amount?: number | null; configured?: boolean } | null;
    if (!val || val.configured !== true || typeof val.amount !== 'number') {
      return false;
    }
    const threshold = Money.fromDecimal(val.amount);
    return platformDebt.gt(threshold);
  }

  async updateCaptainWallet(
    tx: Prisma.TransactionClient,
    captainId: string,
    deltas: {
      economicEntitlementsDelta?: Money;
      directCashCollectedDelta?: Money;
      heldByPlatformDelta?: Money;
      platformDebtDelta?: Money;
      totalConfirmedPaymentsDelta?: Money;
    },
  ) {
    const current = await this.ensureAndLockCaptainWallet(tx, captainId);
    const economicEntitlements = Money.fromDecimal(current.economic_entitlements).add(
      deltas.economicEntitlementsDelta ?? Money.zero(),
    );
    const directCashCollected = Money.fromDecimal(current.direct_cash_collected).add(
      deltas.directCashCollectedDelta ?? Money.zero(),
    );
    const heldByPlatform = Money.fromDecimal(current.held_by_platform).add(
      deltas.heldByPlatformDelta ?? Money.zero(),
    );
    const platformDebt = Money.fromDecimal(current.platform_debt).add(
      deltas.platformDebtDelta ?? Money.zero(),
    );
    const totalConfirmedPayments = Money.fromDecimal(current.total_confirmed_payments).add(
      deltas.totalConfirmedPaymentsDelta ?? Money.zero(),
    );

    const netBalance = heldByPlatform.sub(platformDebt);
    const financialRestricted = await this.isDebtAboveThreshold(tx, platformDebt);

    return tx.captainWalletProjection.update({
      where: { captainId },
      data: {
        economicEntitlements: economicEntitlements.toPrismaDecimal(),
        directCashCollected: directCashCollected.toPrismaDecimal(),
        heldByPlatform: heldByPlatform.toPrismaDecimal(),
        platformDebt: platformDebt.toPrismaDecimal(),
        netBalance: netBalance.toPrismaDecimal(),
        totalConfirmedPayments: totalConfirmedPayments.toPrismaDecimal(),
        financialRestricted,
      },
    });
  }

  async updateCustomerDebt(
    tx: Prisma.TransactionClient,
    customerId: string,
    deltas: {
      outstandingDebtDelta?: Money;
      totalAssessedFeesDelta?: Money;
      totalCollectedFeesDelta?: Money;
    },
  ) {
    const current = await this.ensureAndLockCustomerFinancial(tx, customerId);
    const outstandingDebt = Money.fromDecimal(current.outstanding_debt).add(
      deltas.outstandingDebtDelta ?? Money.zero(),
    );
    const totalAssessedFees = Money.fromDecimal(current.total_assessed_fees).add(
      deltas.totalAssessedFeesDelta ?? Money.zero(),
    );
    const totalCollectedFees = Money.fromDecimal(current.total_collected_fees).add(
      deltas.totalCollectedFeesDelta ?? Money.zero(),
    );

    const safeDebt = outstandingDebt.isNegative() ? Money.zero() : outstandingDebt;

    await tx.customerProfile.update({
      where: { userId: customerId },
      data: { customerDueBalance: safeDebt.toPrismaDecimal() },
    });

    return tx.customerFinancialProjection.update({
      where: { customerId },
      data: {
        outstandingDebt: safeDebt.toPrismaDecimal(),
        totalAssessedFees: totalAssessedFees.toPrismaDecimal(),
        totalCollectedFees: totalCollectedFees.toPrismaDecimal(),
      },
    });
  }
}
