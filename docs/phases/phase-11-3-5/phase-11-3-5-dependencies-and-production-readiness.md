# BASYTA — Phase 11.3.5 Dependencies & Production Readiness

**Status:** PROPOSED — TRACKED SEPARATELY FROM PHASE 11.3.5 FUNCTIONAL ACCEPTANCE  
**Date:** 2026-12-26

---

## 1. Database Runtime Role Separation (Workstream F.1)
- **Migration/Owner Role:** Used exclusively for `prisma migrate deploy` and schema DDL.
- **API Runtime Role:** Dedicated least-privilege login role with `SELECT, INSERT, UPDATE, DELETE` on application tables only:
  - Must **NOT** have `SUPERUSER`, `CREATEROLE`, `CREATEDB`, `BYPASSRLS`, or table ownership (`TRUNCATE` protection).
  - Full `apps/api` unit + E2E test suite must be verified under this runtime role before production go-live.

## 2. Distributed Realtime Infrastructure (Workstream F.2)
- Mandatory before scaling beyond 1 API instance:
  - Deploy `@socket.io/redis-adapter` on `/realtime`.
  - Replace single-process in-memory `ConnectionRegistryService` maps with Redis-backed atomic connection tracking (preserving the approved **5 concurrent connections per user** limit globally).
  - Cross-instance session revocation, logout disconnect, and admin `monitoring:locations:read` revocation broadcast.

## 3. External Providers (Workstream F.3)
- Final production **SMS provider** selection and integration (replacing `MockSmsProvider`).
- Final production **StorageProvider** selection and integration.
- Push notification delivery verification (FCM) for backgrounded Captain/Customer apps.

## 4. Financial & Operational Decisions (Workstream F.4)
- Explicit production configuration of `captain_debt_threshold` in `platform_settings` (verified non-null/safe-failing).
- Final business/operational decision on direct captain collection workflow for cancellation fees.

## 5. Release & Field Readiness (Workstream G & Signing)
- Production Android release keystore created offline, stored in CI secret vault, and wired into `signingConfigs.release`.
- Physical Android device validation completed across >= 2 physical devices (Workstream G checklist).
- Note: Restoring reproducible Android Gradle Wrapper (`gradlew`, `gradlew.bat`, `gradle-wrapper.jar` pinned to `8.11.1`) is owned inside Phase `11.3.5.1` rather than deferred to release readiness.
- Note: All Phase 11.3.5 live E2E testing runs strictly against an isolated disposable `basyta_e2e` database (client host port `5435` -> Docker container `5432`, never host port `5432`, never shared `basyta_dev`); `basyta_dev` is inspected read-only for 17-row `outbox_events` integrity only.
