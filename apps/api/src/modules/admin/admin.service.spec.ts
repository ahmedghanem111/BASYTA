import { ConflictException } from '@nestjs/common';
import { CaptainApprovalStatus } from '@prisma/client';
import { AdminService } from './admin.service';
import { AdminRepository } from './admin.repository';
import { AuditService } from '../audit/audit.service';

describe('AdminService captain decisions', () => {
  const repository = {
    findCaptainById: jest.fn(),
    updateCaptainDecision: jest.fn(),
  } as unknown as jest.Mocked<AdminRepository>;
  const audit = { log: jest.fn() } as unknown as jest.Mocked<AuditService>;
  const service = new AdminService(repository, audit);

  beforeEach(() => jest.clearAllMocks());

  it('blocks legacy approval when the captain has no uniquely linked National ID', async () => {
    repository.findCaptainById.mockResolvedValue({
      userId: 'captain-1',
      nationalIdentityUserId: null,
      approvalStatus: CaptainApprovalStatus.PENDING,
    } as never);

    await expect(
      service.decideCaptain('admin-1', 'captain-1', {
        approvalStatus: CaptainApprovalStatus.APPROVED,
      }),
    ).rejects.toThrow(ConflictException);
    expect(repository.updateCaptainDecision).not.toHaveBeenCalled();
  });

  it('preserves legacy approval for profiles already linked to a unique National ID', async () => {
    repository.findCaptainById.mockResolvedValue({
      userId: 'captain-1',
      nationalIdentityUserId: 'captain-1',
      approvalStatus: CaptainApprovalStatus.PENDING,
    } as never);
    repository.updateCaptainDecision.mockResolvedValue({
      userId: 'captain-1',
      approvalStatus: CaptainApprovalStatus.APPROVED,
    } as never);

    await expect(
      service.decideCaptain('admin-1', 'captain-1', {
        approvalStatus: CaptainApprovalStatus.APPROVED,
      }),
    ).resolves.toMatchObject({ approvalStatus: CaptainApprovalStatus.APPROVED });
    expect(repository.updateCaptainDecision).toHaveBeenCalled();
  });
});
