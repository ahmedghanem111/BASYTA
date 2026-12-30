# Phase 09: Traceability Matrix

| Req / Rule ID | الوصف | التنفيذ البرمجي | الاختبار المتحقق منه |
|---|---|---|---|
| `FR-TRIP-001..006`, `BR-005` | إنشاء طلب المشوار/التوصيل برقم فريد وPrice Snapshot | `orders.service.ts`, `orders.repository.ts` | `phase09-orders-dispatch.e2e-spec.ts` |
| `FR-TRIP-007..009`, `BR-010`, `BR-011` | توزيع الطلبات، القبول الذري، ومنع قبول أكثر من كابتن | `dispatch-strategy.ts`, `acceptOfferAtomically` | `phase09-orders-dispatch.e2e-spec.ts` |
| `FR-TRIP-012..013` | ثبات السعر التاريخي عند تغير سعر المسار لاحقًا | `ride_orders`, `delivery_orders` | `phase09-orders-dispatch.e2e-spec.ts` |
| `BR-012`, `CHG-004` | فصل دورتي المشاوير والتوصيل والتحقق من الانتقالات | `order-state-machine.ts` | `order-state-machine.spec.ts` |
| `FR-CAN-001..006` | الإلغاء المجاني ورسوم المراحل المعتمدة والـ Idempotency | `cancelOrderAtomically` | `order-state-machine.spec.ts`, `phase09-orders-dispatch.e2e-spec.ts` |
| `OD-005` | إثبات التسليم بـ 4-digit OTP (HMAC خارجي + استهلاك ذري) | `delivery-proof-otp.service.ts` | `phase09-orders-dispatch.e2e-spec.ts` |
