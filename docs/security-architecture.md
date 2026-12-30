# Security & Financial Integrity Architecture

**Project:** بسيطة / BASYTA  
**Phase:** Phase 05 – System Architecture & Technology Selection

---

## 1. Financial Integrity Architecture (`§4.10`, `§4.11`, `§6.1`)

1. **Immutable Financial Ledger (`FR-FIN-006`..`009`):**
   - `LedgerEntry` is strictly **append-only**. Application code and DB role permissions disallow `UPDATE` and `DELETE` on posted ledger rows.
   - All monetary columns use `DECIMAL(12,2)` with explicit `currency` (`EGP`)—never floating-point (`§6.1`).
   - Corrections are performed exclusively via documented **Reversal Entries** (`reversal_of_entry_id`) created by authorized Admin + logged in `AuditLog` (`FR-FIN-008`).
2. **Commission & Fare Snapshots (`FR-TRIP-012`, `BR-007`):**
   - `fare_amount`, `commission_rate`, and `commission_amount` are copied onto `RideOrder` / `DeliveryOrder` at creation time.
   - Ride commission = `10%` (`BR-006`); Delivery commission = configurable Admin setting starting at `10%` of delivery fare only (`OD-017`).
3. **Cancellation Fees & Customer Due Balance (`OD-002`):**
   - Independent `LedgerEntry` separated from normal commissions (`FR-CAN-007`).
   - Protected by unique `(order_type, order_id)` on `Cancellation` and unique `idempotency_key` on `LedgerEntry`.
   - Enforces `max_customer_due_limit` before allowing new orders; supports separate manual/future-gateway clearance.
4. **Weekly Settlements (`FR-SET-001`..`012`, `BR-015`):**
   - Thursday `23:59` cutoff; `SettlementItem` has unique `(order_type, order_id)` DB constraint so a completed trip can **never** be settled twice.
   - Supports `PARTIALLY_PAID` and automatic carry-forward of unpaid balances (`FR-SET-012`).

---

## 2. Application & API Security (`§7.2`)

1. **RBAC (`NFR-SEC-003`):**
   - Strict separation between `CUSTOMER`, `CAPTAIN`, and `ADMIN` tokens.
   - Admin endpoints enforce fine-grained `AdminPermission` checks via NestJS Guards (`Super Admin`, `Operations`, `Financial`, `Support`, `Area Manager`).
2. **OTP Security (`FR-AUTH-002`, `OD-005`):**
   - **4-Digit OTP Format Preserved:** Both Auth OTP and Delivery POD OTP retain the approved 4-digit format (`0000`–`9999`).
   - **External-Secret HMAC-SHA256:** Because a 4-digit space (`10,000` combinations) is vulnerable to offline brute-force if a DB backup leaks, OTPs MUST NOT be stored as plaintext or DB-only salted hashes. Instead, the Backend stores `HMAC-SHA256(OTP_HMAC_SECRET, "${purpose}:${targetId}:${salt}:${otp}")` where `OTP_HMAC_SECRET` resides **exclusively outside the database** (in Secret Manager / environment variables).
   - **Expiration & Attempt Limits:** Short configurable TTL; strict maximum verification attempts (e.g., 5 attempts) after which the OTP is invalidated and locked until cooldown expires.
   - **Resend Cooldown & Caps:** Configurable resend cooldown timer (e.g., 60s) and maximum resend limit per session/order.
   - **Single-Use, Invalidation & Replay Protection:** Verification runs inside an atomic DB transaction that checks `consumed_at IS NULL AND expires_at > NOW()` and immediately marks the OTP as consumed/cleared upon first valid match—preventing any replay.
   - **No OTPs in Logs:** Application loggers MUST redact OTP values and HMAC inputs in all environments (only local dev mock `SmsProvider` may display test OTPs in local developer stdout).
   - **Secret Rotation:** Supports dual-key verification (`OTP_HMAC_SECRET_CURRENT` + `OTP_HMAC_SECRET_PREVIOUS`) so secrets can be rotated with zero downtime while new OTPs are always signed with `CURRENT`.
3. **Rate Limiting & Brute-Force Protection (`NFR-SEC-010`):**
   - Strict IP + Phone rate limits on `/auth/otp/request`, `/auth/otp/verify`, `/auth/admin/login`, and `/pod-otp/resend`.
4. **Input Validation & Transport (`NFR-SEC-001`, `NFR-SEC-005`):**
   - Global validation pipes (`whitelist: true, forbidNonWhitelisted: true`) on all REST DTOs and Socket.IO payloads.
   - Mandatory HTTPS/TLS (`1.2+`) and WSS in Staging/Production; Helmet security headers and strict CORS allowlist for Admin Web.
5. **Private Document Protection (`NFR-SEC-006`):**
   - Captain IDs/licenses, POD photos, and settlement payment proofs are stored in **private object storage buckets** (no public URLs). Access is granted only via short-lived pre-signed URLs after RBAC/ownership verification.
6. **Secrets Management (`NFR-SEC-009`):**
   - Zero secrets in Git or source code. All keys (JWT secrets, DB URL, Google Maps keys, SMS/FCM credentials) injected via environment variables / secret manager, with Maps keys restricted by Android Package + SHA-1 and Web referrer/IP.
7. **Data Privacy (`§7.7`, `OD-013`):**
   - Pre-acceptance & post-completion GPS coordinates hidden from Customers.
   - Scheduled daily job purges/anonymizes `LocationUpdate` rows older than **90 days**.
8. **Audit Logging (`BR-016`, `NFR-SEC-008`):**
   - Append-only `AuditLog` records actor, IP, action, target entity, and before/after state for all sensitive Admin and financial operations.
