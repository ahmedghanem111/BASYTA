import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { CaptainApplicationStatus, CaptainDocType, VehicleType } from '@prisma/client';
import { normalizeEgyptianMobilePhone } from '@basyta/shared-types';
import { ReadStream } from 'node:fs';
import { CaptainApplicationsRepository } from './captain-applications.repository';
import {
  CAPTAIN_IMAGE_STORAGE,
  CaptainImageStorage,
} from './providers/captain-image-storage.provider';

export const MAX_CAPTAIN_APPLICATION_IMAGE_BYTES = 5 * 1024 * 1024;
const APPLICATION_DOCUMENT_TYPES = new Set<CaptainDocType>([
  CaptainDocType.NATIONAL_ID_FRONT,
  CaptainDocType.NATIONAL_ID_BACK,
  CaptainDocType.PERSONAL_PHOTO,
]);

export function detectCaptainImageMimeType(buffer: Buffer): string | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return 'image/png';
  }
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

function isUniqueConstraintError(error: unknown): boolean {
  return Boolean(
    error &&
    typeof error === 'object' &&
    'code' in error &&
    (error as { code?: string }).code === 'P2002',
  );
}

@Injectable()
export class CaptainApplicationsService {
  constructor(
    private readonly applicationsRepo: CaptainApplicationsRepository,
    @Inject(CAPTAIN_IMAGE_STORAGE) private readonly imageStorage: CaptainImageStorage,
  ) {}

