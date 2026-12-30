import { Module } from '@nestjs/common';
import { FinancialModule } from '../financial/financial.module';
import { AdminSettlementsController, CaptainSettlementsController } from './settlements.controller';
import { SettlementsService } from './settlements.service';

@Module({
  imports: [FinancialModule],
  controllers: [CaptainSettlementsController, AdminSettlementsController],
  providers: [SettlementsService],
  exports: [SettlementsService],
})
export class SettlementsModule {}
