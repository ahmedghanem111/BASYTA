import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  FinancialTransactionStatus,
  FinancialTransactionType,
  OrderType,
  Prisma,
} from '@prisma/client';
import { randomUUID } from 'crypto';
import { CURRENCY_EGP, Money } from '../money/money.util';

export interface JournalLineInput {
  accountCode: string;
  debit?: Money;
  credit?: Money;
  captainId?: string;
  customerId?: string;
  orderType?: OrderType;
  orderId?: string;
  memo?: string;
}

export interface PostTransactionInput {
  transactionType: FinancialTransactionType;
  sourceType: string;
  sourceId: string;
  idempotencyKey: string;
  description: string;
  reason?: string;
  createdByUserId?: string;
  lines: JournalLineInput[];
}

export const ACCOUNT_CODES = {
  CASH_ON_HAND: '1010',
  BANK_ASSET: '1020',
  EWALLET_ASSET: '1030',
  CUSTOMER_RECEIVABLES: '1100',
  CAPTAIN_RECEIVABLES: '1200',
  CASH_CLEARING: '1300',
  BANK_CLEARING: '1310',
  EWALLET_CLEARING: '1320',
  CAPTAIN_PAYABLES_HELD: '2100',
  CAPTAIN_ENTITLEMENTS_CONTROL: '2200',
  COMMISSION_REVENUE: '4100',
  CANCELLATION_REVENUE: '4200',
  ADJUSTMENTS_CONTROL: '5100',
} as const;

