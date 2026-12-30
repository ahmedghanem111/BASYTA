# Phase 11 — Real-time System Specification (Discovery, Socket.IO, Admin Monitoring & Performance)

**المشروع:** بسيطة / BASYTA  
**الوضع:** التخطيط والتصميم فقط — **ممنوع كتابة كود أو تعديل قاعدة البيانات في هذه المرحلة**

---

## 1. ملخص استكشاف المستودع (Task A — Repository Discovery)

### أ. ما هو منفذ بالفعل في المستودع (`Already Implemented`)
- **NestJS Modular Monolith** (`apps/api/src/app.module.ts`): يضم وحدات `AuthModule`, `UsersModule`, `CaptainsModule`, `MapsZonesModule`, `PricingModule`, `OrdersModule`, `FinancialModule`, `SettlementsModule`, `AuditModule`, `HealthModule`.
- **وحدات فارغة جاهزة** (`apps/api/src/modules/tracking/tracking.module.ts` و`notifications/notifications.module.ts`): مسجلة مسبقًا في `AppModule`.
- **Transactional Outbox** (`apps/api/src/modules/orders/events/outbox-worker.service.ts` و`order-events.publisher.ts` و`schema.prisma` نموذج `OutboxEvent`): يسحب الأحداث عبر `FOR UPDATE SKIP LOCKED` مع `Exponential Backoff` واستعادة Lease، ودلالة **At-least-once**.
- **الربط النشط للكابتن**: `CaptainActiveAssignment` (`UNIQUE(captain_id)` و`UNIQUE(order_type, order_id)`).
- **إعدادات GPS المعتمدة في `seed.ts`**: `gps_retention_days = { days: 90 }` (`OD-013`)، و`gps_sampling_config = { movingSeconds: 10, stationarySeconds: 30, maxAccuracyMeters: 75 }` (`OD-022`).
- **الأمان والحدود**: `JwtAuthGuard` (`apps/api/src/common/guards/auth.guards.ts`)، و`RateLimitGuard` (`apps/api/src/common/guards/rate-limit.guard.ts` بمخزن ذاكري أحادي العملية `RateLimitGuard.buckets`).
- **البيئة**: `PUSH_PROVIDER` و`FCM_PROJECT_ID` موجودان في `packages/config/src/index.ts` و`.env.example`.

### ب. ما هو منفذ جزئيًا (`Partially Implemented`)
- **`InMemoryOrderEventsPublisher`**: يمرر الحدث حاليًا إلى `FinancialOutboxConsumer` فقط؛ يحتاج إلى توجيه متعدد المستهلكين (`Multi-consumer Fan-out`) مع عزل أخطاء الإشعارات/Socket عن المستهلك المالي.
- **`apiEnvSchema`** (`packages/config/src/index.ts`): يحتوي على `PUSH_PROVIDER` و`FCM_PROJECT_ID` لكنه لا يتحقق بعد من بيانات اعتماد حساب خدمة Firebase (`FCM_CLIENT_EMAIL`, `FCM_PRIVATE_KEY`) ولا يمنع `PUSH_PROVIDER=mock` في `production`.

### ج. ما هو مفقود (`Missing`)
- حزم `socket.io`, `@nestjs/websockets`, `@nestjs/platform-socket.io`, `socket.io-client`, `firebase-admin`, `@react-native-firebase/messaging`.
- نماذج Prisma: `DeviceToken`, `Notification`, `NotificationDelivery`, `LocationUpdate`, `OutboxConsumerProcessing`.
- عقود أحداث Phase 11 في `packages/shared-types/src/index.ts`.
- بوابة Socket.IO، مسارات GPS، خدمة Android Foreground Location، شاشة التتبع الحي للعميل، وشاشة المراقبة الحية في `apps/admin-web` (`/trips`).
- صلاحيات RBAC للمراقبة الحية (`monitoring:orders:read`, `monitoring:locations:read`).

