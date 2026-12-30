import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { CaptainApprovalStatus, CaptainAvailability } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { CaptainsRepository } from './captains.repository';
import {
  ApplyCaptainDto,
  RegisterCaptainDocDto,
  RequestCaptainDocUploadDto,
  UpdateCaptainAvailabilityDto,
} from './dto/captains.dto';
import { STORAGE_PROVIDER, StorageProvider } from './providers/storage.provider';

@Injectable()
export class CaptainsService {
  constructor(
    private readonly captainsRepo: CaptainsRepository,
    private readonly auditService: AuditService,
    @Inject(STORAGE_PROVIDER) private readonly storageProvider: StorageProvider,
  ) {}

  async apply(userId: string, dto: ApplyCaptainDto) {
    const profile = await this.captainsRepo.upsertCaptainApplication(
      userId,
      dto.fullName,
      dto.vehicleType,
    );
    await this.auditService.log({
      actorUserId: userId,
      actorRole: 'CAPTAIN',
      action: 'CAPTAIN_PROFILE_APPLIED',
      targetType: 'CaptainProfile',
      targetId: userId,
      afterJson: { vehicleType: dto.vehicleType },
    });
    return profile;
  }

  async getMyProfile(userId: string) {
    const profile = await this.captainsRepo.findCaptainProfile(userId);
    if (!profile) {
      throw new NotFoundException({ code: 'CAPTAIN_PROFILE_NOT_FOUND', messageKey: 'common.errorGeneric' });
    }
    return {
      ...profile,
      ratingAvg: profile.ratingAvg.toString(),
    };
  }

  async updateAvailability(userId: string, dto: UpdateCaptainAvailabilityDto) {
    const profile = await this.captainsRepo.findCaptainProfile(userId);
    if (!profile) {
      throw new NotFoundException({ code: 'CAPTAIN_PROFILE_NOT_FOUND', messageKey: 'common.errorGeneric' });
    }

    // BR-009 / FR-CAP-005: Unapproved captains cannot go AVAILABLE or perform operational actions
    if (
      dto.availability === CaptainAvailability.AVAILABLE &&
      profile.approvalStatus !== CaptainApprovalStatus.APPROVED
    ) {
      throw new ForbiddenException({
        code: 'CAPTAIN_NOT_APPROVED',
        messageKey: 'common.errorGeneric',
      });
    }

    return this.captainsRepo.updateAvailability(userId, dto.availability);
  }

  async requestDocumentUploadUrl(userId: string, dto: RequestCaptainDocUploadDto) {
    const profile = await this.captainsRepo.findCaptainProfile(userId);
    if (!profile) {
      throw new NotFoundException({ code: 'CAPTAIN_PROFILE_NOT_FOUND', messageKey: 'common.errorGeneric' });
    }

    return this.storageProvider.createSignedUploadUrl({
      ownerId: userId,
      folder: 'captain-docs',
      filename: dto.filename,
      contentType: dto.contentType,
    });
  }

  async registerDocument(userId: string, dto: RegisterCaptainDocDto) {
    const profile = await this.captainsRepo.findCaptainProfile(userId);
    if (!profile) {
      throw new NotFoundException({ code: 'CAPTAIN_PROFILE_NOT_FOUND', messageKey: 'common.errorGeneric' });
    }

    // Ownership check: ensure storageKey belongs to this Captain's private prefix
    if (!dto.storageKey.startsWith(`private/captain-docs/${userId}/`)) {
      throw new ForbiddenException({
        code: 'INVALID_DOCUMENT_OWNERSHIP',
        messageKey: 'common.errorGeneric',
      });
    }

    return this.captainsRepo.upsertDocument(userId, dto.docType, dto.storageKey);
  }

  async listMyDocuments(userId: string) {
    return this.captainsRepo.listDocuments(userId);
  }
}
