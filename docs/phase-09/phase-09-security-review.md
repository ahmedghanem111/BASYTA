# Phase 09: Security Review Report

- **منع التلاعب بالأسعار والمدخلات**: `CreateRideOrderDto` و`CreateDeliveryOrderDto` لا تقبل `fareAmount` أو `status`؛ و`ValidationPipe({ forbidNonWhitelisted: true })` يرفض أي حقول إضافية (`400`).
- **الحماية من التزامن (`Race Conditions`)**: `SELECT ... FOR UPDATE` على صف الطلب + `CaptainActiveAssignment` (`UNIQUE(captain_id)`) + `UNIQUE` على `Cancellation` و`IdempotencyRecord`.
- **منع IDOR**: العميل يرى/يلغي طلباته فقط (`customerId === principal.userId`)، والكابتن يدير فقط الطلب المعين له (`captainId === principal.userId`)، وصور الإثبات محمية ببادئة `private/delivery-proofs/${orderId}/${captainId}/`.
- **أمان Delivery POD OTP وRate Limiting**: تخزين `HMAC-SHA256` بمفتاح خارجي (`OTP_HMAC_SECRET_CURRENT`/`PREVIOUS`) مربوط بمعرّف الطلب، مع حد `5` محاولات، وTTL `15` دقيقة، واستهلاك ذري لمرة واحدة دون طباعة في Logs، بالإضافة إلى `RateLimitGuard` مشترك عبر `RateLimitGuard.buckets` على `pod-otp/resend` (`max: 5 / 60s`, key `pod_otp_resend:${ip}`) و`complete` (`max: 10 / 60s`, key `pod_otp_complete:${ip}`).
- **إعادة فحص أهلية الكابتن ذريًا**: قفل صف `captain_profiles` (`FOR UPDATE OF cp`) داخل معاملة القبول للتحقق من `user_status = 'ACTIVE'` و`approval_status = 'APPROVED'` و`availability = 'AVAILABLE'` ومنع القبول المتزامن مع سحب الاعتماد أو التعطيل.