### د. دين تقني مسجل خارج نطاق Phase 11 (`Technical Debt`)
- **`SettlementStatus` Mismatch**: يوجد اختلاف بين `SettlementStatus` في `packages/shared-types/src/index.ts` (`DRAFT`, `CALCULATED`, ...) و`schema.prisma` (`GENERATED`, `UNDER_REVIEW`, `APPROVED`, `CLOSED`). **مُستبعد صراحةً من نطاق Phase 11** ومسجل كدين تقني مستقل في `phase-11-decisions-and-change-log.md` دون أي تعديل على الكود المالي أو الأنواع أو المخطط.
- `RateLimitGuard` يعتمد على الذاكرة المحلية للعملية الواحدة؛ لا يصلح للتوسع الأفقي دون مخزن مشترك (Redis).

---

## 2. معمارية الزمن الحقيقي — Socket.IO (Task B)

```mermaid
flowchart LR
  C["Customer / Captain / Admin Client"] -->|"Handshake + JWT Bearer"| GW["NestJS RealtimeGateway (/realtime)"]
  GW -->|"verifyJwtHs256 + UserStatus check"| AUTH["WsJwtAuthService"]
  AUTH -->|"Join personal user:<id> room"| ROOMS["Authorized Rooms"]
  C -->|"join_order / leave_order"| AUTHZ["Order & RBAC Room Authorizer"]
  AUTHZ -->|"DB check: customerId / captainId / monitoring:orders:read"| ROOMS
  OB["OutboxWorkerService"] -->|"RealtimeOutboxConsumer"| GW
```

### مواصفات البوابة والمصادقة
- **Namespace**: `/realtime` (داخل `apps/api` كجزء من Modular Monolith).
- **Handshake Auth**: يقرأ التوكن من `socket.handshake.auth.token` (أو ترويسة `Authorization: Bearer ...`). يُرفض الاتصال فورًا (`connect_error: UNAUTHORIZED`) إذا غاب التوكن أو فشل `verifyJwtHs256` أو كان `user.status === 'SUSPENDED'`.
- **تسمية الغرف (`Room Naming`)**:
  - `user:${userId}`: غرفة شخصية ينضم إليها المستخدم تلقائيًا بعد التحقق في `handleConnection` فقط (ممنوع الانضمام لـ `user:*` من العميل).
  - `order:${orderType}:${orderId}`: غرفة تتبع الطلب.
  - `admin:monitoring`: غرفة مراقبة الإدارة لجميع الطلبات النشطة.
- **تفويض الغرف (`Room Authorization` — الخادم هو المرجع الوحيد)**:
  - **Customer**: يُسمح له بالانضمام إلى `order:${type}:${id}` فقط إذا كان `order.customerId === principal.userId` ولم يكن الطلب قديمًا خارج صلاحيته.
  - **Captain**: يُسمح له بالانضمام فقط إذا كان `order.captainId === principal.userId` ويمتلك `CaptainActiveAssignment` مطابقًا أو كان معروضًا عليه.
  - **Admin**: يُسمح له بالانضمام إلى `admin:monitoring` أو `order:*` فقط إذا كان يمتلك صلاحية `monitoring:orders:read` (منفصلة تمامًا عن `orders:manage`).
- **انتهاء الصلاحية وإبطال الجلسات وإدارة دورة الحياة**:
  - فحص `exp` الخاص بـ JWT عند كل حدث وارد من العميل؛ عند الانتهاء يُرسل الخادم `auth:token_expired` ويقطع الاتصال.
  - عند تسجيل الخروج (`POST /auth/logout`) أو إبطال الجلسة (`RefreshSession.revokedAt`) أو تعليق الحساب (`SUSPENDED`): تُغلق الاتصالات المرتبطة بتلك الجلسة/المستخدم فورًا، ويُطرد من غرف الطلبات.
  - عند إكمال/إلغاء الطلب أو سحب تعيين الكابتن: يُطرد المستخدم/الكابتن من غرفة الطلب (`socket.leave(...)`).
- **حدود الاتصال وتعدد الأجهزة (`Max 5 Concurrent Connections`)**:
  - **الحد المعتمد**: بحد أقصى **`5` اتصالات متزامنة لكل `userId`** لدعم تعدد الأجهزة المشروعة (مثل استخدام العميل لأكثر من جهاز أو إعادة اتصال سريع) بأمان.
  - **تنظيف الاتصالات الخاملة (`Stale Connection Cleanup`)**: فحص دوري (`pingTimeout` / `heartbeat`) لإغلاق الاتصالات الميتة قبل استهلاك حصة الـ 5 اتصالات؛ وعند تجاوز الحد مع وجود اتصالات نشطة فعلًا، يُرفض الاتصال الجديد (`CONNECTION_LIMIT_EXCEEDED`) أو يُغلق أقدم اتصال خامل وفق سياسة إدارة الجلسات الموثقة، مع تسجيل الحدث دون أسرار.
