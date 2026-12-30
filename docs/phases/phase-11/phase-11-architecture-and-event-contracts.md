# Phase 11 — Architecture, Event Contracts, Outbox & Database Proposal

## 1. الغلاف الموحد للأحداث (Task C — Common Event Envelope)

يُعرّف في `packages/shared-types/src/realtime-events.ts`:

```ts
export interface RealtimeEventEnvelope<TPayload> {
  eventId: string;       // UUID من outbox_events أو المعرف الفريد
  eventName: string;     // مثل 'order.status_changed'
  version: '1.0';
  occurredAt: string;    // ISO-8601 UTC
  sequence?: number;     // رقم تسلسلي تصاعدي لترتيب GPS أو الحالة
  payload: TPayload;
}
```

### مصفوفة عقود الأحداث السبعة

| الحدث | المنتج (`Producer`) | المستهلكون المصرح لهم | الحقول الأساسية (`Required`) | الاختيارية (`Optional`) | منع التكرار والترتيب | التصنيف الأمني |
|---|---|---|---|---|---|---|
| `order.status_changed` | `OrdersRepository` -> Outbox | العميل صاحب الطلب، الكابتن المعين، `admin:monitoring` | `orderType`, `orderId`, `orderNumber`, `fromStatus`, `toStatus` | `reason`, `etaNote` | `eventId` + مقارنة الحالة الأحدث | `INTERNAL_AUTHORIZED` |
| `captain.location_updated` | `TrackingService` | العميل صاحب الطلب النشط، `admin:monitoring` | `orderType`, `orderId`, `captainId`, `lat`, `lng`, `accuracyMeters`, `recordedAt`, `sequence`, `isStale` | `heading`, `speedMps` | تجاهل أي `sequence <= lastSequence` أو `recordedAt < lastRecordedAt` | `SENSITIVE_PII` (لا يُسجل في Logs) |
| `captain.offer_received` | `OrdersRepository` -> Outbox | الكابتن المستهدف فقط (`user:${captainId}`) | `orderType`, `orderId`, `offerId`, `expiresAt`, `fareAmount`, `currency` | `destinationNameAr`, `destinationNameEn` | `eventId` + فحص `expiresAt` | `INTERNAL_AUTHORIZED` |
| `captain.offer_expired` | `DispatchExpiryWorker` | الكابتن المستهدف فقط (`user:${captainId}`) | `orderType`, `orderId`, `offerId`, `expiredAt` | — | `eventId` | `INTERNAL_AUTHORIZED` |
| `order.cancelled` | `OrdersRepository` -> Outbox | العميل، الكابتن (إن وُجد)، `admin:monitoring` | `orderType`, `orderId`, `cancelledByRole`, `statusAtCancel` | `reason` | `eventId` | `INTERNAL_AUTHORIZED` |
| `order.completed` | `OrdersRepository` -> Outbox | العميل، الكابتن، `admin:monitoring` | `orderType`, `orderId`, `completedAt` | — | `eventId` (بدون تفاصيل مالية خاصة) | `INTERNAL_AUTHORIZED` |
| `notification.created` | `NotificationsService` | المستخدم المستهدف فقط (`user:${userId}`) | `notificationId`, `category`, `titleKey`, `bodyKey`, `unreadCount` | `orderType`, `orderId` | `eventId` + `notificationId` | `USER_PRIVATE` |

> **قواعد أمنية صارمة على الحمولات**: يُمنع منعًا باتًا تضمين أي قيم `OTP` أو `JWT` أو كلمات مرور أو أرصدة مديونية خاصة أو بيانات شخصية غير ضرورية في أي حدث.

---

## 2. تكامل Transactional Outbox والتوصيل الموثوق (Task I)

```mermaid
sequenceDiagram
  participant DB as PostgreSQL (orders + outbox_events)
  participant W as OutboxWorkerService
  participant F as FinancialOutboxConsumer
  participant R as RealtimeOutboxConsumer
  participant N as NotificationOutboxConsumer
  participant FCM as FirebaseCloudMessagingProvider

  DB->>W: 1. Claim PENDING via FOR UPDATE SKIP LOCKED
  W->>F: 2. Financial posting (must succeed & commit)
  W->>N: 3. Persist In-App Notification + enqueue/send FCM
  N->>FCM: 4. Push (timeout/retry isolated per delivery)
  W->>R: 5. Broadcast to Socket.IO rooms (best-effort)
  W->>DB: 6. Mark OutboxEvent PUBLISHED only after durable DB consumers succeed
```