@Injectable()
export class LedgerService {
  /**
   * Validates double-entry balance (Total Debits === Total Credits) and posts
   * FinancialTransaction + JournalEntry + JournalLines atomically inside the caller's tx.
   */
  async postTransaction(tx: Prisma.TransactionClient, input: PostTransactionInput) {
    if (input.lines.length < 2) {
      throw new BadRequestException({
        code: 'INVALID_JOURNAL_ENTRY',
        message: 'Journal entry must contain at least two lines',
      });
    }

    const debits: Money[] = [];
    const credits: Money[] = [];

    for (const line of input.lines) {
      const debit = line.debit ?? Money.zero();
      const credit = line.credit ?? Money.zero();

      if (debit.isNegative() || credit.isNegative()) {
        throw new BadRequestException({
          code: 'INVALID_JOURNAL_AMOUNT',
          message: 'Journal line amounts cannot be negative',
        });
      }
      if ((debit.isPositive() && credit.isPositive()) || (debit.isZero() && credit.isZero())) {
        throw new BadRequestException({
          code: 'INVALID_JOURNAL_LINE_SIDE',
          message: 'Each journal line must have either a positive debit or a positive credit',
        });
      }
      debits.push(debit);
      credits.push(credit);
    }

    const totalDebits = Money.sum(debits);
    const totalCredits = Money.sum(credits);

    if (!totalDebits.equals(totalCredits) || !totalDebits.isPositive()) {
      throw new BadRequestException({
        code: 'UNBALANCED_JOURNAL_ENTRY',
        message: `Journal entry is imbalanced: debits=${totalDebits.toFixed2()}, credits=${totalCredits.toFixed2()}`,
      });
    }

    // Idempotency check inside transaction
    const existing = await tx.financialTransaction.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
      include: { journalEntries: { include: { lines: true } } },
    });
    if (existing) {
      return { idempotent: true, transaction: existing };
    }

    const uniqueCodes = [...new Set(input.lines.map((l) => l.accountCode))];
    const accounts = await tx.chartOfAccount.findMany({
      where: { code: { in: uniqueCodes }, isActive: true },
    });
    const accountByCode = new Map(accounts.map((a) => [a.code, a]));

    for (const code of uniqueCodes) {
      if (!accountByCode.has(code)) {
        throw new NotFoundException({
          code: 'ACCOUNT_NOT_FOUND',
          message: `Active chart of account "${code}" not found`,
        });
      }
    }

    const txRef = `TX-${Date.now()}-${randomUUID().slice(0, 6).toUpperCase()}`;
    const jeRef = `JE-${Date.now()}-${randomUUID().slice(0, 6).toUpperCase()}`;

    const createdTx = await tx.financialTransaction.create({
      data: {
        transactionNumber: txRef,
        transactionType: input.transactionType,
        status: FinancialTransactionStatus.POSTED,
        sourceType: input.sourceType,
        sourceId: input.sourceId,
        idempotencyKey: input.idempotencyKey,
        currency: CURRENCY_EGP,
        totalAmount: totalDebits.toPrismaDecimal(),
        description: input.description,
        reason: input.reason,
        createdByUserId: input.createdByUserId,
        journalEntries: {
          create: {
            entryNumber: jeRef,
            description: input.description,
            lines: {
              create: input.lines.map((line) => ({
                accountId: accountByCode.get(line.accountCode)!.id,
                debitAmount: (line.debit ?? Money.zero()).toPrismaDecimal(),
                creditAmount: (line.credit ?? Money.zero()).toPrismaDecimal(),
                currency: CURRENCY_EGP,
                captainId: line.captainId,
                customerId: line.customerId,
                orderType: line.orderType,
                orderId: line.orderId,
                memo: line.memo,
              })),
            },
          },
        },
      },
      include: {
        journalEntries: {
          include: { lines: { include: { account: true } } },
        },
      },
    });

    return { idempotent: false, transaction: createdTx };
  }

  /**
   * Reverses a POSTED FinancialTransaction atomically by inverting all JournalLines
   * and recording an immutable AuditLog entry. Never mutates or deletes original lines.
   */
  async reverseTransaction(
    tx: Prisma.TransactionClient,
    params: {
      transactionId: string;
      actorUserId: string;
      reason: string;
      idempotencyKey: string;
      requestId?: string;
    },
  ) {
    if (!params.reason || params.reason.trim().length < 3) {
      throw new BadRequestException({
        code: 'REVERSAL_REASON_REQUIRED',
        message: 'A mandatory correction reason is required for financial reversal',
      });
    }

    const existingReversal = await tx.financialTransaction.findUnique({
      where: { idempotencyKey: params.idempotencyKey },
      include: { journalEntries: { include: { lines: true } } },
    });
    if (existingReversal) {
      return { idempotent: true, reversalTransaction: existingReversal };
    }

    const lockedRows = await tx.$queryRaw<Array<{ id: string; status: string }>>`
      SELECT "id"::text, "status"::text
      FROM "financial_transactions"
      WHERE "id" = ${params.transactionId}::uuid
      FOR UPDATE
    `;
    if (!lockedRows[0]) {
      throw new NotFoundException({
        code: 'FINANCIAL_TRANSACTION_NOT_FOUND',
        message: 'Financial transaction not found',
      });
    }
    if (lockedRows[0].status === FinancialTransactionStatus.REVERSED) {
      throw new ConflictException({
        code: 'FINANCIAL_REVERSAL_NOT_ALLOWED',
        message: 'Transaction is already reversed',
      });
    }

    const original = await tx.financialTransaction.findUniqueOrThrow({
      where: { id: params.transactionId },
      include: {
        journalEntries: {
          include: { lines: { include: { account: true } } },
        },
      },
    });

    const originalEntry = original.journalEntries[0];
    if (!originalEntry) {
      throw new ConflictException({
        code: 'FINANCIAL_REVERSAL_NOT_ALLOWED',
        message: 'Original transaction has no journal entry to reverse',
      });
    }

    await tx.financialTransaction.update({
      where: { id: original.id },
      data: { status: FinancialTransactionStatus.REVERSED },
    });

    const txRef = `TX-REV-${Date.now()}-${randomUUID().slice(0, 6).toUpperCase()}`;
    const jeRef = `JE-REV-${Date.now()}-${randomUUID().slice(0, 6).toUpperCase()}`;

    const reversalTx = await tx.financialTransaction.create({
      data: {
        transactionNumber: txRef,
        transactionType: FinancialTransactionType.REVERSAL,
        status: FinancialTransactionStatus.POSTED,
        sourceType: original.sourceType,
        sourceId: original.sourceId,
        idempotencyKey: params.idempotencyKey,
        currency: original.currency,
        totalAmount: original.totalAmount,
        description: `Reversal of ${original.transactionNumber}: ${params.reason}`,
        reason: params.reason,
        createdByUserId: params.actorUserId,
        reversedTransactionId: original.id,
        journalEntries: {
          create: {
            entryNumber: jeRef,
            description: `Reversal of ${originalEntry.entryNumber}`,
            reversesEntryId: originalEntry.id,
            lines: {
              create: originalEntry.lines.map((line) => ({
                accountId: line.accountId,
                // Invert debit and credit
                debitAmount: line.creditAmount,
                creditAmount: line.debitAmount,
                currency: line.currency,
                captainId: line.captainId,
                customerId: line.customerId,
                orderType: line.orderType,
                orderId: line.orderId,
                memo: `Reversal: ${line.memo ?? original.transactionNumber}`,
              })),
            },
          },
        },
      },
      include: {
        journalEntries: {
          include: { lines: { include: { account: true } } },
        },
      },
    });

    await tx.auditLog.create({
      data: {
        actorUserId: params.actorUserId,
        actorRole: 'ADMIN',
        action: 'FINANCIAL_TRANSACTION_REVERSED',
        targetType: 'FinancialTransaction',
        targetId: original.id,
        beforeJson: { status: FinancialTransactionStatus.POSTED, totalAmount: original.totalAmount.toString() },
        afterJson: {
          status: FinancialTransactionStatus.REVERSED,
          reversalTransactionId: reversalTx.id,
          reason: params.reason,
        },
        requestId: params.requestId,
      },
    });

    return { idempotent: false, reversalTransaction: reversalTx, originalTransaction: original };
  }
}
