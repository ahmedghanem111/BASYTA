import { PrismaService } from '../../prisma/prisma.service';
import { AdminRepository } from './admin.repository';

describe('AdminRepository phone search', () => {
  const prismaMock = {
    user: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
    captainProfile: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
    },
  };
  const repository = new AdminRepository(prismaMock as unknown as PrismaService);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('filters customer pagination and total by the normalized phone number', async () => {
    await repository.listCustomers(2, 20, '+201012345678');

    const where = {
      role: 'CUSTOMER',
      OR: [
        { phone: { startsWith: '01012345678' } },
        { phone: { startsWith: '+201012345678' } },
        { phone: { startsWith: '201012345678' } },
      ],
    };
    expect(prismaMock.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where, skip: 20, take: 20 }),
    );
    expect(prismaMock.user.count).toHaveBeenCalledWith({ where });
  });

  it('filters captain profiles through their linked account phone number', async () => {
    await repository.listCaptains(1, 20, '+201012345678');

    const where = {
      user: {
        is: {
          OR: [
            { phone: { startsWith: '01012345678' } },
            { phone: { startsWith: '+201012345678' } },
            { phone: { startsWith: '201012345678' } },
          ],
        },
      },
    };
    expect(prismaMock.captainProfile.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where, skip: 0, take: 20 }),
    );
    expect(prismaMock.captainProfile.count).toHaveBeenCalledWith({ where });
  });

  it('uses phone prefixes for short searches such as 011', async () => {
    await repository.listCustomers(1, 20, '011');

    expect(prismaMock.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          role: 'CUSTOMER',
          OR: [
            { phone: { startsWith: '011' } },
            { phone: { startsWith: '+2011' } },
            { phone: { startsWith: '2011' } },
          ],
        },
      }),
    );
  });
});
