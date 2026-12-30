import { Injectable } from '@nestjs/common';
import { CaptainAvailability, CaptainDocType, DocVerificationStatus, VehicleType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class CaptainsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findCaptainProfile(userId: string) {
    return this.prisma.captainProfile.findUnique({
      where: { userId },
      include: {
        user: { select: { id: true, phone: true, status: true, preferredLang: true } },
        documents: true,
        activeAssignment: true,
      },
    });
  }

  async upsertCaptainApplication(userId: string, fullName: string, vehicleType: VehicleType) {
    return this.prisma.captainProfile.upsert({
      where: { userId },
      update: { fullName, vehicleType },
      create: { userId, fullName, vehicleType },
    });
  }

  async updateAvailability(userId: string, availability: CaptainAvailability) {
    return this.prisma.captainProfile.update({
      where: { userId },
      data: { availability },
    });
  }

  async upsertDocument(captainId: string, docType: CaptainDocType, storageKey: string) {
    return this.prisma.captainDocument.upsert({
      where: {
        captainId_docType: { captainId, docType },
      },
      update: {
        storageKey,
        verificationStatus: DocVerificationStatus.PENDING,
      },
      create: {
        captainId,
        docType,
        storageKey,
      },
    });
  }

  async listDocuments(captainId: string) {
    return this.prisma.captainDocument.findMany({
      where: { captainId },
      orderBy: { createdAt: 'asc' },
    });
  }
}
