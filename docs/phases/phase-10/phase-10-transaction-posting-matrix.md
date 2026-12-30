# Phase 10 — Transaction Posting Matrix

| نوع المعاملة | الحدث المصدر | حساب مدين (`DR`) | حساب دائن (`CR`) | مفتاح منع التكرار | أثر الأرصدة | العكس (`Reversal`) |
|---|---|---|---|---|---|---|
| `RIDE_COMMISSION` | `OrderStatusChanged (COMPLETED)` | `1300` (`90%`) + `1200` (`10%`) | `2200` (`90%`) + `4100` (`10%`) | `RIDE_COMMISSION:<orderId>` | `entitlements += 90%`, `directCash += 100%`, `platformDebt += 10%` | عكس الأسطر + عكس الأرصدة |
| `DELIVERY_COMMISSION` | `DeliveryCompleted` | `1300` (صافي التوصيل) + `1200` (العمولة) | `2200` (صافي التوصيل) + `4100` (العمولة) | `DELIVERY_COMMISSION:<orderId>` | على أجرة التوصيل فقط دون قيمة البضائع | عكس الأسطر + عكس الأرصدة |
| `CANCELLATION_FEE_ASSESSED` | `OrderCancelled (fee > 0)` | `1100` (`100%` من الرسوم) | `2200` (`70%` أو `50%`) + `4200` (`30%` أو `50%`) | `CANCELLATION_FEE:<cancellationId>` | `customerDebt += fee`, `entitlements += capShare` (بدون `heldByPlatform`) | عكس الأسطر + تصفير المديونية |
| `CANCELLATION_FEE_COLLECTED` | تحصيل إداري للرسوم | `1010/1020/1030` (`fee`) + `2200` (`capShare`) | `1100` (`fee`) + `2100` (`capShare`) | `collect-<recordId>-...` | `customerDebt -= fee`, `heldByPlatform += capShare` | عكس القيد |
| `CAPTAIN_PAYMENT_CONFIRMED` | تأكيد دفعة الكابتن | `1010/1020/1030` (`amount`) | `1200` (حتى المديونية) + `2100` (الفائض) | `CONFIRM:<paymentId>` | `platformDebt -= allocated`, `heldByPlatform += excess` | عكس القيد + استعادة المديونية |
| `SETTLEMENT_ADJUSTMENT` | قبول اعتراض التسوية | `5100` (`adj`) | `2100` (`adj`) | `obj-res-<objectionId>` | `heldByPlatform += adj`, `entitlements += adj` | عكس القيد |
| `REVERSAL` | طلب عكس إداري | عكس أسطر القيد الأصلي | عكس أسطر القيد الأصلي | `rev-<txId>-...` | إلغاء الأثر المالي الأصلي مع حفظ الأصل | غير قابل للعكس مرتين |
