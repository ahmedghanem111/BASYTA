# BASYTA — Phase 11.3.5.7: Scope
## Staging Deployment & Extended Physical Field Validation

**Status:** PLANNING ONLY — EXECUTION NOT AUTHORIZED  
**Baseline:** Phase 11.3.5.6c — **PASS WITH CONDITIONS**  
**Date:** 2026-12-27

---

## 1. Objective

Close the remaining release-readiness and physical-device validation conditions identified in Phase 11.3.5.6c (`6c.1`–`6c.4`) against a publicly routable HTTPS/WSS staging environment before any production deployment authorization.

## 2. Existing Implementation & Evidence Baseline

- **Repository inspection findings:**
  - `apps/captain-mobile/android/app/build.gradle`: `buildTypes.release` currently uses `signingConfig signingConfigs.getByName("debug")` and `minifyEnabled false` (`compileSdk = 35`, `minSdk = 26`, `targetSdk = 35`, `Java 17`).
  - `apps/captain-mobile/android/app/src/main/AndroidManifest.xml`: No `networkSecurityConfig` XML or `usesCleartextTraffic` override exists yet (`res/xml/` has no `network_security_config.xml`).
  - `apps/captain-mobile/src/config/env.ts`: `captainEnv.apiBaseUrl` reads `process.env.EXPO_PUBLIC_API_URL ?? 'http://10.0.2.2:4100/api/v1'`; `setE2eApiBaseUrlOverride()` restricts overrides to private `http://` LAN/loopback URLs.
  - `.env.staging.example`: Defines staging keys (`NODE_ENV=staging`, `API_PORT=4100`, `DATABASE_URL` with `sslmode=require`, `REDIS_URL` with `rediss://`, `STORAGE_PROVIDER=s3-compatible`, `SMS_PROVIDER=victorylink`, `PUSH_PROVIDER=fcm`, `CORS_ORIGINS`).
  - `docker-compose.yml` & `apps/api/Dockerfile`: Containerized PostgreSQL 16 + PostGIS 3.4 and NestJS API (`/api/v1/health/live`, `/api/v1/health/ready`).
  - `.github/workflows/ci.yml`: Runs `pnpm install --frozen-lockfile`, `prisma:validate`, `prisma:generate`, `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` (no Android Gradle job in CI yet).
- **Physical-device baseline (`6c.3` & `6c.4`):**
  - **PASS:** LAN Socket.IO terminal delivery, LAN isolation, live GPS E2E, four-way ACK, process death recovery, HTTP 401 recovery, 75m/76m boundary, `PROVIDERS_CHANGED_ACTION` OFF→ON recovery (`20/20` Android debug JVM tests, `52/52` Captain mobile tests, `51/51` API tests).
  - **Conditions / Partial / Blocked:** Cellular-to-API routing blocked by private LAN IP `192.168.1.3:4100` (and OPPO SIM `IMS`-only); Xiaomi 10-min soak reached `light-idle` only (`mInactiveTimeout = 30m`); Xiaomi indoor GPS fixes exceeded `75m`; `testReleaseUnitTest` / `assembleRelease` not yet verified in clean isolated CI.

## 3. Exact Scope (Workstreams A–F)

| Workstream | Scope |
|---|---|
| **A — Release Build Integrity** | Clean isolated `testDebugUnitTest`, `testReleaseUnitTest`, Android `lint`, `assembleDebug`, `assembleRelease` (`.apk`/`.aab`), release signing config (non-debug keystore via externalized properties/CI secrets), reproducible CI Gradle verification. |
| **B — Staging HTTPS/WSS Deployment** | Provision isolated staging NestJS API + PostgreSQL 16/PostGIS + Redis + reverse proxy TLS (`https://` & `wss://`), staging `CORS_ORIGINS`, `FCM_PROJECT_ID`, backup/restore verification, structured logs, `/health/live` & `/health/ready`. |
| **C — Cellular Network Handover** | Physical Wi-Fi ↔ Cellular (`etisalat` / active data SIM) handover against staging HTTPS/WSS, complete network loss, Socket.IO reconnect, REST reconciliation, FIFO buffer flush, 4-way ACK, JWT expiry during transition. |
| **D — Extended Doze & OEM Battery** | >30-minute genuine unplugged locked-screen Deep Doze soak on OPPO (Android 14 / ColorOS) and Xiaomi (Android 12 / MIUI) with battery optimization enabled, network loss/recovery during/after Doze, FGS & session continuity. |
| **E — Outdoor GPS & Movement Hysteresis** | Outdoor sky-visibility field validation of `75m` accuracy acceptance/rejection, `10s` moving / `30s` stationary intervals, dead-band (`1.5–2.0 m/s`), dwell hysteresis, `45s` `LOCATION_STALE`, and `STALE → FRESH` recovery. |
| **F — Independent Final Acceptance** | Evidence-only audit classifying every scenario (`PASS` / `PASS WITH CONDITIONS` / `PARTIAL` / `BLOCKED` / `NOT VERIFIED` / `FAIL`) without conflating JVM tests with field evidence. |

## 4. Out-of-Scope Items

- Altering any immutable tracking contract (`10s`, `30s`, `75m`, `1800s`, `45s`, `500` points, `50` pts/`64KB`, `3s` flush, `5` sockets/user, `90d` retention).
- Production deployment, production database access, or PostgreSQL host port `5432` access.
- Modifying/deleting the `17` historical `FAILED` rows in `basyta_dev` or the `18` `PUBLISHED` rows / `36` consumer records in `basyta_e2e`.
- Broad architectural rewrites, unrelated module refactoring, or synthetic coordinate injection.

## 5. Dependencies & Failure Handling

- **Dependencies:** Workstream A (signing/release build) and Workstream B (staging HTTPS/WSS) are prerequisites for Workstreams C, D, and E; Workstream F runs last.
- **Failure Handling:** Any build, TLS, cellular, Doze, or hysteresis defect must be logged with exact reproduction evidence, root cause, and a narrowly scoped remediation proposal before re-testing; never weaken thresholds or mask failures.
- **Rollback:** See [PHASE-11.3.5.7-ROLLBACK-PLAN.md](file:///e:/Gharb%20Tank/basyta%202/docs/phases/phase-11-3-5-7/PHASE-11.3.5.7-ROLLBACK-PLAN.md).
