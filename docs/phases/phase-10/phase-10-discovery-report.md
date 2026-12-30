# Phase 10 — Discovery Report (Financial Engine)

**المشروع:** بسيطة / BASYTA  
**المرحلة:** Phase 10.0 – Discovery and Design  
**قاعدة البيانات المعتمدة:** `basyta_dev` على `127.0.0.1:5435` (PostgreSQL 16 + PostGIS)

---

## 1. ملخص فحص المستودع والأنظمة القائمة

تم فحص الكود الفعلي وقاعدة البيانات والوثائق من `Phase 02` إلى `Phase 09.1`:

1. **Financial Module الحالي** (`apps/api/src/modules/financial/`):
   - يحتوي على `CUSTOMER_DUE_LIMIT_CHECKER` (`CustomerDueLimitService`) الذي يقرأ `CustomerProfile.customerDueBalance` وإعداد `max_customer_due_limit` (`100 EGP` افتراضيًا).
   - **الترقية المطلوبة**: ربطه بالـ Ledger كمصدر حقيقة، وتطبيق قفل الصف (`FOR UPDATE`) عند تعديل الرصيد أو فحصه في معاملات إنشاء الطلبات المتزامنة.
2. **Orders & Outbox Infrastructure** (`apps/api/src/modules/orders/`):
   - `RideOrder` و`DeliveryOrder` منفصلان ويحفظان `fareAmount` (`DECIMAL(12,2)`) و`pricingSnapshotAt`.
   - `OrdersRepository` يكتب أحداث المجال السبعة في `outbox_events` داخل نفس `$transaction`، ويعالجها `OutboxWorkerService` عبر `FOR UPDATE SKIP LOCKED` (`At-least-once`).
   - **إعادة الاستخدام**: استهلاك أحداث `OrderStatusChanged` (`toStatus = COMPLETED`) و`DeliveryCompleted` و`OrderCancelled` عبر `ORDER_EVENTS_PUBLISHER` / مستهلك مالي Idempotent يعتمد على `eventId` ومفاتيح `idempotencyKey` الفريدة في قاعدة البيانات.
3. **Cancellation Flow** (`apps/api/src/modules/orders/orders.repository.ts`):
   - عند إلغاء العميل في مرحلة `CAPTAIN_ARRIVING` أو `CAPTAIN_GOING_TO_PICKUP`، يُنشأ سجل `Cancellation` بحالة `feeIntentStatus = PENDING_FINANCIAL_POSTING` ومبلغ `feeAmount` من `cancellation_fee` (`10 EGP`).
   - **الترقية المطلوبة**: عند معالجة الحدث المالي للإلغاء، يتم تسجيل قيد مزدوج لمديونية العميل وتوزيع `70%` للكابتن / `30%` للمنصة، وتحديث حالة نية الرسوم إلى `POSTED` بشكل ذري وIdempotent.
4. **Captain Eligibility & Active Assignment** (`acceptOfferAtomically`):
   - يقفل `captain_profiles` بـ `FOR UPDATE OF cp` ويتحقق من `ACTIVE`, `APPROVED`, `AVAILABLE`.
   - **الترقية المطلوبة**: إضافة فحص الأهلية المالية للكابتن (`captain_debt_threshold`) داخل نفس المعاملة الذرية، مع فصل التعليق المالي (`financialRestricted`) عن `approvalStatus` و`availability`.
5. **RBAC & AuditLog & Settings**:
   - نظام الصلاحيات (`AdminRole`, `AdminPermission`, `PermissionsGuard`) في `apps/api/prisma/seed.ts` و`AuditService` في `apps/api/src/modules/audit/`.
   - **الترقية المطلوبة**: إضافة صلاحيات `financial:*` الدقيقة، وربط كل العمليات المالية الحساسة بكتابة `AuditLog` داخل نفس معاملة قاعدة البيانات.
6. **Settlements Module** (`apps/api/src/modules/settlements/`):
   - وحدة فارغة جاهزة للتنفيذ.
7. **Admin Web & Captain Mobile**:
   - `apps/admin-web` يحتوي على مسار `/finance` كـ Placeholder، و`apps/captain-mobile` يحتوي على `RootNavigator` جاهز للتوسعة، مع حزم `@basyta/design-tokens` و`@basyta/localization` (RTL/LTR).

---

## 2. القرارات المفقودة / غير المعتمدة رقميًا (Documented Ambiguities)

وفقًا لقواعد التنفيذ (الأقسام 1، 5.3، 8.E، 15):

1. **الحد الأقصى لمديونية الكابتن (`captain_debt_threshold`)**:
   - **الموقف**: لا يوجد رقم ابتدائي معتمد في وثائق Phase 02–09.1.
   - **المعالجة**: عدم اختراع قيمة رقمية افتراضية كسياسة؛ يتم تخزين الإعداد في `platform_settings` (و`financial_settings`) كإعداد قابل للتهيئة من الإدارة (تبدأ غير مفعلة `null` حتى يحددها المدير المخوّل، وعند تحديدها تُفرض فورًا في الخادم).
2. **التحصيل المباشر لرسوم الإلغاء بواسطة الكابتن وقت الإلغاء (`Section 5.3`)**:
   - **الموقف**: في تدفق Phase 09 الحالي، لا يُحصّل الكابتن رسوم الإلغاء مباشرة عند الإلغاء، بل تُسجل كـ `feeIntentStatus = PENDING_FINANCIAL_POSTING` (مديونية على العميل).
   - **المعالجة**: تنفيذ القيد المحاسبي المعتمد لمديونية العميل وتوزيع `70%/30%` (و`50%/50%` للحالات العامة)، مع توفير آلية تحصيل/تسوية إدارية منفصلة دون افتراض تدفق تحصيل مباشر غير موثق من الكابتن.
3. **أولوية توزيع المدفوعات (`Payment Allocation Priority - Section 8.E`)**:
   - **الموقف**: الالتزامات المستحقة على الكابتن (عمولات المشاوير/التوصيل أو التسويات) تُعالج كحساب مديونية واحد (`1200 Captain Receivables`). تم اعتماد سياسة **FIFO (الأقدم استحقاقًا أولًا)** بشكل حتمي عبر `PaymentAllocation` وتوثيقها للمراجعة.
