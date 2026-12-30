# Phase 11 — GPS Tracking Backend, Captain Android Background Location & Customer Live Tracking

## 1. مسار استقبال GPS في الخلفية (Task D — Live GPS Backend)

```mermaid
flowchart TD
  ING["POST /api/v1/captain/tracking/locations (or batch) / Socket captain:location_update"] --> AUTH["JwtAuthGuard + Roles(CAPTAIN)"]
  AUTH --> ASSIGN["Verify CaptainActiveAssignment & order status is active (not terminal)"]
  ASSIGN --> VAL["Validate coords (-90..90, -180..180), accuracy <= 75m, timestamp skew, sequence > lastSeq"]
  VAL -->|"Invalid / accuracy > 75m"| REJ["Reject/Flag without overwriting last valid location"]
  VAL -->|"Duplicate sequence"| IDEM["Return 200 idempotent (ignore)"]
  VAL -->|"Valid"| SAVE["Insert LocationUpdate (PostGIS Point 4326) + update latest cache/query"]
  SAVE -->|"Not stale & newer than last"| BCAST["Emit captain.location_updated to order room + admin:monitoring"]
  SAVE -->|"Old buffered point (recordedAt < latest)"| ARCH["Store in history only; DO NOT broadcast as live position"]
```

### قواعد التحقق والتخزين الصارمة
- **الفترات المعتمدة (`OD-022`)**: متحرك كل `10` ثوانٍ، متوقف كل `30` ثانية، وأقصى دقة مقبولة `75` مترًا.
- **الطلبات النشطة فقط**: يجب وجود `CaptainActiveAssignment` مطابق لـ `(orderType, orderId)` وأن يكون الطلب في حالة نشطة غير نهائية (`ACCEPTED`, `CAPTAIN_ARRIVING`, `IN_PROGRESS` للمشاوير؛ `ACCEPTED`, `CAPTAIN_GOING_TO_PICKUP`, `PACKAGE_PICKED_UP`, `IN_DELIVERY` للتوصيل).
- **منع الكتابة فوق الموقع الصالح**: أي قراءة `accuracyMeters > 75` أو خارج النطاق الجغرافي المنطقي تُرفض (`GPS_ACCURACY_EXCEEDED`) ولا تستبدل آخر موقع صالح ولا تُبث.
- **اكتشاف الموقع القديم (`LOCATION_STALE` — قرار معتمد)**:
  - العتبة المعتمدة: **`45` ثانية** (`NOW() - latest.recordedAt > 45s`)، وتُخزن كإعداد قابل للتهيئة في `platform_settings` (مثل `location_stale_threshold_seconds = { seconds: 45 }`).
  - **دلالة المؤشر**: `LOCATION_STALE` هو **مؤشر حداثة لبيانات الموقع فقط**، و**لا يُعد دليلًا على أن الكابتن غير متصل (`Offline`)** (فقد يكون الكابتن متصلًا مع توقف مؤقت لإشارة GPS أو تأخر شبكة).
- **التعامل مع النقاط المخزنة محليًا (`Offline Buffering`)**:
  - تقبل نقطة نهاية الدُفعات `POST /api/v1/captain/tracking/locations/batch` حتى `50` نقطة مرتبة بـ `sequence`.
  - **التحقق من التسلسل والطوابع الزمنية**: يُتحقق من `sequence > 0` وصلاحية `recordedAt` وعدم تجاوز الحد الأقصى لعمر البيانات (`max_buffered_location_age`).
  - **منع البث والكتابة العكسية**: النقاط المخزنة القديمة (`recordedAt < latest.recordedAt` أو `sequence <= latest.sequence`) تُحفظ في `location_updates` بـ `isBuffered = true` للتاريخ فقط **ولا تُبث أبدًا كموقع حي حالي ولا تستبدل أبدًا أي موقع صالح أحدث منها**.
- **مكافحة التلاعب (`GPS Spoofing Risk Handling`)**:
  - التحقق من سرعة الانتقال المستحيلة (`speed > 160 km/h` على موتوسيكل/تروسيكل محلي) وتسجيل تنبيه تدقيقي `GPS_ANOMALY_DETECTED` دون اعتماد الحساب التلقائي للأسعار على GPS إطلاقًا (الأسعار ثابتة حسب المسار).
- **وظيفة الاحتفاظ (`90 Days Retention`)**:
  - مهمة مجدولة يومية تحذف صفوف `location_updates` التي مضى على `recordedAt` أكثر من `gps_retention_days` (`90` يومًا) بدفعات آمنة (`LIMIT 5000` لكل دفعة لتجنب قفل الجدول).

---

## 2. تتبع الموقع في الخلفية لـ Android (Task E — Captain App)

