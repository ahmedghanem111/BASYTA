# Phase 10 — Database Design & Migration

**ملف الـ Migration:** `apps/api/prisma/migrations/20261223000000_phase10_financial_engine/migration.sql`  
**قاعدة البيانات:** `basyta_dev` على `127.0.0.1:5435` (تم أخذ نسخة احتياطية قبل التطبيق).

## الجداول الجديدة
1. `chart_of_accounts` — شجرة الحسابات.
2. `financial_transactions` — رأس المعاملة المالية (`idempotency_key` فريد، `reversed_transaction_id` فريد).
3. `journal_entries` — قيود اليومية المرتبطة (`reverses_entry_id` فريد).
4. `journal_lines` — أسطر القيد (`DECIMAL(12,2)`، `ON DELETE RESTRICT`، وقيود `CHECK` لمنع السالب ومنع وجود مدين ودائن معًا في سطر واحد).
5. `commission_snapshots` — لقطات العمولات غير القابلة للتعديل (`ride_order_id` و`delivery_order_id` فريدان).
6. `cancellation_fee_records` — سجل رسوم الإلغاء وتوزيعها (`cancellation_id` فريد).
7. `captain_wallet_projections` و`customer_financial_projections` — أرصدة محدثة ذريًا داخل نفس المعاملات.
8. `captain_payments` و`payment_allocations` — مدفوعات الكباتن وتوزيعها بآلية FIFO مع `CHECK (allocated_amount <= amount)`.
9. `settlement_periods` و`settlement_items` و`settlement_objections` — التسويات الأسبوعية (`@@unique([captainId, periodKey])` و`@@unique([sourceType, sourceId])` لمنع تكرار الطلب في أكثر من تسوية).
10. `financial_outbox_processed` — منع التكرار (`event_id`) لاستهلاك أحداث `Outbox`.
