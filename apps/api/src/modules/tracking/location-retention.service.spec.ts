import { PrismaService } from '../../prisma/prisma.service';
import { LocationRetentionService, MAX_RETENTION_BATCH_SIZE } from './location-retention.service';

describe('LocationRetentionService (Unit)', () => {
  it('caps batchSize at 10,000 rows and stops when batch deletes fewer than batchSize', async () => {
    const executeRawUnsafe = jest.fn().mockResolvedValue(0);
    const executeRaw = jest.fn().mockResolvedValueOnce(5).mockResolvedValueOnce(0);
    const mockPrisma = {
      $transaction: jest.fn(async (fn: any) => fn({ $executeRawUnsafe: executeRawUnsafe, $executeRaw: executeRaw })),
    } as unknown as PrismaService;

    const svc = new LocationRetentionService(mockPrisma);
    const res = await svc.purgeExpiredLocationUpdates({ batchSize: 50_000, lockTimeoutMs: 2000 });

    expect(res.deletedCount).toBe(5);
    expect(res.batches).toBe(1);
    expect(res.retries).toBe(0);
    expect(executeRawUnsafe).toHaveBeenCalledWith(`SET LOCAL lock_timeout = '2000ms'`);
    expect(MAX_RETENTION_BATCH_SIZE).toBe(10_000);
  });

  it('retries transient lock timeout errors (55P03) and succeeds', async () => {
    const executeRawUnsafe = jest.fn().mockResolvedValue(0);
    const executeRaw = jest
      .fn()
      .mockRejectedValueOnce(new Error('ERROR: canceling statement due to lock timeout (55P03)'))
      .mockResolvedValueOnce(3);
    const mockPrisma = {
      $transaction: jest.fn(async (fn: any) => fn({ $executeRawUnsafe: executeRawUnsafe, $executeRaw: executeRaw })),
    } as unknown as PrismaService;

    const svc = new LocationRetentionService(mockPrisma);
    const res = await svc.purgeExpiredLocationUpdates({ maxRetries: 2 });

    expect(res.deletedCount).toBe(3);
    expect(res.retries).toBe(1);
    expect(res.batches).toBe(1);
  });
});
