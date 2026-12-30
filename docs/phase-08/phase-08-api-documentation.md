# Phase 08: API Documentation (`/api/v1`)

*(متاح تفاعليًا عبر Swagger على `/api/docs`)*

## 1. Public / Authenticated Endpoints
- `GET /api/v1/maps/zones` — عرض المناطق الفعالة.
- `GET /api/v1/maps/destinations` — عرض الوجهات المعتمدة الفعالة مع بحث (`search`) وتصفية (`areaId`, `zoneId`) وPagination.
- `POST /api/v1/maps/validate-location` — التحقق من `(lat, lng)` وتحديد `ServiceZone` وفق `OD-021`.
- `GET /api/v1/pricing/routes` — عرض المسارات الفعالة.
- `GET /api/v1/pricing/routes/:id` — تفاصيل مسار فعال.
- `POST /api/v1/pricing/validate` — التحقق الهجين من `(pickupLat, pickupLng, destinationPointId, serviceType)` وإرجاع السعر الثابت من الـ Backend.

## 2. Admin Endpoints (`JWT + RBAC + AuditLog`)
- `GET/POST/PATCH /api/v1/admin/areas` (`geography:read` / `geography:manage`)
- `GET/POST/PATCH /api/v1/admin/zones` (`geography:read` / `geography:manage`)
- `GET/POST/PATCH /api/v1/admin/destinations` (`geography:read` / `geography:manage`)
- `GET/POST/PATCH /api/v1/admin/routes` (`routes:read` / `routes:manage`)
