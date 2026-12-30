import { Injectable, Logger } from '@nestjs/common';
import { OrderType, RideStatus } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { FinancialPostingService } from '../posting/financial-posting.service';

export const FINANCIAL_EVENT_HANDLER = Symbol('FINANCIAL_EVENT_HANDLER');

export interface OrderEventLike {
  eventId?: string;
  type: string;
  orderType?: OrderType;
  orderId: string;
  toStatus?: string;
  feeAmount?: string;
}

@Injectable()
export class FinancialOutboxConsumer {
  private readonly logger = new Logger(FinancialOutboxConsumer.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly posting: FinancialPostingService,
  ) {}

  async handleOrderEvent(event: OrderEventLike): Promise<void> {
    if (event.eventId) {
      const [alreadyLegacy, alreadyConsumer] = await Promise.all([
        this.prisma.financialOutboxProcessed.findUnique({ where: { eventId: event.eventId } }),
        this.prisma.outboxConsumerProcessing.findUnique({
          where: { eventId_consumerName: { eventId: event.eventId, consumerName: 'FINANCIAL' } },
        }),
      ]);
      if (alreadyLegacy || alreadyConsumer) {
        return;
      }
    }

    if (event.type === 'OrderStatusChanged' && event.orderType === OrderType.RIDE && event.toStatus === RideStatus.COMPLETED) {
      await this.posting.postRideCompleted(event.orderId, `RIDE_COMMISSION:${event.orderId}`);
    } else if (event.type === 'DeliveryCompleted') {
      await this.posting.postDeliveryCompleted(event.orderId, `DELIVERY_COMMISSION:${event.orderId}`);
    } else if (event.type === 'OrderCancelled' && event.orderType) {
      await this.posting.postCancellationByOrder(event.orderType, event.orderId);
    }

    if (event.eventId) {
      try {
        await this.prisma.$transaction([
          this.prisma.financialOutboxProcessed.create({
            data: {
              eventId: event.eventId,
              eventType: event.type,
            },
          }),
          this.prisma.outboxConsumerProcessing.create({
            data: {
              eventId: event.eventId,
              consumerName: 'FINANCIAL',
            },
          }),
        ]);
      } catch {
        // Ignore P2002 if another worker raced after idempotent posting
        this.logger.debug(`Outbox event ${event.eventId} already marked processed`);
      }
    }
  }
}
