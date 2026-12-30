import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

export interface CreateAuditLogInput {
  actorUserId?: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId?: string;
  beforeJson?: Prisma.InputJsonValue;
  afterJson?: Prisma.InputJsonValue;
  ipAddress?: string;
  requestId?: string;
}

@Injectable()
export class AuditRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(input: CreateAuditLogInput) {
    return this.prisma.auditLog.create({
      data: {
        actorUserId: input.actorUserId ?? null,
        actorRole: input.actorRole,
        action: input.action,
        targetType: input.targetType,
        targetId: input.targetId ?? null,
        beforeJson: input.beforeJson,
        afterJson: input.afterJson,
        ipAddress: input.ipAddress ?? null,
        requestId: input.requestId ?? null,
      },
    });
  }

  async findMany(params: { page: number; limit: number; action?: string }) {
    const skip = (params.page - 1) * params.limit;
    const where: Prisma.AuditLogWhereInput = params.action ? { action: params.action } : {};
    const [items, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: params.limit,
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    return { items, total, page: params.page, limit: params.limit };
  }
}
