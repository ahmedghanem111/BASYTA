# Phase 11 — Testing Matrix & Acceptance Criteria (Task M)

## 1. مصفوفة اختبارات الخلفية (`Backend & Socket.IO & PostgreSQL`)
- **المصادقة والغرف والجلسات**: اتصال Socket بدون JWT (`UNAUTHORIZED`)، JWT مزور/منتهي، مستخدم `SUSPENDED`، إغلاق الاتصال عند `logout` أو إبطال `RefreshSession`، تنظيف الاتصالات الخاملة، السماح حتى `5` اتصالات متزامنة مشروعة ورفض السادس، انضمام عميل لطلب غيره (`FORBIDDEN`)، انضمام كابتن غير معين (`FORBIDDEN`)، ومراقبة إدارية بدون `monitoring:orders:read` (`403`).
- **GPS Ingestion**: رفض `accuracy > 75m` دون الكتابة فوق آخر موقع صالح، رفض موقع بعد الحالة النهائية (`COMPLETED`/`CANCELLED`)، تجاهل `sequence` مكرر، كشف `LOCATION_STALE` عند تجاوز `45s` (مع إظهارها كمؤشر حداثة فقط)، تخزين الدفعات المتأخرة (`isBuffered = true`, حد `500` نقطة محلية + سياسة العمر الأقصى القابلة للتهيئة) دون بثها كحيّة أو استبدال موقع أحدث، وحذف سجلات أقدم من `90` يومًا.
- **Outbox & Notifications**: تكرار الحدث (`eventId`) ينتج إشعارًا واحدًا فقط، فشل FCM لا يعطّل القيد المالي، إبطال التوكن غير المسجل (`TOKEN_INVALID`)، عزل قراءة وتعديل الإشعارات بـ `userId`.

## 2. اختبارات الموبايل (`Customer & Captain Android`)
- **Captain Background GPS**: عمل Foreground Service (`foregroundServiceType="location"`) مع قفل الشاشة، التخزين المحلي عند انقطاع الشبكة وإعادة الإرسال بالترتيب عند العودة، إيقاف الخدمة فور انتهاء الطلب أو `logout`.
- **FCM & Localization**: استقبال الإشعارات في `Foreground` و`Background`، فتح الشاشة الصحيحة (`Deep Link`)، انتهاء صلاحية التوكن، ودعم `RTL` (العربية) و`LTR` (الإنجليزية).
- **Customer Tracking**: شارة `LOCATION_STALE` عند تأخر التحديث، شريط `Reconnecting`، واسترجاع REST Snapshot دون تغيير السعر الثابت.

## 3. اختبارات لوحة الإدارة (`Admin Web`) والانحدار
- عرض جميع الطلبات النشطة لذوي صلاحية `monitoring:orders:read` فقط، التمييز بين `RIDE` و`DELIVERY`، عرض `LOCATION_STALE`، وفصل القراءة عن `orders:manage`.
- **اختبارات الانحدار الإلزامية**: تشغيل جميع اختبارات المراحل `06–10.9` (`typecheck`, `lint`, `build`, `test`, `test:e2e`) على `basyta_dev` (`5435`).
