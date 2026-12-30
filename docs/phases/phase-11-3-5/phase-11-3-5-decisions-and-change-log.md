# BASYTA — Phase 11.3.5 Decisions & Change Log

**Status:** PLANNING — NO IMPLEMENTATION AUTHORIZED  
**Date:** 2026-12-26

---

## 1. Preserved Approved Decisions (Unchanged)
All previously approved Phase 02–11.3.4.7 decisions remain intact:
- GPS intervals: `10s` moving / `30s` stationary.
- Maximum accuracy: `75m`; maximum buffered age: `1,800s`; buffer capacity: `500` points; batch limits: `50` points / `65,536` UTF-8 bytes; `LOCATION_STALE`: `45s`; retention: `90` days; terminal flush timeout: `3,000ms`.
- Max `5` concurrent Socket.IO connections per user; `monitoring:orders:read` strictly separated from `monitoring:locations:read`.
- No tracking outside active orders; terminal state immutability; no production `InMemory` GPS fallback; append-only financial ledger & Transactional Outbox.
- All 17 historical `FAILED` `outbox_events` preserved untouched; PostgreSQL port `5432` strictly forbidden.

## 2. Proposed Phase 11.3.5 Decisions (Pending User Authorization)

| ID | Decision | Status | Summary |
|---|---|---|---|
| **D-1135-A** | Fix `@basyta/api#build` via `tsconfig.build.json` + `nest-cli.json` + `../src/...` in `run-android-live-e2e.ts`, and restore Android Gradle `8.11.1` Wrapper (`gradlew`, `gradlew.bat`, `gradle-wrapper.jar`) | **PROPOSED** | Excludes `test/**` from production build without deleting tests, and ensures clean-checkout Android builds without a global Gradle binary |
| **D-1135-B** | Enable RN `0.76.6` Gradle Plugin autolinking (`PackageList`) for `safe-area-context` & `screens` | **PROPOSED** | Eliminates `UIManager` fallback bypasses without upgrading RN major version |
| **D-1135-C** | Isolate `UNKNOWN_RESULT` malformed-200 HTTP proxy inside `run-true-js-e2e.ts`, select real backend `INVALID_TELEMETRY` (`speedMps: -1.0`) for `B3` (`REJECTED_PERMANENT`), and enforce deterministic `nowMs` clock-injected `1799s`/`1800s`/`1801s` local `EXPIRED_MAX_AGE` tests | **PROPOSED** | Tests all 4 ack classifications live without weakening production `TrackingIngestionService` or mixing local expiration with backend rejection |
| **D-1135-D** | Enforce strict E2E database isolation (`basyta_e2e` + startup gate; `basyta_dev` strictly read-only for 17-row `outbox_events` snapshot), keep multi-instance/provider dependencies separate, and use verified `GET /api/v1/captain/orders/active-assignment` contract for 5-case reconnect reconciliation | **PROPOSED** | Protects shared `basyta_dev` and historical Outbox records while ensuring race-safe reconnect reconciliation |

## 3. Change Log
- **2026-12-26 (Initial):** Initial Phase 11.3.5 planning suite (`overview`, `technical-specification`, `implementation-plan`, `testing-and-acceptance`, `risk-register`, `dependencies-and-production-readiness`, `decisions-and-change-log`) created after read-only codebase and build audit. Implementation NOT started.
- **2026-12-26 (Specification Review Corrections A–E):**
  - **Correction A:** Separated local 1,800-second `EXPIRED_MAX_AGE` expiration (before upload, never misclassified as backend rejection) from backend `POINT_TOO_OLD` (`REJECTED_PERMANENT`), preserving existing boundary semantics.
  - **Correction B:** Specified the 4-way partial-ack live E2E (`ACCEPTED`, `DUPLICATE_CONFIRMED`, deterministic non-age `REJECTED_PERMANENT`, and `UNKNOWN_RESULT` via isolated external E2E proxy forwarding to real NestJS, returning malformed 200 after commit, then reconciling idempotently via `DUPLICATE_CONFIRMED`).
  - **Correction C:** Upgraded Outbox verification from count-only (`17`) to full pre/post read-only `SELECT` snapshot comparison across all verified `outbox_events` columns (`id`, `event_type`, `aggregate_type`, `aggregate_id`, `sequence`, `published_at`, `attempts`, `last_error`, `status`, `created_at`) plus worker-safety rules.
  - **Correction D:** Added Gradle Wrapper restoration (`gradlew`, `gradlew.bat`, `gradle-wrapper.jar` pinned to `8.11.1` with checksum verification) to Subphase `11.3.5.1` and clean-checkout acceptance criteria.
  - **Correction E:** Specified the complete 5-case Socket.IO reconnect REST reconciliation state machine (active, confirmed-none, transient 5xx/timeout, auth 401/revoked, ownership mismatch) and 6 race-condition guards.
  - **Risk Register:** Added/updated risks `R-1135-03`, `R-1135-09`, `R-1135-10`, `R-1135-11`, `R-1135-12`, and `R-1135-13`.