  async submit(
    userId: string,
    dto: { fullName: string; nationalId: string; vehicleType: VehicleType },
  ) {
    const account = await this.applicationsRepo.getPhone(userId);
    if (!account?.phone || !normalizeEgyptianMobilePhone(account.phone)) {
      throw new BadRequestException({
        code: 'CAPTAIN_VERIFIED_PHONE_REQUIRED',
        messageKey: 'common.errorGeneric',
      });
    }
    try {
      const result = await this.applicationsRepo.submit(
        userId,
        dto.fullName.trim(),
        dto.nationalId,
        dto.vehicleType,
      );
      if (result.conflict) {
        throw new ConflictException({
          code: 'CAPTAIN_APPLICATION_ALREADY_APPROVED',
          messageKey: 'common.errorGeneric',
        });
      }
      return this.applicationsRepo.getMine(userId);
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException({
          code: 'NATIONAL_ID_ALREADY_IN_USE',
          messageKey: 'common.errorGeneric',
        });
      }
      throw error;
    }
  }

  getMine(userId: string) {
    return this.applicationsRepo.getMine(userId);
  }

  async getMyContext(userId: string) {
    const [account, application] = await Promise.all([
      this.applicationsRepo.getPhone(userId),
      this.applicationsRepo.getMine(userId),
    ]);
    return {
      phone: account?.phone ? normalizeEgyptianMobilePhone(account.phone) : null,
      application,
    };
  }

  async uploadDocument(
    userId: string,
    docType: CaptainDocType,
    file?: { buffer: Buffer; size: number; mimetype: string },
  ) {
    if (!APPLICATION_DOCUMENT_TYPES.has(docType)) {
      throw new BadRequestException({
        code: 'INVALID_CAPTAIN_APPLICATION_DOCUMENT_TYPE',
        messageKey: 'common.errorGeneric',
      });
    }
    if (!file?.buffer?.length) {
      throw new BadRequestException({
        code: 'DOCUMENT_FILE_REQUIRED',
        messageKey: 'common.errorGeneric',
      });
    }
    if (
      file.buffer.length > MAX_CAPTAIN_APPLICATION_IMAGE_BYTES ||
      file.size !== file.buffer.length
    ) {
      throw new BadRequestException({
        code: 'DOCUMENT_TOO_LARGE',
        messageKey: 'common.errorGeneric',
      });
    }
    const detectedMimeType = detectCaptainImageMimeType(file.buffer);
    if (!detectedMimeType || file.mimetype !== detectedMimeType) {
      throw new BadRequestException({
        code: 'INVALID_IMAGE_FILE',
        messageKey: 'common.errorGeneric',
      });
    }

    const application = await this.applicationsRepo.getMine(userId);
    if (!application) {
      throw new NotFoundException({
        code: 'CAPTAIN_APPLICATION_NOT_FOUND',
        messageKey: 'common.errorGeneric',
      });
    }
    if (application.status !== 'PENDING' && application.status !== 'REJECTED') {
      throw new ConflictException({
        code: 'CAPTAIN_APPLICATION_NOT_EDITABLE',
        messageKey: 'common.errorGeneric',
      });
    }

    const storageKey = await this.imageStorage.save(file.buffer, detectedMimeType);
    try {
      const result = await this.applicationsRepo.upsertDocument(
        userId,
        docType,
        storageKey,
        detectedMimeType,
        file.buffer.length,
      );
      if (result.previousStorageKey && result.previousStorageKey !== storageKey) {
        await this.imageStorage.remove(result.previousStorageKey);
      }
      return {
        docType: result.document.docType,
        mimeType: result.document.mimeType,
        sizeBytes: result.document.sizeBytes,
      };
    } catch (error) {
      await this.imageStorage.remove(storageKey);
      throw error;
    }
  }

  async listForAdmin(query: {
    page: number;
    limit: number;
    status?: CaptainApplicationStatus;
    phone?: string;
  }) {
    let normalizedPhone: string | undefined;
    if (query.phone?.trim()) {
      const normalized = normalizeEgyptianMobilePhone(query.phone);
      const partialDigits = query.phone
        .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x660))
        .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x6f0))
        .replace(/[^\d]/g, '');
      if (
        !normalized &&
        (
          !partialDigits ||
          partialDigits.length > 14
        )
      ) {
        throw new BadRequestException({
          code: 'INVALID_EGYPTIAN_MOBILE_NUMBER',
          messageKey: 'common.errorGeneric',
        });
      }
      normalizedPhone = normalized ?? partialDigits;
    }
    const result = await this.applicationsRepo.list(
      query.page,
      query.limit,
      query.status,
      normalizedPhone,
    );
    return {
      ...result,
      items: result.items.map(({ nationalIdentity, ...application }) => ({
        ...application,
        nationalIdLastFour: nationalIdentity.nationalId.slice(-4),
      })),
    };
  }

  async getForAdmin(applicationId: string) {
    const application = await this.applicationsRepo.findForAdmin(applicationId);
    if (!application) {
      throw new NotFoundException({
        code: 'CAPTAIN_APPLICATION_NOT_FOUND',
        messageKey: 'common.errorGeneric',
      });
    }
    return application;
  }

  async decide(
    applicationId: string,
    reviewerUserId: string,
    status: 'APPROVED' | 'REJECTED',
    rejectionReason?: string,
  ) {
    if (status === 'REJECTED' && !rejectionReason?.trim()) {
      throw new BadRequestException({
        code: 'REJECTION_REASON_REQUIRED',
        messageKey: 'common.errorGeneric',
      });
    }
    try {
      const result = await this.applicationsRepo.decide(
        applicationId,
        reviewerUserId,
        status,
        status === 'REJECTED' ? rejectionReason?.trim() : undefined,
      );
      if (result.result === 'NOT_FOUND') {
        throw new NotFoundException({
          code: 'CAPTAIN_APPLICATION_NOT_FOUND',
          messageKey: 'common.errorGeneric',
        });
      }
      if (result.result === 'DOCUMENTS_REQUIRED') {
        throw new ConflictException({
          code: 'NATIONAL_ID_DOCUMENTS_REQUIRED',
          messageKey: 'common.errorGeneric',
        });
      }
      if (result.result === 'ALREADY_REVIEWED') {
        throw new ConflictException({
          code: 'CAPTAIN_APPLICATION_ALREADY_REVIEWED',
          messageKey: 'common.errorGeneric',
        });
      }
      return result.application;
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException({
          code: 'NATIONAL_ID_ALREADY_IN_USE',
          messageKey: 'common.errorGeneric',
        });
      }
      throw error;
    }
  }

  async getDocumentForAdmin(applicationId: string, docType: CaptainDocType) {
    const document = await this.applicationsRepo.findDocument(applicationId, docType);
    if (!document) {
      throw new NotFoundException({
        code: 'CAPTAIN_APPLICATION_DOCUMENT_NOT_FOUND',
        messageKey: 'common.errorGeneric',
      });
    }
    return { document, stream: this.imageStorage.open(document.storageKey) as ReadStream };
  }
}
