import { Module } from '@nestjs/common';
import { AdminGeographyController, MapsZonesController } from './maps-zones.controller';
import { MapsZonesRepository } from './maps-zones.repository';
import { MapsZonesService } from './maps-zones.service';
import { DefaultMapProvider, MAP_PROVIDER } from './providers/map.provider';

@Module({
  controllers: [MapsZonesController, AdminGeographyController],
  providers: [
    MapsZonesRepository,
    MapsZonesService,
    {
      provide: MAP_PROVIDER,
      useClass: DefaultMapProvider,
    },
  ],
  exports: [MapsZonesService, MapsZonesRepository],
})
export class MapsZonesModule {}
