import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { CaptainsModule } from './captains.module';
import { CaptainApplicationsAdminController } from './captain-applications-admin.controller';

@Module({
  imports: [CaptainsModule, AuditModule],
  controllers: [CaptainApplicationsAdminController],
})
export class CaptainApplicationsAdminModule {}
