# Phase 10 — Financial RBAC Permissions

تمت إضافة الصلاحيات الدقيقة التالية في `apps/api/prisma/seed.ts` وربطها بدوري `SUPER_ADMIN` و`FINANCE_MANAGER` (مع استبعاد `SUPPORT_AGENT` من العمليات المالية الحساسة):

- `financial:overview:read`
- `financial:ledger:read`
- `financial:accounts:read`
- `financial:payments:read`
- `financial:payments:review`
- `financial:payments:confirm`
- `financial:settlements:read`
- `financial:settlements:review`
- `financial:settlements:approve`
- `financial:objections:read`
- `financial:objections:resolve`
- `financial:reversals:create`
- `financial:settings:read`
- `financial:settings:update`
- `financial:reports:read`
- `financial:customer_debts:read`
- `financial:captain_accounts:read`
