import { Injectable } from '@nestjs/common';
import {
  CaptainApplicationStatus,
  CaptainApprovalStatus,
  CaptainAvailability,
  CaptainDocType,
  UserStatus,
  VehicleType,
} from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class CaptainApplicationsRepository {
  constructor(private readonly prisma: PrismaService) {}

  submit(userId: string, fullName: string, nationalId: string, vehicleType: VehicleType) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.captainApplication.findUnique({ where: { userId } });
      if (
        current &&
        current.status !== CaptainApplicationStatus.PENDING &&
        current.status !== CaptainApplicationStatus.REJECTED
      ) {
        return { conflict: true as const };
      }

      if (current) {
        const claimed = await tx.captainApplication.updateMany({
          where: {
            userId,
            status: { in: [CaptainApplicationStatus.PENDING, CaptainApplicationStatus.REJECTED] },
          },
          data: {
            fullName,
            vehicleType,
            status: CaptainApplicationStatus.PENDING,
            rejectionReason: null,
            reviewedByUserId: null,
            reviewedAt: null,
          },
        });
        if (claimed.count !== 1) return { conflict: true as const };
        await tx.captainNationalIdentity.upsert({
          where: { userId },
          update: { nationalId },
          create: { userId, nationalId },
        });
        const application = await tx.captainApplication.findUniqueOrThrow({ where: { userId } });
        return { conflict: false as const, application };
      }

      await tx.captainNationalIdentity.create({ data: { userId, nationalId } });
      const application = await tx.captainApplication.create({
        data: {
          userId,
          nationalIdentityUserId: userId,
          fullName,
          vehicleType,
        },
      });
      return { conflict: false as const, application };
    });
  }

  getPhone(userId: string) {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: { phone: true },
    });
  }

  getMine(userId: string) {
    return this.prisma.captainApplication.findUnique({
      where: { userId },
      select: {
        userId: true,
        fullName: true,
        vehicleType: true,
        status: true,
        rejectionReason: true,
        createdAt: true,
        updatedAt: true,
        documents: {
          select: { docType: true, mimeType: true, sizeBytes: true, createdAt: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
  }

  async list(page: number, limit: number, status?: CaptainApplicationStatus, phone?: string) {
    const skip = (page - 1) * limit;
    let digits = phone?.replace(/[^\d]/g, '').replace(/^00/, '');
    if (digits?.startsWith('20') && digits.length >= 10) digits = digits.slice(2);
    const local = digits ? (digits.startsWith('0') ? digits : `0${digits}`) : '';
    const international = digits ? `+20${digits.replace(/^0/, '')}` : '';
    const countryDigits = international.slice(1);
    const searchTerms = Array.from(
      new Set([local, international, countryDigits].filter(
        (term): term is string => !!term,
      )),
    );
    const where = {
      ...(status ? { status } : {}),
      ...(phone
        ? {
            user: {
              is: {
                OR: searchTerms.map((term) => ({ phone: { startsWith: term } })),
              },
            },
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.captainApplication.findMany({
        where,
        select: {
          userId: true,
          fullName: true,
          vehicleType: true,
          status: true,
          rejectionReason: true,
          reviewedByUserId: true,
          reviewedAt: true,
          reviewedByUser: { select: { email: true } },
          createdAt: true,
          updatedAt: true,
          nationalIdentity: { select: { nationalId: true } },
          user: { select: { phone: true } },
          documents: {
            select: { docType: true, mimeType: true, sizeBytes: true, createdAt: true },
            orderBy: { createdAt: 'asc' },
          },
        },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
      this.prisma.captainApplication.count({ where }),
    ]);
    return { items, total, page, limit };
  }

  findForAdmin(userId: string) {
    return this.prisma.captainApplication.findUnique({
      where: { userId },
      select: {
        userId: true,
        fullName: true,
        vehicleType: true,
        status: true,
        rejectionReason: true,
        reviewedByUserId: true,
        reviewedAt: true,
        reviewedByUser: { select: { email: true } },
        createdAt: true,
        updatedAt: true,
        nationalIdentity: { select: { nationalId: true } },
        user: { select: { phone: true } },
        documents: {
          select: { docType: true, mimeType: true, sizeBytes: true, createdAt: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
  }

  async findDocument(applicationId: string, docType: CaptainDocType) {
    return this.prisma.captainApplicationDocument.findUnique({
      where: { applicationId_docType: { applicationId, docType } },
    });
  }

  async upsertDocument(
    applicationId: string,
    docType: CaptainDocType,
    storageKey: string,
    mimeType: string,
    sizeBytes: number,
  ) {
    const where = { applicationId_docType: { applicationId, docType } };
    const previous = await this.prisma.captainApplicationDocument.findUnique({
      where,
      select: { storageKey: true },
    });
    const document = await this.prisma.captainApplicationDocument.upsert({
      where,
      update: { storageKey, mimeType, sizeBytes },
      create: { applicationId, docType, storageKey, mimeType, sizeBytes },
    });
    return { document, previousStorageKey: previous?.storageKey ?? null };
  }

  async decide(
    userId: string,
    reviewerUserId: string,
    status: 'APPROVED' | 'REJECTED',
    rejectionReason?: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const application = await tx.captainApplication.findUnique({
        where: { userId },
        include: { documents: { select: { docType: true } } },
      });
      if (!application) return { result: 'NOT_FOUND' as const };

      if (status === 'APPROVED') {
        const docTypes = new Set(application.documents.map((document) => document.docType));
        if (
          !docTypes.has(CaptainDocType.NATIONAL_ID_FRONT) ||
          !docTypes.has(CaptainDocType.NATIONAL_ID_BACK) ||
          !docTypes.has(CaptainDocType.PERSONAL_PHOTO)
        ) {
          return { result: 'DOCUMENTS_REQUIRED' as const };
        }
      }

      const claimed = await tx.captainApplication.updateMany({
        where: {
          userId,
          status: { in: [CaptainApplicationStatus.PENDING, CaptainApplicationStatus.UNDER_REVIEW] },
        },
        data: {
          status,
          rejectionReason: status === 'REJECTED' ? (rejectionReason ?? null) : null,
          reviewedByUserId: reviewerUserId,
          reviewedAt: new Date(),
        },
      });
      if (claimed.count !== 1) return { result: 'ALREADY_REVIEWED' as const };

      if (status === 'APPROVED') {
        const claimedApplication = await tx.captainApplication.findUniqueOrThrow({
          where: { userId },
        });
        await tx.captainProfile.upsert({
          where: { userId },
          update: {
            fullName: claimedApplication.fullName,
            vehicleType: claimedApplication.vehicleType,
            approvalStatus: CaptainApprovalStatus.APPROVED,
            rejectionReason: null,
            nationalIdentityUserId: userId,
          },
          create: {
            userId,
            fullName: claimedApplication.fullName,
            vehicleType: claimedApplication.vehicleType,
            approvalStatus: CaptainApprovalStatus.APPROVED,
            availability: CaptainAvailability.UNAVAILABLE,
            nationalIdentityUserId: userId,
          },
        });
      }

      const updated = await tx.captainApplication.findUniqueOrThrow({
        where: { userId },
        select: {
          userId: true,
          fullName: true,
          vehicleType: true,
          status: true,
          rejectionReason: true,
          reviewedByUserId: true,
          reviewedAt: true,
          updatedAt: true,
        },
      });
      if (status === 'APPROVED') {
        await tx.user.update({ where: { id: userId }, data: { status: UserStatus.ACTIVE } });
      }
      return { result: 'OK' as const, application: updated };
    });
  }
}
