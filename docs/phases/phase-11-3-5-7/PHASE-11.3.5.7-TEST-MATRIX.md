# BASYTA — Phase 11.3.5.7: Test Matrix

**Status:** PLANNING ONLY — EXECUTION NOT AUTHORIZED  
**Date:** 2026-12-27

---

## 1. Objective & Scope

Define every test case across Workstreams A–E, its target environment/device, exact preconditions, expected evidence, and pass/fail classification rules.

**Out of Scope:** Synthetic GPS injection, threshold weakening, or emulator substitution for physical-device scenarios.

## 2. Workstream Test Matrix

| ID | Workstream | Scenario | Target | Expected Evidence |
|---|---|---|---|---|
| **A-01** | A — Release | `testDebugUnitTest` & `testReleaseUnitTest` (`--rerun --no-daemon`) | CI / Clean Host | XML reports: `0` failures, `0` skipped, all `ProviderRecoveryCoordinatorTest` (10) & `NetworkConnectivityStateMachineTest` (9) & `LocationServiceConfigTest` (1) pass. |
| **A-02** | A — Release | `lintRelease`, `assembleDebug`, `assembleRelease`, `bundleRelease` | CI / Clean Host | Exit code `0`; signed release `.apk`/`.aab` verified via `apksigner verify` (non-debug cert). |
| **B-01** | B — Staging | HTTPS REST & WSS Socket.IO handshake | Staging API | `GET /api/v1/health/ready` = `200`; `wss://<staging>/realtime` connects & joins `location:order:RIDE:*`. |
| **B-02** | B — Staging | Staging DB isolation & backup/restore drill | `basyta_staging` | `current_database() = basyta_staging`; restore to isolated temp DB succeeds. |
| **C-01** | C — Cellular | Wi-Fi → Cellular (`etisalat` LTE) active tracking | Xiaomi (`de6c6d950820`) | `dumpsys connectivity` shows `MOBILE[LTE] INTERNET&VALIDATED`; API ingests batches over cellular; Socket.IO reconnects & reconciles. |
| **C-02** | C — Cellular | Cellular → Wi-Fi handover | Xiaomi (`de6c6d950820`) | Continuous `trackingSessionId`, `0` gaps, `0` duplicate sequences. |
| **C-03** | C — Cellular | Complete network loss (Wi-Fi + Data OFF) → Restore | OPPO & Xiaomi | SQLite buffers offline; zero premature ACK; `CONNECTED` flushes FIFO; 4-way ACK verified. |
| **C-04** | C — Cellular | JWT expiry (`401` / `INVALID_OR_EXPIRED_TOKEN`) during handover | OPPO & Xiaomi | `AUTH_PAUSED` halts retries; buffered points preserved; token refresh resumes FIFO upload. |
| **D-01** | D — Doze | >30-min unplugged locked soak (battery opt ON) | OPPO (`272b27c9`) | `dumpsys deviceidle` confirms `deep-idle` >30m; FGS `11340` survives; session intact; batches flush. |
| **D-02** | D — Doze | >30-min unplugged locked soak (battery opt ON) | Xiaomi (`de6c6d950820`) | `dumpsys deviceidle` records actual `light-idle`/`deep-idle` duration; FGS `11340` & session intact (mark `PARTIAL` if MIUI blocks `deep-idle`). |
| **D-03** | D — Doze | Network loss during Doze → restoration post-Doze + FGS/process recovery | OPPO & Xiaomi | Points buffered during Doze flush in FIFO order on network restoration; permission revocation/restoration safe. |
| **E-01** | E — Outdoor | Accuracy boundary (`<=75m` accepted, `>75m` rejected) | OPPO & Xiaomi (Outdoor) | Backend `location_updates` has `max(accuracy_meters) <= 75m`; >75m fixes excluded/rejected. |
| **E-02** | E — Outdoor | `MOVING` (`10s`) ↔ `STATIONARY` (`30s`) hysteresis & dead-band (`1.5–2.0 m/s`) | OPPO & Xiaomi (Outdoor) | Real walk/drive transitions intervals without noise-induced flapping; dwell periods honored. |
| **E-03** | E — Outdoor | Invalid telemetry & plausible displacement validation | Staging API + Device | Negative speed / invalid coords rejected (`INVALID_TELEMETRY`); `REJECTED_PERMANENT` quarantined in SQLite. |
| **E-04** | E — Outdoor | `45s` `LOCATION_STALE` & `STALE → FRESH` recovery | OPPO & Xiaomi (Outdoor) | `captain.location_stale` after >45s; `captain.location_recovered` on next `<=75m` fix. |
