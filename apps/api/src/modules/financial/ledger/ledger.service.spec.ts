import { BadRequestException } from '@nestjs/common';
import { FinancialTransactionType, Prisma } from '@prisma/client';
import { Money } from '../money/money.util';
import { ACCOUNT_CODES, LedgerService } from './ledger.service';

describe('LedgerService (Double-Entry Validation)', () => {
  const service = new LedgerService();
  const dummyTx = {} as Prisma.TransactionClient;

  it('rejects imbalanced journal entries where Total Debits !== Total Credits', async () => {
    await expect(
      service.postTransaction(dummyTx, {
        transactionType: FinancialTransactionType.RIDE_COMMISSION,
        sourceType: 'RIDE_ORDER',
        sourceId: '00000000-0000-0000-0000-000000000001',
        idempotencyKey: 'test-imbalanced',
        description: 'Imbalanced test',
        lines: [
          { accountCode: ACCOUNT_CODES.CAPTAIN_RECEIVABLES, debit: Money.fromDecimal('10.00') },
          { accountCode: ACCOUNT_CODES.COMMISSION_REVENUE, credit: Money.fromDecimal('9.00') },
        ],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects journal lines that have both debit and credit positive', async () => {
    await expect(
      service.postTransaction(dummyTx, {
        transactionType: FinancialTransactionType.RIDE_COMMISSION,
        sourceType: 'RIDE_ORDER',
        sourceId: '00000000-0000-0000-0000-000000000002',
        idempotencyKey: 'test-both-sides',
        description: 'Both sides test',
        lines: [
          {
            accountCode: ACCOUNT_CODES.CAPTAIN_RECEIVABLES,
            debit: Money.fromDecimal('10.00'),
            credit: Money.fromDecimal('5.00'),
          },
          { accountCode: ACCOUNT_CODES.COMMISSION_REVENUE, credit: Money.fromDecimal('5.00') },
        ],
      }),
    ).rejects.toThrow(BadRequestException);
  });
});
