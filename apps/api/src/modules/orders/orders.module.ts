import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { CaptainsModule } from '../captains/captains.module';
import { FinancialModule } from '../financial/financial.module';
import { PricingModule } from '../pricing/pricing.module';
import { RealtimeModule } from '../realtime/realtime.module';
import {
  DeterministicEligibleCaptainStrategy,
  DISPATCH_STRATEGY,
} from './dispatch/dispatch-strategy';
import {
  InMemoryOrderEventsPublisher,
  ORDER_EVENTS_PUBLISHER,
} from './events/order-events.publisher';
import { OutboxRecoveryController } from './events/outbox-recovery.controller';
import { OutboxRecoveryService } from './events/outbox-recovery.service';
import { OutboxWorkerService } from './events/outbox-worker.service';
import {
  AdminOrdersController,
  CaptainOrdersController,
  CustomerOrdersController,
} from './orders.controller';
import { OrdersRepository } from './orders.repository';
import { OrdersService } from './orders.service';
import { DeliveryProofOtpService } from './services/delivery-proof-otp.service';

@Module({
  imports: [PricingModule, FinancialModule, AuthModule, CaptainsModule, RealtimeModule],
  controllers: [
    CustomerOrdersController,
    CaptainOrdersController,
    AdminOrdersController,
    OutboxRecoveryController,
  ],
  providers: [
    OrdersRepository,
    OrdersService,
    DeliveryProofOtpService,
    OutboxWorkerService,
    OutboxRecoveryService,
    {
      provide: DISPATCH_STRATEGY,
      useClass: DeterministicEligibleCaptainStrategy,
    },
    {
      provide: ORDER_EVENTS_PUBLISHER,
      useClass: InMemoryOrderEventsPublisher,
    },
  ],
  exports: [OrdersService, ORDER_EVENTS_PUBLISHER, OutboxWorkerService],
})
export class OrdersModule {}
