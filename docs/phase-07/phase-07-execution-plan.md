# Phase 07: Backend Core Development — Execution Plan

**المشروع:** بسيطة / BASYTA  
**المرحلة:** Phase 07 – Backend Core Development  
**المرجع المعماري:** `phase-02`, `phase-04`, `database-architecture.md`, `api-architecture.md`, `security-architecture.md`, `ADR-001..013`

---

## 1. نطاق المرحلة (Phase 07 Scope)

تركز هذه المرحلة على بناء النواة الفعلية للـ Backend (`apps/api`) للوحدات ذات الأولوية المعتمدة:
1. **Authentication & Authorization (`AuthModule`)**:
   - تسجيل الدخول والتحقق عبر رقم الهاتف + OTP مكون من 4 أرقام (`HMAC-SHA256` بمفتاح خارجي `OTP_HMAC_SECRET_CURRENT`/`PREVIOUS` وفق `ADR-013`).
   - تسجيل دخول الإدارة عبر البريد الإلكتروني وكلمة المرور (تجزئة `scrypt` بملح عشوائي).
   - إصدار `Access Token` و`Refresh Token` وتدويرهما وإبطالهما (`RefreshSession`).
   - الحماية عبر `JwtAuthGuard`, `RolesGuard`, `PermissionsGuard`, و`RateLimiterGuard`.
   - واجهة `SmsProvider` مجردة مع محوّل محلي آمن للتطوير/الاختبار.
2. **Users & Customer Profiles (`UsersModule`)**:
   - إدارة حسابات المستخدمين (`User`) وملفات العملاء (`CustomerProfile`) بربط `1:1`.
   - تحديث البيانات الشخصية المسموح بها فقط، والتحقق من ملكية المورد (`IDOR Prevention`).
   - حفظ `customerDueBalance` بدقة `DECIMAL(12,2)` واحترام حد المديونية الأقصى.
3. **Captain Profiles (`CaptainsModule`)**:
   - التقديم للعمل ككابتن بمركبة `MOTORCYCLE` أو `TRICYCLE` (`OD-019`).
   - رفع بيانات المستندات (`CaptainDocument`) عبر واجهة `StorageProvider` مجردة.
   - دورة الاعتماد (`PENDING` → `UNDER_REVIEW` → `APPROVED` | `REJECTED` | `SUSPENDED`) ومنع الكابتن غير المعتمد من تفعيل `AVAILABLE` أو تنفيذ عمليات التشغيل (`FR-CAP-005`, `BR-009`).
   - تأسيس جدول `CaptainActiveAssignment` (`UNIQUE(captain_id)`) وفق `ADR-012` / `CHG-018`.
4. **Admin, RBAC & Audit Logging (`AdminModule`, `AuditModule`)**:
   - جداول `AdminRole`, `AdminPermission`, `RolePermission`, و`PlatformSetting`.
   - إدارة العملاء والكباتن (اعتماد/رفض/إيقاف) من الإدارة.
   - تسجيل جميع العمليات الحساسة والأمنية في `AuditLog` (`BR-016`, `NFR-SEC-008`).

*(ملاحظة: منطق المحرك المالي والتسويات يبدأ في `Phase 08`، ومنطق الرحلات والتوصيل/الخرائط الكامل يلتزم بحدود النواة المتفق عليها دون تجاوز إلى `Phase 08+`.)*

---

## 2. ترتيب التنفيذ والاعتماديات

1. **الخطوة 1:** تحديث `apps/api/prisma/schema.prisma` وتطبيق Migration جديدة على قاعدة `basyta_dev` المعزولة (`127.0.0.1:5435`).
2. **الخطوة 2:** بناء `AuditModule` (تسجيل الأحداث الأمنية والإدارية).
3. **الخطوة 3:** بناء `AdminModule` (RBAC Roles/Permissions + Guards + Platform Settings + Admin Customer/Captain management).
4. **الخطوة 4:** بناء `AuthModule` (`SmsProvider`, `OtpService` بـ HMAC-SHA256، `TokenService` بتدوير Refresh Token، `AdminLogin` بـ scrypt، `RateLimitGuard`).
5. **الخطوة 5:** بناء `UsersModule` (User + CustomerProfile + Resource Ownership).
6. **الخطوة 6:** بناء `CaptainsModule` (`StorageProvider`, Captain onboarding, Documents, Approval guard, Availability).
7. **الخطوة 7:** الاختبارات الشاملة (Unit, Integration, E2E, Negative Security) وتحديث التوثيق.

---

## 3. التغييرات على قاعدة البيانات (`schema.prisma`)

- نماذج الهوية والصلاحيات: `User`, `AdminRole`, `AdminPermission`, `AdminRolePermission`, `RefreshSession`, `OtpChallenge`.
- نماذج الملفات: `CustomerProfile` (`DECIMAL(12,2)`), `CaptainProfile`, `CaptainDocument`, `CaptainActiveAssignment` (`UNIQUE(captain_id)`).
- نماذج الحوكمة: `AuditLog`, `PlatformSetting`.

---

## 4. نقاط النهاية المستهدفة (`/api/v1`)

- `POST /auth/otp/request`, `POST /auth/otp/verify`, `POST /auth/admin/login`, `POST /auth/refresh`, `POST /auth/logout`
- `GET /users/me`, `PATCH /users/me`, `GET /customers/me`, `PATCH /customers/me`
- `POST /captains/apply`, `GET /captains/me`, `PATCH /captains/me/availability`, `POST /captains/documents/upload-url`, `POST /captains/documents`, `GET /captains/me/documents`
- `GET /admin/customers`, `PATCH /admin/customers/:id/status`, `GET /admin/captains`, `PATCH /admin/captains/:id/decision`, `GET /admin/audit-logs`, `GET/PATCH /admin/settings`

---

## 5. متطلبات الأمان ومعايير القبول

- عدم استخدام `any` دون مبرر، وعدم وجود منطق أعمال داخل Controllers.
- تشفير كلمات مرور الإدارة بـ `scrypt`، وتأمين الـ 4-digit OTP بـ `HMAC-SHA256` خارج قاعدة البيانات.
- حماية جميع المسارات ضد `IDOR` و`Mass Assignment` و`Broken Access Control`.
- نجاح `prisma migrate deploy` على `127.0.0.1:5435/basyta_dev`، ونجاح `typecheck`, `lint`, `build`, وكافة الاختبارات.
