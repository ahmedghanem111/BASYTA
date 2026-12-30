# تأسيس الـ Backend (Backend Foundation)

تم إعداد `apps/api` باستخدام **NestJS + TypeScript**:
- **Bootstrap:** `src/main.ts` مع `helmet`، و`CORS` من `CORS_ORIGINS`، وAPI Versioning (`/api/v1`)، وSwagger (`/api/docs`)، و`enableShutdownHooks()`.
- **التحقق والأخطاء:** `ValidationPipe` (`whitelist`, `forbidNonWhitelisted`, `transform`) و`AllExceptionsFilter` الموحد مع `requestId`.
- **التتبع والسجلات:** `CorrelationIdMiddleware` (`x-correlation-id`) و`LoggingInterceptor` بصيغة JSON دون تسجيل أي أسرار أو OTPs.
- **فحص الصحة:** `HealthController` (`/api/v1/health/live`, `/api/v1/health/ready`).
- **الوحدات الهيكلية الـ 12 الفارغة:** `AuthModule`, `UsersModule`, `CaptainsModule`, `MapsZonesModule`, `PricingModule`, `OrdersModule`, `TrackingModule`, `FinancialModule`, `SettlementsModule`, `NotificationsModule`, `AdminModule`, `AuditModule`.
