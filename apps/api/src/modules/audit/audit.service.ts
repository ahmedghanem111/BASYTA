import { Injectable } from '@nestjs/common';
import { AuditRepository, CreateAuditLogInput } from './audit.repository';

@Injectable()
export class AuditService {
  constructor(private readonly auditRepo: AuditRepository) {}

  async log(input: CreateAuditLogInput): Promise<void> {
    await this.auditRepo.create(input);
  }

  async listLogs(page = 1, limit = 20, action?: string) {
    return this.auditRepo.findMany({ page, limit, action });
  }
}
