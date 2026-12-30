import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CaptainApplicationsRepository } from './captain-applications.repository';
import { CaptainApplicationsService } from './captain-applications.service';
import { CaptainsController } from './captains.controller';
import { CaptainsRepository } from './captains.repository';
import { CaptainsService } from './captains.service';
import {
  CAPTAIN_IMAGE_STORAGE,
  createCaptainImageStorage,
} from './providers/captain-image-storage.provider';
import { LocalMockStorageProvider, STORAGE_PROVIDER } from './providers/storage.provider';

@Module({
  controllers: [CaptainsController],
  providers: [
    CaptainsRepository,
    CaptainApplicationsRepository,
    CaptainApplicationsService,
    CaptainsService,
    {
      provide: CAPTAIN_IMAGE_STORAGE,
      inject: [ConfigService],
      useFactory: createCaptainImageStorage,
    },
    {
      provide: STORAGE_PROVIDER,
      useClass: LocalMockStorageProvider,
    },
  ],
  exports: [CaptainsService, CaptainApplicationsService, STORAGE_PROVIDER],
})
export class CaptainsModule {}
