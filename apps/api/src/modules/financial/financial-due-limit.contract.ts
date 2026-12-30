import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { Money } from './money/money.util';

export const CUSTOMER_DUE_LIMIT_CHECKER = Symbol('CUSTOMER_DUE_LIMIT_CHECKER');

export interface DueLimitCheckResult {
  allowed: boolean;
  dueBalance: string;
  maxLimit: string;
}

export interface CustomerDueLimitChecker {
  assertCustomerWithinDueLimit(customerId: string, tx?: Prisma.TransactionClient): Promise<DueLimitCheckResult>;
}

/**
 * Integration Contract for Phase 10 Financial Engine.
 * Reads authoritative CustomerProfile.customerDueBalance (with FOR UPDATE when tx is provided)
 * and PlatformSetting without mutating ledger state.
 */
@Injectable()
export class CustomerDueLimitService implements CustomerDueLimitChecker {
  constructor(private readonly prisma: PrismaService) {}

  async assertCustomerWithinDueLimit(
    customerId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<DueLimitCheckResult> {
    const db = tx ?? this.prisma;
    if (tx) {
      await tx.$queryRaw`
        SELECT "user_id"::text FROM "customer_profiles" WHERE "user_id" = ${customerId}::uuid FOR UPDATE
      `;
      await tx.$executeRaw`
        INSERT INTO "customer_financial_projections" ("customer_id", "updated_at")
        VALUES (${customerId}::uuid, NOW())
        ON CONFLICT ("customer_id") DO NOTHING
      `;
    }

    const [profile, setting] = await Promise.all([
      db.customerProfile.findUnique({ where: { userId: customerId } }),
      db.platformSetting.findUnique({ where: { key: 'max_customer_due_limit' } }),
    ]);

    if (!profile) {
      throw new UnprocessableEntityException({
        code: 'CUSTOMER_PROFILE_NOT_FOUND',
        messageKey: 'common.errorGeneric',
      });
    }

    const val = setting?.valueJson as { amount?: number } | null;
    const maxLimit = Money.fromDecimal(typeof val?.amount === 'number' ? val.amount : 100);
    const dueBalance = Money.fromDecimal(profile.customerDueBalance);

    if (dueBalance.gte(maxLimit)) {
      throw new UnprocessableEntityException({
        code: 'CUSTOMER_DUE_LIMIT_EXCEEDED',
        messageKey: 'errors.customerDebtLimitReached',
      });
    }

    return {
      allowed: true,
      dueBalance: dueBalance.toFixed2(),
      maxLimit: maxLimit.toFixed2(),
    };
  }
}
