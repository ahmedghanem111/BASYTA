import { Prisma, OrderType } from '@prisma/client';
import { REALTIME_OUTBOX_CONSUMER, RealtimeOutboxPublisher } from './realtime-outbox.publisher';

describe('RealtimeOutboxPublisher (Crash / Fault-Injection Safety)', () => {
  const baseEvent = {
    eventId: '11111111-1111-4111-8111-111111111111',
    sequence: 1,
    type: 'OrderStatusChanged',
    orderType: OrderType.RIDE,
    orderId: '22222222-2222-4222-8222-222222222222',
    fromStatus: 'REQUESTED',
    toStatus: 'ACCEPTED',
  };

  it('throws transient error and never records REALTIME_SOCKET when gateway.server is missing', async () => {
    const prisma = {
      outboxConsumerProcessing: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn(),
      },
    } as any;
    const gateway = { server: undefined } as any;
    const publisher = new RealtimeOutboxPublisher(prisma, gateway);

    await expect(publisher.publishFromOutbox(baseEvent)).rejects.toThrow(
      'Realtime gateway server is not initialized',
    );
    expect(prisma.outboxConsumerProcessing.create).not.toHaveBeenCalled();
  });

  it('never records REALTIME_SOCKET if Socket.IO emit throws, allowing retry to emit', async () => {
    const emit = jest.fn().mockImplementationOnce(() => {
      throw new Error('Socket transport error');
    });
    const to = jest.fn().mockReturnValue({ emit });
    const prisma = {
      outboxConsumerProcessing: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({}),
      },
    } as any;
    const gateway = { server: { to } } as any;
    const publisher = new RealtimeOutboxPublisher(prisma, gateway);

    await expect(publisher.publishFromOutbox(baseEvent)).rejects.toThrow('Socket transport error');
    expect(prisma.outboxConsumerProcessing.create).not.toHaveBeenCalled();

    // Retry succeeds and emits
    const retryRes = await publisher.publishFromOutbox(baseEvent);
    expect(retryRes).toEqual({ published: true, duplicate: false });
    expect(emit).toHaveBeenCalledTimes(3); // 1 failed + 2 rooms on retry
    expect(prisma.outboxConsumerProcessing.create).toHaveBeenCalledWith({
      data: {
        eventId: baseEvent.eventId,
        consumerName: REALTIME_OUTBOX_CONSUMER,
      },
    });
  });

  it('re-emits on retry if crash happened after emit but before outboxConsumerProcessing.create, then deduplicates', async () => {
    const emit = jest.fn();
    const to = jest.fn().mockReturnValue({ emit });
    let stored: unknown = null;
    const prisma = {
      outboxConsumerProcessing: {
        findUnique: jest.fn().mockImplementation(async () => stored),
        create: jest
          .fn()
          .mockRejectedValueOnce(new Error('DB connection lost after emit'))
          .mockImplementationOnce(async (args: any) => {
            stored = args.data;
            return args.data;
          }),
      },
    } as any;
    const gateway = { server: { to } } as any;
    const publisher = new RealtimeOutboxPublisher(prisma, gateway);

    // First attempt emits, then fails writing outbox_consumer_processing
    await expect(publisher.publishFromOutbox(baseEvent)).rejects.toThrow('DB connection lost after emit');
    expect(emit).toHaveBeenCalledTimes(2);

    // Retry re-emits (at-least-once) and persists REALTIME_SOCKET
    const retryRes = await publisher.publishFromOutbox(baseEvent);
    expect(retryRes).toEqual({ published: true, duplicate: false });
    expect(emit).toHaveBeenCalledTimes(4);

    // Subsequent duplicate delivery skips emission
    const dupRes = await publisher.publishFromOutbox(baseEvent);
    expect(dupRes).toEqual({ published: false, duplicate: true });
    expect(emit).toHaveBeenCalledTimes(4);
  });

  it('handles concurrent P2002 on post-emit create gracefully', async () => {
    const emit = jest.fn();
    const to = jest.fn().mockReturnValue({ emit });
    const p2002 = new Prisma.PrismaClientKnownRequestError('Unique', {
      code: 'P2002',
      clientVersion: '6.0.0',
    });
    const prisma = {
      outboxConsumerProcessing: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockRejectedValue(p2002),
      },
    } as any;
    const gateway = { server: { to } } as any;
    const publisher = new RealtimeOutboxPublisher(prisma, gateway);

    const res = await publisher.publishFromOutbox(baseEvent);
    expect(res).toEqual({ published: true, duplicate: true });
    expect(emit).toHaveBeenCalledTimes(2);
  });
});
