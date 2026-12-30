# Phase 07: API Documentation (`/api/v1`)

*(متاح تفاعليًا عبر Swagger على `/api/docs` عند تشغيل الـ API)*

## 1. Auth (`/api/v1/auth`)
- `POST /auth/otp/request` — طلب رمز OTP من 4 أرقام (`CUSTOMER` | `CAPTAIN`).
- `POST /auth/otp/verify` — التحقق من OTP وإصدار `accessToken` + `refreshToken`.
- `POST /auth/admin/login` — تسجيل دخول الإدارة بالبريد وكلمة المرور.
- `POST /auth/refresh` — تدوير `refreshToken` وإصدار زوج جديد.
- `POST /auth/logout` — إبطال جلسة `refreshToken`.

## 2. Users & Customers (`/api/v1`)
- `GET /users/me` — جلب بيانات الحساب الأساسية (بدون `passwordHash`).
- `PATCH /users/me` — تحديث اللغة المفضلة (`ar` | `en`).
- `GET /customers/me` — جلب ملف العميل، `customerDueBalance` (`DECIMAL(12,2)`), وحالة تجاوز الحد الأقصى للمديونية.
- `PATCH /customers/me` — تحديث الاسم الكامل للعميل.

## 3. Captains (`/api/v1/captains`)
- `POST /captains/apply` — تقديم/تحديث ملف الكابتن (`MOTORCYCLE` | `TRICYCLE`).
- `GET /captains/me` — جلب ملف الكابتن وحالة الاعتماد والتوفر والمستندات.
- `PATCH /captains/me/availability` — تغيير التوفر (`AVAILABLE` | `UNAVAILABLE` — محظور لغير المعتمدين).
- `POST /captains/documents/upload-url` — طلب رابط رفع موقع مؤقتًا.
- `POST /captains/documents` — تسجيل بيانات المستند المرفوع.
- `GET /captains/me/documents` — استعراض مستندات الكابتن.

## 4. Admin (`/api/v1/admin`)
- `GET /admin/customers` (`customers:read`)
- `PATCH /admin/customers/:id/status` (`customers:manage`)
- `GET /admin/captains` (`captains:read`)
- `PATCH /admin/captains/:id/decision` (`captains:approve`)
- `GET /admin/audit-logs` (`audit:read`)
- `GET /admin/settings` (`settings:read`)
- `PATCH /admin/settings/:key` (`settings:manage`)