### حالات دورة التوصيل (التمييز الصريح)
1. **Event Persisted**: محفوظ في `outbox_events` داخل معاملة الطلب.
2. **Event Claimed**: محجوز بـ `PROCESSING` + `locked_until`.
3. **Durable Consumers Processed**: تم تسجيل `FinancialOutboxConsumer` و`In-App Notification` في `outbox_consumer_processing` (`(event_id, consumer_name)` فريد).
4. **Socket Broadcast**: بث لحظي Best-effort (فشل اتصال العميل لا يفشل Outbox؛ العميل يستعيد الحالة عبر REST Snapshot).
5. **FCM Accepted vs Device Displayed**: قبول FCM يرجع `messageId` ويُحدّث `NotificationDelivery.status = PROVIDER_ACCEPTED`، ولا يعني ضمان العرض على الجهاز (قد يكون الجهاز مغلقًا). فشل FCM يُعاد عبر `NotificationDelivery` retry دون تعطيل المعاملات المالية أو التجارية.

---

## 3. مقترح قاعدة البيانات والـ Migrations (Task J — مقترح فقط)

### الكيانات المقترحة (لا تُضاف إلى `schema.prisma` في هذه المرحلة)
1. **`DeviceToken` (`device_tokens`)**:
   - `id` (UUID), `userId` (UUID FK -> `users.id`), `platform` (`ANDROID`), `token` (`TEXT UNIQUE`), `deviceId` (`TEXT`), `isActive` (`Boolean`), `lastSeenAt`, `revokedAt`, `createdAt`, `updatedAt`.
   - فهارس: `(userId, isActive)`.
2. **`Notification` (`notifications`)**:
   - `id` (UUID), `userId` (UUID FK -> `users.id`), `eventId` (UUID nullable, `@unique([userId, eventId])`), `category` (`ORDER_STATUS | OFFER | CANCELLATION | SYSTEM`), `titleAr`, `titleEn`, `bodyAr`, `bodyEn`, `orderType` (`OrderType?`), `orderId` (`UUID?`), `isRead` (`Boolean @default(false)`), `readAt` (`DateTime?`), `createdAt`.
   - فهارس: `(userId, isRead, createdAt DESC)`.
3. **`NotificationDelivery` (`notification_deliveries`)**:
   - `id` (UUID), `notificationId` (UUID FK -> `notifications.id`), `deviceTokenId` (UUID FK -> `device_tokens.id`), `provider` (`fcm | mock`), `providerMessageId` (`TEXT?`), `status` (`PENDING | PROVIDER_ACCEPTED | RETRYING | FAILED | TOKEN_INVALID`), `attempts` (`Int`), `nextAttemptAt`, `lastError`, `updatedAt`.
   - قيد فريد: `@@unique([notificationId, deviceTokenId])`.
4. **`LocationUpdate` (`location_updates`)**:
   - `id` (UUID), `captainId` (UUID FK -> `captain_profiles.user_id`), `orderType` (`OrderType`), `orderId` (`UUID`), `lat` (`Decimal(10,7)`), `lng` (`Decimal(10,7)`), `location` (`geometry(Point, 4326)`), `accuracyMeters` (`Decimal(6,2)`), `speedMps` (`Decimal(6,2)?`), `heading` (`Decimal(5,2)?`), `sequence` (`Int`), `recordedAt` (`DateTime`), `receivedAt` (`DateTime @default(now())`), `isBuffered` (`Boolean @default(false)`).
   - قيود وفهارس: `@@unique([orderType, orderId, captainId, sequence])`، فهرس `(orderType, orderId, recordedAt DESC)`، وفهرس مكاني `GIST(location)`، وفهرس `(recordedAt)` لتنظيف الـ 90 يومًا.
5. **`OutboxConsumerProcessing` (`outbox_consumer_processing`)**:
   - `eventId` (UUID), `consumerName` (`TEXT`), `processedAt` (`DateTime`), `@@id([eventId, consumerName])` (بديل أعمّ لـ `financial_outbox_processed` مع الإبقاء على جدول Phase 10 دون مساس).

### تسلسل الـ Migrations المقترح عند التنفيذ
1. `phase11_01_tracking_location_updates` (إنشاء `location_updates` + فهرس GIST + فهرس التسلسل).
2. `phase11_02_notifications_and_device_tokens` (إنشاء `device_tokens`, `notifications`, `notification_deliveries`, `outbox_consumer_processing`).
3. `phase11_03_monitoring_rbac_seed` (تحديث `seed.ts` بصلاحيات `monitoring:orders:read`, `monitoring:locations:read`, `notifications:read`).
