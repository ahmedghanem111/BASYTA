import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { OrderType } from '@prisma/client';
import {
  FINANCIAL_EVENT_HANDLER,
  FinancialOutboxConsumer,
} from '../../financial/outbox/financial-outbox.consumer';
import { RealtimeOutboxPublisher } from '../../realtime/realtime-outbox.publisher';

export const ORDER_EVENTS_PUBLISHER = Symbol('ORDER_EVENTS_PUBLISHER');

export type OrderDomainEvent =
  | { eventId?: string; sequence?: number; type: 'OrderCreated'; orderType: OrderType; orderId: string; customerId: string }
  | { eventId?: string; sequence?: number; type: 'OrderOfferedToCaptain'; orderType: OrderType; orderId: string; captainId: string; offerId: string }
  | { eventId?: string; sequence?: number; type: 'CaptainAcceptedOrder'; orderType: OrderType; orderId: string; captainId: string }
  | { eventId?: string; sequence?: number; type: 'CaptainDeclinedOrder'; orderType: OrderType; orderId: string; captainId: string }
  | { eventId?: string; sequence?: number; type: 'OrderStatusChanged'; orderType: OrderType; orderId: string; fromStatus: string | null; toStatus: string }
  | { eventId?: string; sequence?: number; type: 'OrderCancelled'; orderType: OrderType; orderId: string; cancelledByRole: string; feeAmount: string }
  | { eventId?: string; sequence?: number; type: 'DeliveryCompleted'; orderId: string; captainId: string; customerId: string };

export interface OrderEventsPublisher {
  publish(event: OrderDomainEvent): Promise<void>;
}

@Injectable()
export class InMemoryOrderEventsPublisher implements OrderEventsPublisher {
  private readonly logger = new Logger(InMemoryOrderEventsPublisher.name);
  private readonly events: OrderDomainEvent[] = [];

  constructor(
    @Optional()
    @Inject(FINANCIAL_EVENT_HANDLER)
    private readonly financialHandler?: FinancialOutboxConsumer,
    @Optional()
    private readonly realtimePublisher?: RealtimeOutboxPublisher,
  ) {}

  async publish(event: OrderDomainEvent): Promise<void> {
    if (this.financialHandler) {
      await this.financialHandler.handleOrderEvent(event);
    }
    if (this.realtimePublisher) {
      await this.realtimePublisher.publishFromOutbox(event);
    }
    this.events.push(event);
    this.logger.log(
      JSON.stringify({
        event: 'domain_event',
        eventId: event.eventId,
        type: event.type,
        orderId: event.orderId,
      }),
    );
  }

  getPublishedEvents(): readonly OrderDomainEvent[] {
    return this.events;
  }

  clearEvents(): void {
    this.events.length = 0;
  }
}
