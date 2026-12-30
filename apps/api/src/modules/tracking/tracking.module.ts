import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { LocationRetentionService } from './location-retention.service';
import { TrackingConfigService } from './tracking-config.service';
import { TrackingStalenessService } from './tracking-staleness.service';
import { AdminTrackingController, LocationPayloadLimitGuard, TrackingController } from './tracking.controller';
import { TrackingIngestionService } from './tracking.service';

@Module({
  imports: [PrismaModule, RealtimeModule],
  controllers: [TrackingController, AdminTrackingController],
  providers: [
    LocationRetentionService,
    TrackingConfigService,
    TrackingStalenessService,
    TrackingIngestionService,
    LocationPayloadLimitGuard,
  ],
  exports: [LocationRetentionService, TrackingConfigService, TrackingStalenessService, TrackingIngestionService],
})
export class TrackingModule {}
