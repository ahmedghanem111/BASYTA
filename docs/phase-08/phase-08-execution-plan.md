# Phase 08: Maps, Service Zones & Pricing Backend — Execution Plan

**المشروع:** بسيطة / BASYTA  
**المرحلة:** Phase 08 – Maps, Service Zones & Pricing Backend  
**المرجع المعماري:** `phase-02`, `phase-04`, `database-architecture.md`, `api-architecture.md`, `OD-020`, `OD-021`, `OD-023`

---

## 1. نطاق المرحلة (Scope)

تنفيذ البنية الفعلية للخرائط الهجينة ومناطق الخدمة ونقاط الوجهات والمسارات ذات الأسعار الثابتة في `apps/api`:
1. **`MapsZonesModule`**:
   - إدارة `ServiceArea` و`ServiceZone` (بحدود `Polygon` / `MultiPolygon` عبر PostGIS + GIST Index + فحص `ST_IsValid`).
   - تطبيق قاعدة فض التداخل `OD-021` حرفيًا: `priority DESC`, `ST_Area(boundary::geography) ASC`, `id ASC`، مع شمول الحدود عبر `ST_Covers`.
   - إدارة `ServicePoint` (الوجهات المعتمدة بالعربية والإنجليزية، الإحداثيات، الترتيب `displayOrder`، الربط بالمنطقة، البحث والـ Pagination).
   - عزل عرض الخرائط خلف `MapProviderInterface` دون تخزين بيانات Google Routes المحظورة (`OD-023`).
2. **`PricingModule`**:
   - إدارة المسارات الاتجاهية `Route` (`originZoneId`، `originPointId` اختياري، `destinationPointId`، `serviceType` `RIDE`|`DELIVERY`، `fareAmount DECIMAL(12,2)` بالجنيه المصري، `adminRouteGeometry`).
   - خدمة التحقق من التسعير الهجين (`validateRoutePricing`) التي تتحقق من: التقاط داخل منطقة فعالة → وجهة معتمدة فعالة → مسار واتجاه فعالين → إرجاع السعر الثابت من Backend فقط دون أي حساب من المسافة أو قبول سعر من العميل.
3. **الحوكمة والأمان**:
   - صلاحيات RBAC جديدة (`geography:read`, `geography:manage`, `routes:read`, `routes:manage`) في `seed.ts`.
   - تسجيل جميع التعديلات الإدارية للمناطق والنقاط والمسارات والأسعار في `AuditLog`.
   - عدم حذف أي كيانات مرتبطة؛ استخدام التعطيل الآمن (`isActive = false`).

*(توقف صارم: لا يتم تنفيذ `Orders`, `Dispatch`, `Financial Ledger`, أو `Live GPS Tracking` في هذه المرحلة.)*

---

## 2. استراتيجية الاستعلام المكاني (Spatial Query Strategy)

- تخزين `ServiceZone.boundary` كـ `geometry(Geometry, 4326)` مع فهرس `GIST` وفحص `ST_IsValid` و`ST_GeometryType IN ('ST_Polygon', 'ST_MultiPolygon')` و`ST_Area > 0`.
- استخدام `ST_Covers(boundary, ST_SetSRID(ST_MakePoint(lng, lat), 4326))` لأن `ST_Covers` يشمل النقاط الواقعة على حافة/رأس المضلع (`OD-021`).
- استخدام `ST_Area(boundary::geography)` لحساب المساحة الفعلية بالمتر المربع عند تساوي الأولوية.

---

## 3. نقاط النهاية المستهدفة (`/api/v1`)

- **Authenticated / Public Usage**:
  - `GET /maps/zones` (المناطق الفعالة)
  - `GET /maps/destinations` (نقاط الوجهات الفعالة مع بحث وPagination)
  - `POST /maps/validate-location` (التحقق من إحداثيات الالتقاط وتحديد `ServiceZone` وفق `OD-021`)
  - `GET /pricing/routes` (المسارات الفعالة مع تصفية بالمنطقة/الخدمة)
  - `GET /pricing/routes/:id` (تفاصيل مسار فعال)
  - `POST /pricing/validate` (التحقق الهجين الكامل: التقاط + وجهة + نوع خدمة → السعر الثابت والهندسة المعتمدة)
- **Admin (RBAC + AuditLog)**:
  - `GET/POST/PATCH /admin/areas`, `/admin/areas/:id`
  - `GET/POST/PATCH /admin/zones`, `/admin/zones/:id`
  - `GET/POST/PATCH /admin/destinations`, `/admin/destinations/:id`
  - `GET/POST/PATCH /admin/routes`, `/admin/routes/:id`

---

## 4. استراتيجية الاختبار ومعايير القبول

- اختبار PostGIS الفعلي على `127.0.0.1:5435/basyta_dev` (نقطة داخل منطقة، خارج المناطق، متداخلة، تساوي الأولوية، تساوي المساحة، نقطة على الحدود، مناطق معطلة، Geometry غير صالحة).
- اختبار المسارات والاتجاهات المستقلة (`A → B != B → A`)، التلاعب بالسعر، تطابق Origin وDestination، RBAC السلبي، و`AuditLog`.
