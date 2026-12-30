import { ForbiddenException } from '@nestjs/common';
import { CaptainApprovalStatus, CaptainAvailability, CaptainDocType } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { CaptainsRepository } from './captains.repository';
import { CaptainsService } from './captains.service';
import { LocalMockStorageProvider } from './providers/storage.provider';

describe('CaptainsService (Unit)', () => {
  const mockRepo = {
    findCaptainProfile: jest.fn(),
    updateAvailability: jest.fn(),
    upsertDocument: jest.fn(),
  } as unknown as jest.Mocked<CaptainsRepository>;

  const mockAudit = { log: jest.fn() } as unknown as jest.Mocked<AuditService>;
  const service = new CaptainsService(mockRepo, mockAudit, new LocalMockStorageProvider());

  it('blocks unapproved captain from toggling AVAILABLE (BR-009 / FR-CAP-005)', async () => {
    mockRepo.findCaptainProfile.mockResolvedValueOnce({
      userId: 'cap-1',
      approvalStatus: CaptainApprovalStatus.PENDING,
    } as never);

    await expect(
      service.updateAvailability('cap-1', { availability: CaptainAvailability.AVAILABLE }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('blocks registering document outside captain private storage prefix (IDOR)', async () => {
    mockRepo.findCaptainProfile.mockResolvedValueOnce({
      userId: 'cap-1',
      approvalStatus: CaptainApprovalStatus.PENDING,
    } as never);

    await expect(
      service.registerDocument('cap-1', {
        docType: CaptainDocType.DRIVER_LICENSE,
        storageKey: 'private/captain-docs/other-captain/license.jpg',
      }),
    ).rejects.toThrow(ForbiddenException);
  });
});
