import { ConfigService } from '@nestjs/config';
import { OutboxStatus } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { OrderEventsPublisher } from './order-events.publisher';
import { OutboxWorkerService } from './outbox-worker.service';

describe('OutboxWorkerService (Unit)', () => {
  it('retries with exponential backoff on publish failure and marks FAILED on maxAttempts', async () => {
    const updateMock = jest.fn().mockResolvedValue({});
    const mockPrisma = {
      $transaction: jest.fn(),
      outboxEvent: { update: updateMock },
    } as unknown as PrismaService;
    const mockConfig = { get: jest.fn().mockReturnValue('test') } as unknown as ConfigService;
    const failingPublisher: OrderEventsPublisher = {
      publish: jest.fn().mockRejectedValue(new Error('Broker down')),
    };

    const worker = new OutboxWorkerService(mockPrisma, mockConfig, failingPublisher);
    jest.spyOn(worker, 'claimDueEvents').mockResolvedValueOnce([
      {
        id: 'evt-1',
        event_type: 'OrderCreated',
        aggregate_type: 'RIDE',
        aggregate_id: 'ord-1',
        sequence: 1,
        payload: { type: 'OrderCreated', orderType: 'RIDE', orderId: 'ord-1', customerId: 'c-1' },
        attempts: 1,
        max_attempts: 5,
      },
      {
        id: 'evt-2',
        event_type: 'OrderCreated',
        aggregate_type: 'RIDE',
        aggregate_id: 'ord-2',
        sequence: 1,
        payload: { type: 'OrderCreated', orderType: 'RIDE', orderId: 'ord-2', customerId: 'c-1' },
        attempts: 4,
        max_attempts: 5,
      },
    ]);

    const res = await worker.processBatch();
    expect(res).toEqual({ claimed: 2, published: 0, retried: 1, failed: 1 });
    expect(updateMock).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: { id: 'evt-1' },
        data: expect.objectContaining({ status: OutboxStatus.PENDING, attempts: 2, lastError: 'Broker down' }),
      }),
    );
    expect(updateMock).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: { id: 'evt-2' },
        data: expect.objectContaining({ status: OutboxStatus.FAILED, attempts: 5 }),
      }),
    );
  });
});
