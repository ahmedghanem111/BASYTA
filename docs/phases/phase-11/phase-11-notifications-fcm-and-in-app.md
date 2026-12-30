# Phase 11 — Notifications Architecture (FCM Push & In-App Notifications)

**قرارات نهائية معتمدة:**
- مزود الإشعارات الفورية لـ Android: **Firebase Cloud Messaging (FCM)** عبر التجريد `PushProviderInterface` و`FirebaseCloudMessagingProvider` (مع الإبقاء على `MockPushProvider` للاختبارات المحلية).
- **إشعارات SMS مؤجلة (OUT OF SCOPE)** في Phase 11 (يُستخدم Push + In-App فقط؛ مزود `SMS_PROVIDER` يظل مقتصرًا على Auth OTP).

---

## 1. تكامل FCM الآمن (Task G)

- **بيانات الاعتماد**: تُحفظ بيانات حساب خدمة Firebase (`FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL`, `FCM_PRIVATE_KEY` أو مسار ملف سري في الخادم) في متغيرات بيئة الخادم فقط. **ممنوع تمامًا** وضعها في تطبيقات الموبايل أو المستودع أو المتغيرات العامة.
- **التحقق في `apiEnvSchema`**: في `production` عند `PUSH_PROVIDER === 'fcm'` يجب اشتراط وجود `FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL`, و`FCM_PRIVATE_KEY`.
- **دورة حياة Device Token**:
  - `POST /api/v1/notifications/device-tokens`: تسجيل أو تحديث رمز FCM للجهاز (`platform: 'ANDROID'`, `deviceId`, `token`) مربوطًا بـ `principal.userId` فقط (يدعم تعدد الأجهزة).
  - `DELETE /api/v1/notifications/device-tokens`: إبطال رمز الجهاز عند `logout` لمنع وصول إشعارات المستخدم السابق على جهاز مشترك.
  - عند إرجاع FCM خطأ `messaging/registration-token-not-registered` أو `invalid-argument`: تعليم التوكن `isActive = false` فورًا وإيقاف إعادة المحاولة.
- **تصنيف أخطاء FCM وإعادة المحاولة**:
  - أخطاء مؤقتة (`unavailable`, `internal-error`, `quota-exceeded`): حالة `RETRYING` مع Exponential Backoff (`5` محاولات بحد أقصى).
  - أخطاء دائمة (`unregistered`, `invalid-argument`, `sender-id-mismatch`): حالة `TOKEN_INVALID` / `FAILED` دون إعادة محاولة.
- **البيانات المرسلة (`Data + Notification Payload`)**:
  - تتضمن `eventId`, `notificationId`, `orderType`, `orderId`, `deepLink` (`basyta://orders/:type/:id`)، دون أي بيانات مالية خاصة أو OTP.
  - في وضع `Foreground`: يعرض التطبيق إشعارًا داخليًا ويحدّث العداد لحظيًا؛ وفي `Background`: يعرض النظام الإشعار ويفتح الشاشة المستهدفة عند النقر (`Deep Linking`).

---

## 2. الإشعارات داخل التطبيق (In-App Notifications)

- **نقاط النهاية (`/api/v1/notifications`)** المحمية بـ `JwtAuthGuard` (عزل صارم بـ `principal.userId`):
  - `GET /api/v1/notifications?page=1&limit=20`: قائمة الإشعارات مع حالة القراءة (`isRead`), العنوان والوصف باللغتين (`ar`/`en`)، وبيانات التوجيه للطلب المرتبط.
  - `GET /api/v1/notifications/unread-count`: عدد الإشعارات غير المقروءة.
  - `PATCH /api/v1/notifications/:id/read`: تعليم إشعار واحد كمقروء (يتحقق من ملكية `notification.userId === principal.userId`).
  - `POST /api/v1/notifications/read-all`: تعليم جميع إشعارات المستخدم كمقروءة، وبث تحديث `unreadCount: 0` عبر غرفة `user:${userId}`.
