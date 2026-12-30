import { CaptainApplicationStatus, CaptainDocType } from '@prisma/client';
import { CaptainApplicationsRepository } from './captain-applications.repository';
import { PrismaService } from '../../prisma/prisma.service';

describe('CaptainApplicationsRepository', () => {
  const missingRequiredDocuments: Array<{
    missing: CaptainDocType;
    present: CaptainDocType[];
  }> = [
    {
      missing: CaptainDocType.NATIONAL_ID_FRONT,
      present: [CaptainDocType.NATIONAL_ID_BACK, CaptainDocType.PERSONAL_PHOTO],
    },
    {
      missing: CaptainDocType.NATIONAL_ID_BACK,
      present: [CaptainDocType.NATIONAL_ID_FRONT, CaptainDocType.PERSONAL_PHOTO],
    },
    {
      missing: CaptainDocType.PERSONAL_PHOTO,
      present: [CaptainDocType.NATIONAL_ID_FRONT, CaptainDocType.NATIONAL_ID_BACK],
    },
  ];

  it('claims only a pending/review application before creating its approved profile', async () => {
    const tx = {
      captainApplication: {
        findUnique: jest.fn().mockResolvedValue({
          userId: 'captain-1',
          fullName: 'Captain',
          vehicleType: 'MOTORCYCLE',
          documents: [
            { docType: CaptainDocType.NATIONAL_ID_FRONT },
            { docType: CaptainDocType.NATIONAL_ID_BACK },
            { docType: CaptainDocType.PERSONAL_PHOTO },
          ],
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ status: CaptainApplicationStatus.APPROVED }),
      },
      captainProfile: { upsert: jest.fn().mockResolvedValue({ userId: 'captain-1' }) },
      user: { update: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      $transaction: jest.fn((callback: (client: typeof tx) => unknown) => callback(tx)),
    } as unknown as PrismaService;
    const repository = new CaptainApplicationsRepository(prisma);

    await expect(repository.decide('captain-1', 'admin-1', 'APPROVED')).resolves.toMatchObject({
      result: 'OK',
    });
    expect(tx.captainApplication.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: 'captain-1',
          status: { in: [CaptainApplicationStatus.PENDING, CaptainApplicationStatus.UNDER_REVIEW] },
        },
      }),
    );
    expect(tx.captainProfile.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          userId: 'captain-1',
          nationalIdentityUserId: 'captain-1',
          approvalStatus: 'APPROVED',
        }),
      }),
    );
  });

  it('returns already reviewed when a concurrent decision loses the conditional status update', async () => {
    const tx = {
      captainApplication: {
        findUnique: jest.fn().mockResolvedValue({
          userId: 'captain-1',
          documents: [
            { docType: CaptainDocType.NATIONAL_ID_FRONT },
            { docType: CaptainDocType.NATIONAL_ID_BACK },
            { docType: CaptainDocType.PERSONAL_PHOTO },
          ],
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      captainProfile: { upsert: jest.fn() },
      user: { update: jest.fn() },
    };
    const prisma = {
      $transaction: jest.fn((callback: (client: typeof tx) => unknown) => callback(tx)),
    } as unknown as PrismaService;
    const repository = new CaptainApplicationsRepository(prisma);

    await expect(repository.decide('captain-1', 'admin-1', 'APPROVED')).resolves.toEqual({
      result: 'ALREADY_REVIEWED',
    });
    expect(tx.captainProfile.upsert).not.toHaveBeenCalled();
  });

  it.each(missingRequiredDocuments)(
    'does not approve an application when the required image $missing is absent',
    async ({ present }) => {
      const tx = {
        captainApplication: {
          findUnique: jest.fn().mockResolvedValue({
            userId: 'captain-1',
            documents: present.map((docType) => ({ docType })),
          }),
          updateMany: jest.fn(),
        },
        captainProfile: { upsert: jest.fn() },
        user: { update: jest.fn() },
      };
      const prisma = {
        $transaction: jest.fn((callback: (client: typeof tx) => unknown) => callback(tx)),
      } as unknown as PrismaService;
      const repository = new CaptainApplicationsRepository(prisma);

      await expect(repository.decide('captain-1', 'admin-1', 'APPROVED')).resolves.toEqual({
        result: 'DOCUMENTS_REQUIRED',
      });
      expect(tx.captainApplication.updateMany).not.toHaveBeenCalled();
    },
  );

  it('filters the admin list by status and normalized phone while paginating', async () => {
    const prisma = {
      captainApplication: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
      },
    } as unknown as PrismaService;
    const repository = new CaptainApplicationsRepository(prisma);

    await repository.list(2, 10, CaptainApplicationStatus.PENDING, '+201012345678');

    const expectedWhere = {
      status: CaptainApplicationStatus.PENDING,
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
    expect(prisma.captainApplication.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expectedWhere, skip: 10, take: 10 }),
    );
    expect(prisma.captainApplication.count).toHaveBeenCalledWith({ where: expectedWhere });
  });
});