> **ملاحظة التوثيق**: السلوك التالي مبني على مواصفات Android SDK الرسمية (`API 26+` / Android 8.0+ المعتمد في `OD-012`) وبنية `apps/captain-mobile`، ولم يُختبر بعد على جهاز حقيقي (`Unverified on real hardware until Phase 11 execution`).

- **الأذونات حسب إصدار Android**:
  - `ACCESS_FINE_LOCATION` و`ACCESS_COARSE_LOCATION` (وقت التشغيل).
  - Android 10+ (API 29+): `ACCESS_BACKGROUND_LOCATION` يُطلب في خطوة منفصلة بعد شرح السبب للمستخدم.
  - Android 13+ (API 33+): `POST_NOTIFICATIONS` لعرض إشعار الخدمة المستمر.
  - Android 14+ (API 34+): إعلان `FOREGROUND_SERVICE` و`FOREGROUND_SERVICE_LOCATION` في `AndroidManifest.xml` مع `android:foregroundServiceType="location"`.
- **دورة حياة Foreground Service**:
  - تبدأ تلقائيًا فور قبول الطلب (`ACCEPTED`) وتعرض إشعارًا دائمًا باللغتين (مثل: "جاري مشاركة موقعك للطلب النشط").
  - تتبدل وتيرة التحديث ديناميكيًا (`10s` عند الحركة / `30s` عند التوقف).
  - تتوقف وتُزال تلقائيًا فور وصول الطلب لحالة نهائية (`COMPLETED`, `DELIVERED`, `CANCELLED`, `EXPIRED`) أو عند تسجيل الخروج (`logout`).
- **التخزين المحلي المؤقت (`Local Buffer` — قرار معتمد)**:
  - **السعة القصوى المعتمدة**: **`500` نقطة موقع** في تخزين محلي دائم (SQLite/MMKV)، وعند الامتلاء يُستبدل الأقدم (FIFO).
  - **سياسة الحد الأقصى لعمر البيانات (`Configurable Max Data Age Policy`)**: يجب تطبيق حد أقصى قابل للتهيئة لعمر النقاط المخزنة محليًا قبل إرسالها أو قبولها؛ بحيث تُصفّى النقاط المنتهية الصلاحية ولا تُرسل كبيانات حية. *(ملاحظة تمييز صريحة: سعة الـ `500` نقطة معتمدة نهائيًا، بينما القيمة الرقمية الابتدائية للحد الأقصى لعمر البيانات مثل `24 ساعة` هي قيمة مقترحة قابلة للتهيئة وليست رقمًا معتمدًا قبل ضبطها في الإعدادات)*.
  - **إعادة الإرسال الدفعي ومنع التكرار**: عند عودة الشبكة تُرسل الدفعات عبر `POST /captain/tracking/locations/batch` بترتيب `sequence` التصاعدي مع Exponential Backoff ومنع التكرار عبر `(orderType, orderId, captainId, sequence)`. النقاط القديمة المخزنة لا تُبث أبدًا كموقع حي حالي ولا تستبدل موقعًا أحدث.
- **رفض الإذن أو إغلاق التطبيق**:
  - عند رفض الإذن: شاشة واضحة تطلب التفعيل وتمنع التتبع دون تعطل التطبيق، مع إمكانية الإلغاء/الدعم.
  - عند قتل التطبيق (`App Killed`): يُستخدم `START_STICKY` في Foreground Service لإعادة الارتباط بالطلب النشط إن وُجد عبر التحقق من `GET /captain/orders/active-assignment`.

---

## 3. شاشة التتبع الحي للعميل (Task F — Customer App)

- **التكامل**: شاشة الطلب النشط في `apps/customer-mobile` تعرض الخريطة (Google Maps عبر `MapProviderInterface`) + شريط حالة الطلب (`REQUESTED` .. `COMPLETED`/`DELIVERED`) + علامة الكابتن.
- **حالات الواجهة الإلزامية (`RTL/LTR` + `basytaColors`)**:
  - **Live**: عرض موقع الكابتن + "آخر تحديث: منذ X ثانية".
  - **`LOCATION_STALE`**: تنبيه واضح بلون `Golden` (`#F4A340`) وأيقونة تحذير: "موقع الكابتن لم يُحدَّث منذ أكثر من 45 ثانية" — **ممنوع إظهار الموقع القديم وكأنه حي**، مع توضيح أنه مؤشر حداثة للموقع وليس دليلًا على انقطاع الكابتن.
  - **Disconnected / Reconnecting**: شريط علوي صريح + استرجاع تلقائي عبر REST Snapshot فور عودة الاتصال.
  - **Empty / Loading / Error**: حالات صريحة دون بيانات وهمية، ودعم كامل لقارئات الشاشة (`accessibilityLabel`).
- **ثبات السعر**: يُعرض السعر المثبت (`fareAmount` من المسار) فقط دون أي إعادة حساب من GPS.
