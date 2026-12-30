# BASYTA — Phase 11.3.5.7: Acceptance Criteria

**Status:** PLANNING ONLY — EXECUTION NOT AUTHORIZED  
**Date:** 2026-12-27

---

## 1. Objective & Scope

Define the non-negotiable acceptance gates for Workstreams A–F and the strict classification taxonomy for the independent final audit.

**Out of Scope:** Treating JVM/unit tests as proof of physical-device behavior, or upgrading `PARTIAL`/`BLOCKED`/`NOT VERIFIED` items to `PASS`.

## 2. Workstream Acceptance Gates

| Workstream | Mandatory Acceptance Criteria |
|---|---|
| **A — Release Build Integrity** | `testDebugUnitTest`, `testReleaseUnitTest`, `lintRelease`, `assembleDebug`, `assembleRelease`, and `bundleRelease` all exit `0` in an isolated `--no-daemon` run; `0` failed, `0` skipped; non-debug release signing verified; `EXPO_PUBLIC_API_URL` HTTPS URL verified in bundle. |
| **B — Staging HTTPS/WSS** | `https://<staging>/api/v1/health/ready` = `200`; `wss://<staging>/realtime` WebSocket upgrade + JWT auth + room join succeed; isolated `basyta_staging` DB + backup/restore drill verified; zero secrets in repo/logs. |
| **C — Cellular Handover** | Real cellular `INTERNET&VALIDATED` reaches staging HTTPS/WSS (`C-01`, `C-02`); `0` lost points, `0` duplicate sequences, `0` sequence gaps; `AUTH_PAUSED` on JWT expiry (`C-04`); 4-way ACK & REST reconciliation verified. |
| **D — Extended Doze (>30m)** | >30-min unplugged locked soak with battery optimization ON; `dumpsys deviceidle` history proves actual idle states (`deep-idle` or documented OEM `light-idle`); FGS `11340` & `trackingSessionId` survive; FIFO flush succeeds. |
| **E — Outdoor GPS & Hysteresis** | Genuine outdoor sky-visibility fixes verify `<=75m` accepted / `>75m` rejected, `10s` moving / `30s` stationary, `1.5–2.0 m/s` dead-band, dwell hysteresis, `45s` `LOCATION_STALE`, and `STALE → FRESH` (`captain.location_recovered`). |
| **F — Independent Final Audit** | Every scenario classified strictly (`PASS` / `PASS WITH CONDITIONS` / `PARTIAL` / `BLOCKED` / `NOT VERIFIED` / `FAIL`); `basyta_dev` `17×16` `FAILED` snapshot (`DIFF=0`) and `basyta_e2e` `18` outbox / `36` consumer rows untouched; all 8 production blockers tracked. |

## 3. Immutable Tracking Contracts Verified

- Moving: `10s` | Stationary: `30s` | Max accuracy: `75m` | Max buffered age: `1800s` | `LOCATION_STALE`: `45s`
- SQLite buffer: `500` points | Batch: `50` pts / `64KB` | Terminal flush: `≤3s` | Sockets/user: `5` | Retention: `90d`
- Four-way ACK, `submitted_once` dispatch boundary, permanent quarantine, FIFO, `AUTH_PAUSED`, AppState recovery, per-socket JWT expiry, terminal-state immutability, HTTP `409` post-terminal rejection.
