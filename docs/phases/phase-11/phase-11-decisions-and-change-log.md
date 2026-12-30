# Phase 11 — Decisions & Change Log

## القرارات النهائية المعتمدة (غير قابلة لإعادة الفتح)
1. **Push Notifications**: اعتماد **Firebase Cloud Messaging (FCM)** لنظام Android.
2. **Admin Live Monitoring**: مراقبة جميع الطلبات النشطة خاضعة لـ **RBAC** وصلاحيات صريحة منفصلة (`monitoring:orders:read`, `monitoring:locations:read`).
3. **SMS Notifications**: **مؤجلة (Deferred / Out of Scope)** — الاعتماد على Push + In-App فقط (مزود SMS يظل لـ Auth OTP فقط).
4. **GPS Retention**: **90 يومًا** (`gps_retention_days = 90`).
5. **GPS Sampling & Accuracy (`OD-022`)**: `10s` متحرك، `30s` متوقف، حد دقة `75m`.
6. **`LOCATION_STALE` (`Approved Amendment`)**: عتبة **`45` ثانية** قابلة للتهيئة عبر `platform_settings`؛ وهي **مؤشر حداثة للموقع فقط وليست دليلًا على أن الكابتن غير متصل**.
7. **Captain GPS Local Buffer (`Approved Amendment`)**: السعة القصوى المعتمدة **`500` نقطة موقع**، مع **سياسة حد أقصى لعمر البيانات قابلة للتهيئة** (السعة `500` معتمدة، بينما أي قيمة عمر افتراضية مثل `24 ساعة` مقترحة وقابلة للتهيئة)، وإعادة الإرسال الدفعي والتحقق من `sequence` والطوابع الزمنية دون بث النقاط القديمة كحيّة أو استبدال موقع أحدث.
8. **Socket.IO Connections (`Approved Amendment`)**: حد أقصى **`5` اتصالات متزامنة لكل مستخدم** مع إدارة دورة حياة الجلسة (تسجيل الخروج، انتهاء JWT، إبطال الجلسة، وتنظيف الاتصالات الخاملة) لدعم تعدد الأجهزة المشروعة بأمان.
9. **Phase 11.2 Event Envelope, Ordering & Sequence (`Proposed Design`)**:
   - اعتماد الغلاف الموحد (`eventId`, `eventName`, `version`, `occurredAt`, `sequence?`, `payload`) بدلالة `At-least-once` فوق `OutboxEvent` الحالي.
   - اعتماد **Strict Per-Order Ordering (`Head-of-Line Blocking`)** في `OutboxWorkerService` لمنع تجاوز الأحداث لنفس `(aggregate_type, aggregate_id)` مع السماح بالتوازي بين الطلبات المختلفة.
   - اعتماد **`sequence` إلزامي لكل طلب** عبر عداد `event_seq` على `ride_orders` و`delivery_orders` + عمود `sequence` على `outbox_events` (`PROPOSED ONLY` — غير موجود في `schema.prisma` الحالي).
   - اقتراح جدول `outbox_consumer_processing(event_id, consumer_name)` (`PROPOSED ONLY`) وفصل غرفة `admin:monitoring:locations` بـ `monitoring:locations:read` لـ Phase 11.3 (`WARNING C`).
   - قصر `captain.location_updated` وتسلسله على **Phase 11.3** فقط.

## دين تقني مسجل خارج نطاق Phase 11 (`Technical Debt`)
- **`SettlementStatus` Mismatch**: اختلاف قيم `SettlementStatus` في `packages/shared-types/src/index.ts` (`DRAFT`, `CALCULATED`, ...) عن `schema.prisma` (`GENERATED`, `UNDER_REVIEW`, `APPROVED`, `CLOSED`). **مُستبعد صراحةً من نطاق Phase 11** ويُعالج في مهمة صيانة مستقلة دون المساس بأي كود مالي أو مخطط في Phase 11.

## متطلبات التنفيذ المسبقة (لا تعيق اعتماد التخطيط)
1. **حساب Firebase**: تجهيز مشروع Firebase وملف `google-services.json` لتطبيقات Android وبيانات حساب الخدمة (`FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL`, `FCM_PRIVATE_KEY`) للخادم قبل اختبارات الإرسال الفعلي.
2. **مكتبة الخلفية لـ React Native Android**: الاختيار التنفيذي بين Native Kotlin ForegroundService Module مخصص داخل `apps/captain-mobile/android` أو مكتبة موثوقة تدعم Android 14 `foregroundServiceType="location"`.