- **2026-12-26 (Final Documentation Hardening):**
  - **E2E Database Isolation:** Prohibited running live E2E NestJS/workers/cleanup against shared `basyta_dev`; mandated separate disposable `basyta_e2e` database with a runtime startup safety gate (`current_database()` & port check), restricting `basyta_dev` to read-only pre/post 17-row `outbox_events` snapshot verification.
  - **Final `REJECTED_PERMANENT` Strategy (B3):** Selected real backend `INVALID_TELEMETRY` (`speedMps: -1.0`), verified from `LocationBufferDatabase.appendPoint` and `TrackingIngestionService.validatePoint` to pass local buffering and trigger a real per-point backend rejection without weakening validation.
  - **Deterministic 1800s Testing:** Documented `nowMs`-injected test clock (`1799s`, `1800s`, `1801s`, `> 1800s`) restricted to test execution without altering production clock or stored `capturedAtMs`.
  - **Verified Active Assignment Contract:** Documented `GET /api/v1/captain/orders/active-assignment` (`CaptainOrdersController`, `JwtAuthGuard` + `RolesGuard`, `200` row vs `200` empty/`null` vs `401`/`403` vs `5xx`/timeout) from actual controller/repository/client code.
  - **Risk & Cleanup Wording:** Updated `R-1135-09` to `MITIGATION DESIGNED — EXECUTION NOT VERIFIED` and replaced `basyta_dev clean` wording with `basyta_e2e` test-owned record cleanup.
- **2026-12-26 (Final Review Corrections):**
  - **PostgreSQL Port Gate:** Clarified `docker-compose.yml` `127.0.0.1:5435:5432` port mapping: gate verifies client host port `5435` (never host port `5432`), records `inet_server_port()` (`5432` internal container listener) without falsely rejecting `5435`, and asserts `current_database() === 'basyta_e2e'`.
  - **B3 `INVALID_TELEMETRY` (`speedMps: -1.0`):** Verified all 7 stages from `LocationBufferDatabase.appendPoint` through `BatchLocationUploadDto` (`@IsObject({ each: true })`), `TrackingIngestionService.validatePoint`, HTTP `200` `rejectedReasons`, `classifyBatchResponse`, and SQLite preservation.
  - **Active Assignment Contract:** Verified `GET /api/v1/captain/orders/active-assignment` returns `200 OK` JSON row when active and `200 OK` empty body (`""`) when `findUnique` returns `null` (with `apiClient.ts` also handling `"null"` JSON).
- **2026-12-26 (Final Pre-Approval Corrections):**
  - **Unified B3 Strategy:** Removed all residual alternative wording (including `R-1135-10`); `B3` (`REJECTED_PERMANENT`) is exclusively tested via real backend `INVALID_TELEMETRY` (`speedMps: -1.0`, HTTP `200 OK` `rejectedReasons`, preserved in SQLite), and the external E2E proxy is exclusively for `UNKNOWN_RESULT` (`B4`).
  - **Full 16-Column `outbox_events` Snapshot:** Verified all 16 columns from `apps/api/prisma/schema.prisma` (`OutboxEvent`) and migration SQL (`id`, `event_type`, `aggregate_type`, `aggregate_id`, `sequence`, `payload`, `occurred_at`, `published_at`, `attempts`, `max_attempts`, `next_attempt_at`, `locked_until`, `locked_by`, `last_error`, `status`, `created_at`) and updated pre/post comparison across all 7 documents to verify all 16 columns (`NULL`s, exact timestamps, numerics, `payload`) and exact 17-ID set equality.