- **إعادة الاتصال والاستعادة (`Reconnection & Snapshot Recovery`)**:
  - Socket.IO **لا يضمن** تسليم الأحداث أثناء انقطاع الشبكة؛ لذلك عند `reconnect` يستدعي العميل REST Snapshot (`GET /orders/:type/:id` + `GET /tracking/orders/:type/:id/latest` + `GET /notifications/unread-count`).
- **تحديد معدل الأحداث**: `join_order` (`10/min`) و`captain:location_update` (`12/min`).

---

## 3. مراقبة الإدارة الحية (Task H — Admin Live Monitoring)

- **الموقع في Admin Web**: تفعيل مسار `/trips` في `apps/admin-web/src/App.tsx`.
- **صلاحيات RBAC المقترحة** (متسقة مع `resource:action` في `seed.ts`):
  - `monitoring:orders:read`: عرض الطلبات النشطة وحالاتها.
  - `monitoring:locations:read`: عرض موقع الكابتن الحي على الخريطة وآخر وقت تحديث GPS.
  - منفصلة تمامًا عن `orders:manage` (الإلغاء الإداري)؛ لا يُمنح `SUPPORT_AGENT` صلاحية المراقبة أو التعديل تلقائيًا دون اعتماد.
- **قدرات الشاشة**:
  - خريطة حية + جدول متزامن يميز بين `RIDE` (Turquoise `#08B9B5`) و`DELIVERY` (Orange `#FFA91F`).
  - فلاتر: نوع الخدمة، الحالة، منطقة الخدمة (`ServiceZone`)، البحث برقم الطلب، والـ Pagination (`limit <= 50`).
  - مؤشرات الحالة الواضحة بالنص والأيقونة: `LIVE`, `LOCATION_STALE` (تجاوز عتبة الحداثة المعتمدة `45` ثانية القابلة للتهيئة عبر `platform_settings` — **وهي مؤشر حداثة بيانات الموقع فقط وليست دليلًا على أن الكابتن غير متصل**), `NO_GPS_YET` (لا توجد إحداثيات بعد).
  - تقليل البيانات الشخصية (`Data Minimization`): لا تظهر أرقام الهواتف الكاملة أو أي تفاصيل مالية في شاشة المراقبة الحية، ويُسجل فتح شاشة المراقبة في `AuditLog` عند الحاجة.

---

## 4. الأداء وقابلية التوسع (Task L — Performance & Scalability)

| المؤشر | الهدف المبدئي | آلية التحقيق |
|---|---|---|
| اتصالات Socket المتزامنة | `1,000+` اتصال متزامن لكل عقدة | فصل غرف `order:*` وعدم البث العام |
| معدل إدخال GPS | حتى `200` تحديث/ثانية | فحص صلاحية سريع + فهرس `(order_type, order_id, recorded_at DESC)` |
| تأخير Outbox | `< 1s` في الوضع الطبيعي | سحب دفعات `50` حدثًا كل `1s` عبر `SKIP LOCKED` |
| استعلام أحدث موقع | `< 15ms` | جدول/عرض أو استعلام `ORDER BY recorded_at DESC LIMIT 1` مفهرس |
| عواصف إعادة الاتصال | Jitter في العميل (`1s–10s`) | تجنب إعادة الاتصال المتزامن + Snapshot REST خفيف |

- **تقييم Redis**:
  - في التشغيل المحلي والتجريبي بعملية API واحدة (`Single-instance Modular Monolith`)، **لا حاجة لـ Redis** حاليًا.
  - عند التوسع الأفقي لأكثر من نسخة API في الإنتاج، يصبح **Redis** مطلوبًا لسببين: (1) `@socket.io/redis-adapter` لمزامنة الغرف بين النسخ، و(2) مخزن مشترك لـ `RateLimitGuard` بدل `Map` الذاكرية الحالية.
