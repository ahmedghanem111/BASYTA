# Phase 11 — Detailed Implementation Plan (11.0 – 11.9)

| المرحلة الفرعية | الهدف | الاعتمادية | الملفات/الوحدات المتأثرة | المعايير الرئيسية للقبول | التعقيد |
|---|---|---|---|---|---|
| **11.0 Discovery & Technical Design** | اعتماد المخطط النهائي والـ Migrations والـ Shared Types | Phase 10.9 | `docs/phases/phase-11/*` | اعتماد الوثائق الـ 9 | منخفض |
| **11.1 Realtime Gateway & Auth** | بوابة Socket.IO `/realtime` ومصادقة JWT وتفويض الغرف | 11.0 | `apps/api/src/modules/realtime/*`, `auth` | رفض غير المصرح، عزل الغرف، فحص `exp` | متوسط |
| **11.2 Event Contracts & Reliable Delivery** | عقود الأحداث الـ 7 وتعميم Outbox متعدد المستهلكين | 11.1 | `packages/shared-types`, `outbox-worker.service.ts` | عدم تكرار الاستهلاك، عزل أخطاء Socket/FCM | متوسط |
| **11.3 Live GPS Tracking Backend** | جدول `location_updates` + PostGIS + REST/Socket Ingestion + وظيفة الـ 90 يومًا | 11.0, 11.1 | `apps/api/src/modules/tracking/*`, `schema.prisma` | `<= 75m`, `LOCATION_STALE`, منع التعديل بعد النهائي | عالٍ |
| **11.4 Captain Background Location** | Foreground Service (`location`) + Buffer محلي + Batch Sync | 11.3 | `apps/captain-mobile/*`, AndroidManifest | استمرار التتبع بالخلفية وإيقافه عند النهاية | عالٍ |
| **11.5 Customer Live Tracking** | شاشة التتبع الحي + `LOCATION_STALE` + REST Snapshot | 11.1, 11.3 | `apps/customer-mobile/*`, `@basyta/localization` | عدم إظهار الموقع القديم كحيّ، RTL/LTR | متوسط |
| **11.6 Push & In-App Notifications** | `PushProviderInterface`, `FirebaseCloudMessagingProvider`, `DeviceToken`, `Notification` | 11.2 | `apps/api/src/modules/notifications/*`, `packages/config` | إرسال FCM آمن، عزل الإشعارات، إبطال التوكن | عالٍ |
| **11.7 Admin Live Monitoring** | شاشة `/trips` الحية + فلاتر + صلاحيات `monitoring:*` | 11.1, 11.3 | `apps/admin-web/src/pages/*`, `seed.ts` | RBAC صارم، خريطة حية + `LOCATION_STALE` | متوسط |
| **11.8 Security, Recovery & Load Testing** | اختبارات التهديدات الـ 15 واختبارات الحمل وإعادة الاتصال | 11.1–11.7 | `apps/api/test/*` | نجاح كل اختبارات الأمان والاستعادة | متوسط |
| **11.9 Final Acceptance & Hardening** | الانحدار الشامل `06–11` وتقرير القبول النهائي | 11.8 | `docs/phases/phase-11/*` | نجاح `typecheck`, `lint`, `build`, `test`, `test:e2e` | منخفض |

> **التنفيذ المتوازي الآمن**: بعد إتمام `11.1` و`11.3`، يمكن تنفيذ `11.4` (Captain Android) و`11.5` (Customer App) و`11.7` (Admin Web) بالتوازي دون تعارض.
