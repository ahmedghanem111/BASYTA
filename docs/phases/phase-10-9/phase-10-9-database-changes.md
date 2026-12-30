# Phase 10.9 — Database Changes & Schema Review

**ملف الـ Migration الجديد:** `apps/api/prisma/migrations/20261223010000_phase10_9_integrity_hardening/migration.sql`  
**القاعدة المستهدفة:** `basyta_dev` (`127.0.0.1:5435`) — لم يتم تعديل أي Migration سابقة أو لمس المنفذ `5432`.

## التعديلات المطبقة
- `ALTER TYPE "CaptainPaymentStatus" ADD VALUE IF NOT EXISTS 'REVERSED';`
- إضافة `reversed_at TIMESTAMP(3)` و`reversal_transaction_id UUID` إلى `payment_allocations`.
- استبدال الفهرس `payment_allocations_target_transaction_id_idx` بفهرس مركب `payment_allocations_target_transaction_id_reversed_at_idx`.

## تقييم الملاحظتين السابقتين (Section 8)
1. **Deferred Constraint Trigger لتوازن القيود**: لم يُضف Trigger إضافي لأن `LedgerService.postTransaction` يفرض `Total Debits = Total Credits` ذريًا قبل الإدخال، مع قيود `CHECK` على `journal_lines` (`non_negative` و`single_side`)، وإضافة Trigger لاحقًا متوافق تمامًا مع البيانات الحالية.
2. **المفاتيح الخارجية من الجداول الإسقاطية (`Projections` / `SettlementPeriod`) إلى `captain_profiles` / `customer_profiles`**: لم تُضف مفاتيح خارجية جديدة في هذه المرحلة لتفادي تعارض أي Fixtures اختبارية معزولة وتسهيل التوافق التاريخي مع السجلات القائمة.
