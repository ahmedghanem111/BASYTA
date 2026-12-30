import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { CaptainApprovalStatus, Prisma, UserStatus } from '@prisma/client';
import { normalizeEgyptianMobilePhone } from '@basyta/shared-types';
import { AuditService } from '../audit/audit.service';
import { ConnectionRegistryService } from '../realtime/connection-registry.service';
import { AdminRepository } from './admin.repository';
import {
  CaptainDecisionDto,
  MobileSearchPaginationQueryDto,
  PaginationQueryDto,
  UpdatePlatformSettingDto,
} from './dto/admin.dto';

@Injectable()
export class AdminService {
  constructor(
    private readonly adminRepo: AdminRepository,
    private readonly auditService: AuditService,
    @Optional() private readonly connectionRegistry?: ConnectionRegistryService,
  ) {}

  listCustomers(query: MobileSearchPaginationQueryDto) {
    return this.adminRepo.listCustomers(
      query.page,
      query.limit,
      this.normalizePhoneSearch(query.phone),
    );
  }

  async updateCustomerStatus(
    actorUserId: string,
    customerId: string,
    status: UserStatus,
    requestId?: string,
  ) {
    const existing = await this.adminRepo.findCustomerById(customerId);
    if (!existing) {
      throw new NotFoundException({
        code: 'CUSTOMER_NOT_FOUND',
        messageKey: 'common.errorGeneric',
      });
    }

    const updated = await this.adminRepo.updateUserStatusAndRevokeIfSuspended(customerId, status);
    if (status === UserStatus.SUSPENDED) {
      this.connectionRegistry?.disconnectUser(customerId, 'ACCOUNT_SUSPENDED');
    }
    await this.auditService.log({
      actorUserId,
      actorRole: 'ADMIN',
      action: 'ADMIN_CUSTOMER_STATUS_UPDATED',
      targetType: 'User',
      targetId: customerId,
      beforeJson: { status: existing.status },
      afterJson: { status: updated.status },
      requestId,
    });
    return updated;
  }

  listCaptains(query: MobileSearchPaginationQueryDto) {
    return this.adminRepo.listCaptains(
      query.page,
      query.limit,
      this.normalizePhoneSearch(query.phone),
    );
  }

  private normalizePhoneSearch(phone?: string): string | undefined {
    if (!phone?.trim()) return undefined;
    const normalized = normalizeEgyptianMobilePhone(phone);
    if (normalized) return normalized;
    const partialDigits = phone
      .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x660))
      .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x6f0))
      .replace(/[^\d]/g, '');
    if (
      !partialDigits ||
      partialDigits.length > 14
    ) {
      throw new BadRequestException({
        code: 'INVALID_MOBILE_PHONE_SEARCH',
        messageKey: 'common.errorGeneric',
      });
    }
    return partialDigits;
  }

  async decideCaptain(
    actorUserId: string,
    captainId: string,
    dto: CaptainDecisionDto,
    requestId?: string,
  ) {
    const existing = await this.adminRepo.findCaptainById(captainId);
    if (!existing) {
      throw new NotFoundException({ code: 'CAPTAIN_NOT_FOUND', messageKey: 'common.errorGeneric' });
    }

    if (
      dto.approvalStatus === CaptainApprovalStatus.REJECTED &&
      (!dto.rejectionReason || dto.rejectionReason.trim().length === 0)
    ) {
      throw new BadRequestException({
        code: 'REJECTION_REASON_REQUIRED',
        messageKey: 'common.errorGeneric',
      });
    }
    if (dto.approvalStatus === CaptainApprovalStatus.APPROVED && !existing.nationalIdentityUserId) {
      throw new ConflictException({
        code: 'CAPTAIN_NATIONAL_IDENTITY_REQUIRED',
        messageKey: 'common.errorGeneric',
      });
    }

    const updated = await this.adminRepo.updateCaptainDecision(
      captainId,
      dto.approvalStatus,
      dto.rejectionReason,
    );

    if (dto.approvalStatus === CaptainApprovalStatus.SUSPENDED) {
      this.connectionRegistry?.disconnectUser(captainId, 'ACCOUNT_SUSPENDED');
    }

    await this.auditService.log({
      actorUserId,
      actorRole: 'ADMIN',
      action: 'ADMIN_CAPTAIN_DECISION',
      targetType: 'CaptainProfile',
      targetId: captainId,
      beforeJson: { approvalStatus: existing.approvalStatus },
      afterJson: {
        approvalStatus: updated.approvalStatus,
        rejectionReason: updated.rejectionReason,
      },
      requestId,
    });

    return updated;
  }

  listAuditLogs(query: PaginationQueryDto) {
    return this.auditService.listLogs(query.page, query.limit);
  }

  listSettings() {
    return this.adminRepo.listSettings();
  }

  async updateSetting(
    actorUserId: string,
    key: string,
    dto: UpdatePlatformSettingDto,
    requestId?: string,
  ) {
    const existing = await this.adminRepo.findSetting(key);
    if (!existing) {
      throw new NotFoundException({ code: 'SETTING_NOT_FOUND', messageKey: 'common.errorGeneric' });
    }

    const updated = await this.adminRepo.updateSetting(
      key,
      dto.valueJson as Prisma.InputJsonValue,
      actorUserId,
    );

    await this.auditService.log({
      actorUserId,
      actorRole: 'ADMIN',
      action: 'ADMIN_SETTING_UPDATED',
      targetType: 'PlatformSetting',
      targetId: key,
      beforeJson: existing.valueJson as Prisma.InputJsonValue,
      afterJson: updated.valueJson as Prisma.InputJsonValue,
      requestId,
    });

    return updated;
  }
}
