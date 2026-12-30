import { Module } from '@nestjs/common';
import { RateLimitGuard } from '../../common/guards/rate-limit.guard';
import { RealtimeModule } from '../realtime/realtime.module';
import { AuthController } from './auth.controller';
import { AuthRepository } from './auth.repository';
import { AuthService } from './auth.service';
import { MockSmsProvider, SMS_PROVIDER } from './providers/sms.provider';

@Module({
  imports: [RealtimeModule],
  controllers: [AuthController],
  providers: [
    AuthRepository,
    AuthService,
    RateLimitGuard,
    {
      provide: SMS_PROVIDER,
      useClass: MockSmsProvider,
    },
  ],
  exports: [AuthService, SMS_PROVIDER, RateLimitGuard],
})
export class AuthModule {}
