# Phase 10 — Testing Report

**قاعدة الاختبار:** `basyta_dev` على `127.0.0.1:5435` (PostgreSQL 16 + PostGIS)

## نتائج البوابات والاختبارات الفعلية

| الفحص | الأمر | النتيجة الفعلية |
|---|---|---|
| TypeScript Check | `pnpm typecheck` | **PASS (`12/12` مهام)** |
| ESLint | `pnpm lint` | **PASS (`12/12` مهام)** |
| Monorepo Build | `pnpm build` | **PASS** |
| Unit Tests | `pnpm test` | **PASS (`12/12` مهام: `18/18` في `apps/api` عبر `9` ملفات + `14/14` في بقية الـ Monorepo عبر `7` ملفات)** |
| E2E & Concurrency | `pnpm --filter @basyta/api test:e2e` | **PASS (`6/6` ملفات، `19/19` اختبارًا على `basyta_dev` `5435`)** |

## تغطية اختبارات Phase 10
- **اختبارات الوحدة الجديدة**:
  - `money.util.spec.ts` (`3`): دقة القروش `BigInt`، تقريب `HALF_UP`، وثبات التقسيم (`70/30`).
  - `ledger.service.spec.ts` (`2`): رفض القيود غير المتوازنة ورفض السطر ذي المدين والدائن معًا.
  - `cairo-schedule.util.spec.ts` (`1`): حساب حدود الخميس `23:59` بتوقيت `Africa/Cairo` مع التوقيت الصيفي.
- **اختبارات E2E والتزامن (`phase10-financial-engine.e2e-spec.ts` — `3/3`)**:
  - عمولة المشاوير (`10%`) والتوصيل (`10%` على أجرة التوصيل فقط) عبر `OutboxWorkerService` مع منع التكرار.
  - فصل `directCashCollected` (`150.00`) عن `heldByPlatform` (`0.00`) و`platformDebt` (`15.00`).
  - رسوم الإلغاء (`70/30`) وتحديث `customerDueBalance` وتحصيلها لاحقًا.
  - تقييد الكابتن المالي عند تجاوز `captain_debt_threshold`، سداد جزئي (`5.00`)، تزامن التأكيد الإداري (`[201, 409]`)، وإعادة التفعيل التلقائي.
  - التسوية الأسبوعية، حظر الاعتماد مع اعتراض مفتوح (`409 SETTLEMENT_OBJECTION_OPEN`)، حل الاعتراض بقيد تعديل، الاعتماد والإغلاق، عكس القيد المالي (`REVERSAL`)، واختبارات RBAC السلبية (`403`).
