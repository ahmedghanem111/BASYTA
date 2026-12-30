# Phase 11.2 — Implementation Plan

## المهام التنفيذية المقترحة عند الاعتماد
1. **إغلاق تحذيرات Phase 11.1 (`A` و`B`)**:
   - إضافة `if (!client.connected) return;` بعد `authenticateToken` في `RealtimeGateway.handleConnection`.
   - ربط `AdminService.updateCustomerStatus` و`decideCaptain` بـ `ConnectionRegistryService.disconnectUser` عند `SUSPENDED`.
2. **تعريف عقود الأحداث (`packages/shared-types`)**:
   - إنشاء `packages/shared-types/src/realtime-events.ts` بالغلاف الموحد والعقود السبعة (مع تعليم `captain.location_updated` كعقد مستقبلي لـ Phase 11.3 دون تنفيذه في 11.2).
3. **تعميم Outbox متعدد المستهلكين و`Head-of-Line Blocking` (`apps/api`)**:
   - إضافة Migration مقترحة (`PROPOSED ONLY`): جدول `outbox_consumer_processing(event_id, consumer_name)`، وعداد `event_seq` على `ride_orders`/`delivery_orders`، وعمود `sequence` + فهرس فريد جزئي على `outbox_events`.
   - تحديث `OrdersRepository` لتوليد `sequence` ذريًا داخل نفس `$transaction` وتحديث `OutboxWorkerService.claimDueEvents` بفلتر `Head-of-Line Blocking`.
   - إنشاء `RealtimeOutboxPublisher` و`RealtimeEventValidator` وبث الأحداث المصرح بها (`order.status_changed`, `captain.offer_received`, `captain.offer_expired`, `order.cancelled`, `order.completed`) إلى الغرف المفوضة عبر `RealtimeGateway.server.to(room).emit(...)`.
   - إضافة نقطة/آلية إعادة تشغيل الأحداث الفاشلة (`FAILED -> PENDING`) بصلاحية إدارية و`AuditLog`.
4. **الرصد والاختبارات**:
   - إضافة مقاييس صحة Outbox واختبارات الوحدة وE2E (Socket.IO + PostgreSQL `basyta_dev:5435`).
