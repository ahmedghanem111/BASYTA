import { validateApiEnv } from '@basyta/config';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { CorrelationIdMiddleware } from './common/middleware/correlation-id.middleware';
import { HealthModule } from './health/health.module';
import { AdminModule } from './modules/admin/admin.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { CaptainsModule } from './modules/captains/captains.module';
import { CaptainApplicationsAdminModule } from './modules/captains/captain-applications-admin.module';
import { FinancialModule } from './modules/financial/financial.module';
import { MapsZonesModule } from './modules/maps-zones/maps-zones.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { OrdersModule } from './modules/orders/orders.module';
import { PricingModule } from './modules/pricing/pricing.module';
import { RealtimeModule } from './modules/realtime/realtime.module';
import { SettlementsModule } from './modules/settlements/settlements.module';
import { TrackingModule } from './modules/tracking/tracking.module';
import { UsersModule } from './modules/users/users.module';
import { PrismaModule } from './prisma/prisma.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateApiEnv,
    }),
    PrismaModule,
    HealthModule,
    AuthModule,
    UsersModule,
    CaptainsModule,
    CaptainApplicationsAdminModule,
    MapsZonesModule,
    PricingModule,
    OrdersModule,
    RealtimeModule,
    TrackingModule,
    FinancialModule,
    SettlementsModule,
    NotificationsModule,
    AdminModule,
    AuditModule,
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CorrelationIdMiddleware).forRoutes('*');
  }
}
