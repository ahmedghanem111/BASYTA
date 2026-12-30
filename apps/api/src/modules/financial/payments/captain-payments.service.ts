import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CaptainPaymentMethod,
  CaptainPaymentStatus,
  FinancialTransactionStatus,
  FinancialTransactionType,
  Prisma,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../../prisma/prisma.service';
import { ACCOUNT_CODES, LedgerService } from '../ledger/ledger.service';
import { CURRENCY_EGP, Money } from '../money/money.util';
import { FinancialProjectionsService } from '../projections/financial-projections.service';

@Injectable()
export class CaptainPaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly projections: FinancialProjectionsService,
  ) {}

  async submitPayment(
    captainId: string,
    input: {
      amount: string;
      method: CaptainPaymentMethod;
      reference?: string;
      proofStorageKey?: string;
      idempotencyKey: string;
    },
  ) {
    const amount = Money.fromDecimal(input.amount);
    if (!amount.isPositive()) {
      throw new BadRequestException({ code: 'INVALID_PAYMENT_AMOUNT', message: 'Amount must be positive' });
    }
    if (
      (input.method === CaptainPaymentMethod.BANK_TRANSFER ||
        input.method === CaptainPaymentMethod.E_WALLET_TRANSFER) &&
      (!input.reference || input.reference.trim().length < 3)
    ) {
      throw new BadRequestException({
        code: 'PAYMENT_REFERENCE_REQUIRED',
        message: 'Transfer reference is required for bank or e-wallet transfers',
      });
    }

    const existing = await this.prisma.captainPayment.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
    });
    if (existing) {
      return { idempotent: true, payment: existing };
    }

    const paymentNumber = `PAY-${Date.now()}-${randomUUID().slice(0, 6).toUpperCase()}`;
    const payment = await this.prisma.captainPayment.create({
      data: {
        paymentNumber,
        captainId,
        amount: amount.toPrismaDecimal(),
        currency: CURRENCY_EGP,
        method: input.method,
        reference: input.reference?.trim(),
        proofStorageKey: input.proofStorageKey,
        status: CaptainPaymentStatus.PENDING,
        submittedByUserId: captainId,
        idempotencyKey: input.idempotencyKey,
      },
    });

    // Submission alone NEVER reduces captain debt
    return { idempotent: false, payment };
  }

  async recordAndConfirmCashHandover(
    adminUserId: string,
    input: {
      captainId: string;
      amount: string;
      reference?: string;
      idempotencyKey: string;
    },
    requestId?: string,
  ) {
    const amount = Money.fromDecimal(input.amount);
    if (!amount.isPositive()) {
      throw new BadRequestException({ code: 'INVALID_PAYMENT_AMOUNT', message: 'Amount must be positive' });
    }

    const existing = await this.prisma.captainPayment.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
    });
    if (existing) {
      return { idempotent: true, payment: existing };
    }

    const paymentNumber = `PAY-CASH-${Date.now()}-${randomUUID().slice(0, 6).toUpperCase()}`;
    const created = await this.prisma.captainPayment.create({
      data: {
        paymentNumber,
        captainId: input.captainId,
        amount: amount.toPrismaDecimal(),
        currency: CURRENCY_EGP,
        method: CaptainPaymentMethod.CASH_HANDOVER,
        reference: input.reference ?? paymentNumber,
        status: CaptainPaymentStatus.PENDING,
        submittedByUserId: adminUserId,
        idempotencyKey: input.idempotencyKey,
      },
    });

    return this.confirmPayment(adminUserId, created.id, `CONFIRM:${input.idempotencyKey}`, requestId);
  }

  /**
   * Confirms a pending/under-review captain payment atomically, posts the double-entry journal,
   * allocates FIFO against open captain commission receivables, and updates wallet projections.
   */
  async confirmPayment(
    adminUserId: string,
    paymentId: string,
    idempotencyKey: string,
    requestId?: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const lockedRows = await tx.$queryRaw<Array<{ id: string; status: string }>>`
        SELECT "id"::text, "status"::text FROM "captain_payments" WHERE "id" = ${paymentId}::uuid FOR UPDATE
      `;
      if (!lockedRows[0]) {
        throw new NotFoundException({ code: 'PAYMENT_NOT_FOUND', message: 'Payment not found' });
      }
      if (lockedRows[0].status === CaptainPaymentStatus.CONFIRMED) {
        throw new ConflictException({
          code: 'PAYMENT_ALREADY_CONFIRMED',
          message: 'Payment is already confirmed',
        });
      }
      if (
        lockedRows[0].status === CaptainPaymentStatus.REJECTED ||
        lockedRows[0].status === CaptainPaymentStatus.CANCELLED ||
        lockedRows[0].status === CaptainPaymentStatus.REVERSED
      ) {
        throw new ConflictException({
          code: 'PAYMENT_NOT_CONFIRMABLE',
          message: `Cannot confirm payment in status ${lockedRows[0].status}`,
        });
      }

      const payment = await tx.captainPayment.findUniqueOrThrow({ where: { id: paymentId } });
      const wallet = await this.projections.ensureAndLockCaptainWallet(tx, payment.captainId);

      const amount = Money.fromDecimal(payment.amount);
      const currentDebt = Money.fromDecimal(wallet.platform_debt);
      const debtReduction = amount.min(currentDebt);
      const excessToPlatformPayable = amount.sub(debtReduction);

      // FIFO deterministic allocation across open commission transactions for this captain
      let remainingToAllocate = debtReduction;
      const allocationsToCreate: Array<{ targetTransactionId: string; amount: Money }> = [];

      if (remainingToAllocate.isPositive()) {
        const openObligations = await tx.$queryRaw<
          Array<{ tx_id: string; tx_amount: Prisma.Decimal; already_allocated: Prisma.Decimal }>
        >`
          SELECT
            ft."id"::text AS "tx_id",
            COALESCE(cs."commission_amount", ft."total_amount") AS "tx_amount",
            COALESCE((
              SELECT SUM(pa."allocated_amount")
              FROM "payment_allocations" pa
              WHERE pa."target_transaction_id" = ft."id"
                AND pa."reversed_at" IS NULL
            ), 0) AS "already_allocated"
          FROM "financial_transactions" ft
          INNER JOIN "commission_snapshots" cs ON cs."financial_transaction_id" = ft."id"
          WHERE cs."captain_id" = ${payment.captainId}::uuid
            AND ft."status" = ${FinancialTransactionStatus.POSTED}::"FinancialTransactionStatus"
          ORDER BY ft."posted_at" ASC, ft."created_at" ASC, ft."id" ASC
          FOR UPDATE OF ft
        `;

        for (const ob of openObligations) {
          if (!remainingToAllocate.isPositive()) break;
          const totalOb = Money.fromDecimal(ob.tx_amount);
          const allocated = Money.fromDecimal(ob.already_allocated);
          const unpaid = totalOb.sub(allocated);
          if (!unpaid.isPositive()) continue;

          const slice = remainingToAllocate.min(unpaid);
          allocationsToCreate.push({ targetTransactionId: ob.tx_id, amount: slice });
          remainingToAllocate = remainingToAllocate.sub(slice);
        }
      }

      const assetAccount =
        payment.method === CaptainPaymentMethod.BANK_TRANSFER
          ? ACCOUNT_CODES.BANK_ASSET
          : payment.method === CaptainPaymentMethod.E_WALLET_TRANSFER
            ? ACCOUNT_CODES.EWALLET_ASSET
            : ACCOUNT_CODES.CASH_ON_HAND;

      const lines = [
        {
          accountCode: assetAccount,
          debit: amount,
          captainId: payment.captainId,
          memo: `Confirmed captain payment ${payment.paymentNumber} (${payment.method})`,
        },
        ...(debtReduction.isPositive()
          ? [
              {
                accountCode: ACCOUNT_CODES.CAPTAIN_RECEIVABLES,
                credit: debtReduction,
                captainId: payment.captainId,
                memo: 'Settle captain commission receivable',
              },
            ]
          : []),
        ...(excessToPlatformPayable.isPositive()
          ? [
              {
                accountCode: ACCOUNT_CODES.CAPTAIN_PAYABLES_HELD,
                credit: excessToPlatformPayable,
                captainId: payment.captainId,
                memo: 'Excess captain payment held by platform',
              },
            ]
          : []),
      ];

      const postResult = await this.ledger.postTransaction(tx, {
        transactionType: FinancialTransactionType.CAPTAIN_PAYMENT_CONFIRMED,
        sourceType: 'CAPTAIN_PAYMENT',
        sourceId: payment.id,
        idempotencyKey,
        description: `Confirmed payment ${payment.paymentNumber}`,
        createdByUserId: adminUserId,
        lines,
      });

      const totalAllocated = Money.sum(allocationsToCreate.map((a) => a.amount));
      for (const alloc of allocationsToCreate) {
        await tx.paymentAllocation.create({
          data: {
            paymentId: payment.id,
            targetTransactionId: alloc.targetTransactionId,
            allocatedAmount: alloc.amount.toPrismaDecimal(),
            currency: CURRENCY_EGP,
          },
        });
      }

      const updatedPayment = await tx.captainPayment.update({
        where: { id: payment.id },
        data: {
          status: CaptainPaymentStatus.CONFIRMED,
          reviewedByUserId: adminUserId,
          confirmedAt: new Date(),
          allocatedAmount: totalAllocated.toPrismaDecimal(),
          financialTransactionId: postResult.transaction.id,
        },
        include: { allocations: true },
      });

      const updatedWallet = await this.projections.updateCaptainWallet(tx, payment.captainId, {
        platformDebtDelta: debtReduction.negate(),
        heldByPlatformDelta: excessToPlatformPayable,
        totalConfirmedPaymentsDelta: amount,
      });

      await tx.auditLog.create({
        data: {
          actorUserId: adminUserId,
          actorRole: 'ADMIN',
          action: 'CAPTAIN_PAYMENT_CONFIRMED',
          targetType: 'CaptainPayment',
          targetId: payment.id,
          beforeJson: { status: payment.status, platformDebt: currentDebt.toFixed2() },
          afterJson: {
            status: CaptainPaymentStatus.CONFIRMED,
            amount: amount.toFixed2(),
            newPlatformDebt: updatedWallet.platformDebt.toFixed(2),
            financialRestricted: updatedWallet.financialRestricted,
          },
          requestId,
        },
      });

      return { idempotent: false, payment: updatedPayment, wallet: updatedWallet };
    });
  }

  async rejectPayment(adminUserId: string, paymentId: string, reason: string, requestId?: string) {
    if (!reason || reason.trim().length < 3) {
      throw new BadRequestException({ code: 'REJECTION_REASON_REQUIRED', message: 'Rejection reason is required' });
    }

    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string; status: string }>>`
        SELECT "id"::text, "status"::text FROM "captain_payments" WHERE "id" = ${paymentId}::uuid FOR UPDATE
      `;
      if (!locked[0]) {
        throw new NotFoundException({ code: 'PAYMENT_NOT_FOUND', message: 'Payment not found' });
      }
      if (
        locked[0].status === CaptainPaymentStatus.CONFIRMED ||
        locked[0].status === CaptainPaymentStatus.REVERSED
      ) {
        throw new ConflictException({
          code: 'PAYMENT_ALREADY_CONFIRMED',
          message: 'Cannot reject a confirmed or reversed payment; use financial reversal instead',
        });
      }

      const updated = await tx.captainPayment.update({
        where: { id: paymentId },
        data: {
          status: CaptainPaymentStatus.REJECTED,
          reviewedByUserId: adminUserId,
          rejectionReason: reason.trim(),
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: adminUserId,
          actorRole: 'ADMIN',
          action: 'CAPTAIN_PAYMENT_REJECTED',
          targetType: 'CaptainPayment',
          targetId: paymentId,
          beforeJson: { status: locked[0].status },
          afterJson: { status: CaptainPaymentStatus.REJECTED, reason: reason.trim() },
          requestId,
        },
      });

      return updated;
    });
  }

  async listCaptainPayments(captainId: string, page = 1, limit = 20) {
    const skip = (page - 1) * limit;
    const [items, total] = await Promise.all([
      this.prisma.captainPayment.findMany({
        where: { captainId },
        orderBy: { submittedAt: 'desc' },
        skip,
        take: limit,
        include: { allocations: true },
      }),
      this.prisma.captainPayment.count({ where: { captainId } }),
    ]);
    return { items, total, page, limit };
  }

  async listAllPayments(status?: CaptainPaymentStatus, page = 1, limit = 20) {
    const skip = (page - 1) * limit;
    const where = status ? { status } : {};
    const [items, total] = await Promise.all([
      this.prisma.captainPayment.findMany({
        where,
        orderBy: { submittedAt: 'desc' },
        skip,
        take: limit,
        include: { allocations: true },
      }),
      this.prisma.captainPayment.count({ where }),
    ]);
    return { items, total, page, limit };
  }
}
