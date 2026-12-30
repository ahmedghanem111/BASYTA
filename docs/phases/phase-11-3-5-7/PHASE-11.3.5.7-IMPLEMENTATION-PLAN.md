# BASYTA — Phase 11.3.5.7: Implementation Plan

**Status:** PLANNING ONLY — EXECUTION NOT AUTHORIZED  
**Date:** 2026-12-27

---

## 1. Objective & Scope

Define the ordered, gate-controlled execution plan for Workstreams A–F so that every staging, release-build, and outdoor physical-device condition is closed cleanly without regressing Phase 11.3.5.6c invariants.

**Out of Scope:** Unapproved contract changes, production cutover, modifying `basyta_dev`/`basyta_e2e` historical rows.

## 2. Dependency Graph

```mermaid
flowchart TD
    A["Workstream A: Release Build & Signing Integrity"] --> C["Workstream C: Cellular Handover (Staging HTTPS/WSS)"]
    B["Workstream B: Staging HTTPS/WSS Deployment"] --> C
    A --> D["Workstream D: Extended Deep Doze (>30m)"]
    B --> D
    A --> E["Workstream E: Outdoor GPS & Movement Hysteresis"]
    B --> E
    C --> F["Workstream F: Independent Final Acceptance Audit"]
    D --> F
    E --> F
```

## 3. Recommended Execution Order & Workstream Breakdown

### Step 1 — Workstream A: Release Build & Signing Integrity
- **Existing Baseline:** `apps/captain-mobile/android/app/build.gradle` uses `debug` signing for `release`; `.github/workflows/ci.yml` has no Android Gradle job.
- **Planned Tasks:**
  1. Configure externalized release `signingConfig` via Gradle properties / CI secret environment variables (never commit keystores or passwords).
  2. Add Android `network_security_config.xml` enforcing HTTPS/WSS cleartext disabled for staging/release builds (with explicit debug-only exception if needed for local dev).
  3. Execute in clean isolated `--no-daemon` environment:
     - `.\gradlew.bat testDebugUnitTest --rerun --no-daemon`
     - `.\gradlew.bat testReleaseUnitTest --rerun --no-daemon`
     - `.\gradlew.bat lintRelease --no-daemon`
     - `.\gradlew.bat assembleDebug assembleRelease bundleRelease --no-daemon`
  4. Verify `EXPO_PUBLIC_API_URL=https://<staging-host>/api/v1` embeds cleanly into the release JS bundle.
- **Failure Handling & Rollback:** If Metro/Gradle daemon contention occurs, isolate with `--no-daemon` and document exact task logs; revert Gradle/signing edits if release bundle fails verification.

### Step 2 — Workstream B: Staging HTTPS/WSS Deployment
- **Existing Baseline:** `.env.staging.example`, `apps/api/Dockerfile`, `docker-compose.yml`.
- **Planned Tasks:**
  1. Provision isolated staging PostgreSQL 16 + PostGIS, Redis (`rediss://`), and NestJS API container (`NODE_ENV=staging`, `API_PORT=4100`).
  2. Configure TLS reverse proxy (valid certificate, WebSocket `Upgrade` / `Connection` headers for `/realtime`, `https://` & `wss://`).
  3. Inject isolated staging secrets (`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `OTP_HMAC_SECRET_*`, `FCM_PROJECT_ID`, `STORAGE_*`, `SMS_PROVIDER_*`) via Secret Manager / CI.
  4. Run Prisma migrations on `basyta_staging` only; verify `/api/v1/health/live` & `/api/v1/health/ready` = `200`, structured JSON logs, and backup/restore drill.
- **Failure Handling & Rollback:** Re-point/disable staging DNS or scale down staging API container; restore `basyta_staging` pre-deploy snapshot if migration fails.

### Step 3 — Workstream C: Cellular Network Handover
- **Dependencies:** Workstreams A & B complete; staging APK installed on Xiaomi (`de6c6d950820`, active `etisalat` LTE data SIM) and OPPO (`272b27c9` if data SIM available; otherwise mark OPPO cellular handover `BLOCKED` and run Wi-Fi/offline isolation).
- **Tasks:** Execute Scenarios C1–C10 (Wi-Fi → Cellular, Cellular → Wi-Fi, complete loss, reconnect, Socket.IO + REST reconciliation, 4-way ACK, JWT expiry during transition).

### Step 4 — Workstream D: Extended Doze & OEM Battery Restrictions (>30m)
- **Dependencies:** Workstreams A & B complete.
- **Tasks:** Unplugged, screen-locked, battery-optimization-enabled soak `>30m` on OPPO (ColorOS Android 14) and Xiaomi (MIUI Android 12) + network loss/recovery during/after Doze. Capture `dumpsys deviceidle` history; classify `PARTIAL` or `NOT VERIFIED` if OEM never enters `deep-idle`.

### Step 5 — Workstream E: Outdoor GPS & Movement Hysteresis
- **Dependencies:** Workstreams A & B complete.
- **Tasks:** Genuine outdoor driving/walking test verifying `<=75m` acceptance, `>75m` rejection, `10s` moving / `30s` stationary intervals, `1.5–2.0 m/s` dead-band, dwell hysteresis, `45s` `LOCATION_STALE`, and `STALE → FRESH` recovery.

### Step 6 — Workstream F: Independent Final Acceptance Audit
- **Tasks:** Read-only audit of all artifacts, device logs, Gradle XMLs, staging DB counts, and `basyta_dev` / `basyta_e2e` preservation before issuing final production-readiness recommendation.
