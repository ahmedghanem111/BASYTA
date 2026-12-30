import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { PrismaService } from '../prisma/prisma.service';
import { HealthController } from './health.controller';

describe('HealthController', () => {
  it('returns live ok status', async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [HealthController],
      providers: [
        {
          provide: PrismaService,
          useValue: {
            checkDatabaseHealth: jest.fn().mockResolvedValue({ status: 'up', postgis: 'available' }),
          },
        },
        {
          provide: ConfigService,
          useValue: { get: jest.fn().mockReturnValue('test') },
        },
      ],
    }).compile();

    const controller = moduleRef.get(HealthController);
    const live = controller.getLive();
    expect(live.status).toBe('ok');
    expect(live.service).toBe('basyta-api');

    const ready = await controller.getReady();
    expect(ready.status).toBe('ok');
    expect(ready.database?.postgis).toBe('available');
  });
});
