import { Module } from '@nestjs/common';
import { AdminFinancialController } from './admin-financial.controller';
import { AdminFinancialService } from './admin-financial.service';
import { CaptainFinancialController } from './captain-financial.controller';
import { CUSTOMER_DUE_LIMIT_CHECKER, CustomerDueLimitService } from './financial-due-limit.contract';
import { LedgerService } from './ledger/ledger.service';
import { FINANCIAL_EVENT_HANDLER, FinancialOutboxConsumer } from './outbox/financial-outbox.consumer';
import { CaptainPaymentsService } from './payments/captain-payments.service';
import { FinancialPostingService } from './posting/financial-posting.service';
import { FinancialProjectionsService } from './projections/financial-projections.service';
import { CaptainWalletService } from './wallet/captain-wallet.service';

@Module({
  controllers: [CaptainFinancialController, AdminFinancialController],
  providers: [
    LedgerService,
    FinancialProjectionsService,
    FinancialPostingService,
    FinancialOutboxConsumer,
    CaptainWalletService,
    CaptainPaymentsService,
    AdminFinancialService,
    {
      provide: CUSTOMER_DUE_LIMIT_CHECKER,
      useClass: CustomerDueLimitService,
    },
    {
      provide: FINANCIAL_EVENT_HANDLER,
      useExisting: FinancialOutboxConsumer,
    },
  ],
  exports: [
    CUSTOMER_DUE_LIMIT_CHECKER,
    FINANCIAL_EVENT_HANDLER,
    LedgerService,
    FinancialProjectionsService,
    FinancialPostingService,
    CaptainWalletService,
    CaptainPaymentsService,
  ],
})
export class FinancialModule {}
