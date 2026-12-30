import { Module } from '@nestjs/common';
import { MapsZonesModule } from '../maps-zones/maps-zones.module';
import { AdminRoutesController, PricingController } from './pricing.controller';
import { PricingRepository } from './pricing.repository';
import { PricingService } from './pricing.service';

@Module({
  imports: [MapsZonesModule],
  controllers: [PricingController, AdminRoutesController],
  providers: [PricingRepository, PricingService],
  exports: [PricingService],
})
export class PricingModule {}
