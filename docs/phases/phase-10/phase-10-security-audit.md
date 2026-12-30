# Phase 10 — Security Audit

1. **التحقق من الصلاحيات (`RBAC`) والعزل الأفقي**:
   - جميع مسارات `/api/v1/admin/financial/*` و`/api/v1/admin/payments/*` و`/api/v1/admin/settlements/*` محمية بـ `JwtAuthGuard + RolesGuard(ADMIN) + PermissionsGuard` بصلاحيات `financial:*`.
   - جميع مسارات `/api/v1/captain/*` تتحقق من `principal.userId` وتمنع وصول أي كابتن لبيانات أو تسويات كابتن آخر (`403`).
2. **الحماية من التلاعب المالي (`Server-side Authority`)**:
   - لا يقبل الـ Backend أي مبالغ عمولات أو نسب توزيع أو أرصدة من العميل؛ الحسابات كلها تتم على الخادم باستخدام `Money` (`BigInt` piastres) وإعدادات `platform_settings`.
3. **التزامن (`Concurrency`) والذرية**:
   - أقفال `FOR UPDATE` على `captain_wallet_projections`, `customer_profiles`, `captain_payments`, `settlement_periods`, `settlement_objections`, و`financial_transactions`.
   - قيود `UNIQUE` على `idempotency_key`, `commission_snapshots(ride_order_id/delivery_order_id)`, `settlement_items(source_type, source_id)`, و`financial_outbox_processed(event_id)`.
4. **عدم القابلية للتعديل والتدقيق**:
   - قيود `ON DELETE RESTRICT` و`CHECK` في PostgreSQL؛ كتابة `AuditLog` في نفس معاملة التأكيد والرفض والعكس وحل الاعتراضات والاعتماد وتعديل الإعدادات.
5. **نظافة السجلات والبيئة**:
   - لا توجد أسرار أو كلمات مرور أو OTPs في السجلات؛ جميع الاختبارات على `basyta_dev` (`5435`) دون المساس بمنفذ `5432`.
