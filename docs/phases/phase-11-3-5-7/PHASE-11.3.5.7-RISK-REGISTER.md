# BASYTA — Phase 11.3.5.7: Risk Register

**Status:** PLANNING ONLY — EXECUTION NOT AUTHORIZED  
**Date:** 2026-12-27

---

## 1. Objective & Scope

Track technical, infrastructure, OEM, and release-readiness risks for Phase 11.3.5.7, along with mitigations, owners, and fallback/rollback actions.

**Out of Scope:** Accepting risks by weakening GPS thresholds (`75m`, `45s`, `1800s`), security controls, or database safety rules.

## 2. Risk Register

| ID | Risk | Severity | Likelihood | Mitigation & Verification | Fallback / Rollback |
|---|---|---|---|---|---|
| **R-6C7-01** | Release APK still uses `debug` signing (`build.gradle` line 26) | **CRITICAL** | High | Configure externalized release `signingConfig` via CI secrets / local `keystore.properties` (gitignored); verify with `apksigner`. | Block release distribution until non-debug keystore is provisioned by owner. |
| **R-6C7-02** | Reverse proxy drops `wss://` WebSocket upgrade or closes idle Socket.IO connections | **HIGH** | Medium | Configure explicit `Upgrade`/`Connection` headers and >60s proxy read timeout; verify in Test **B-01**. | Fall back to HTTP polling transport only for diagnostics; fix proxy config before cellular tests. |
| **R-6C7-03** | Gradle/Metro daemon contention stalls `testReleaseUnitTest` / `assembleRelease` on Windows/CI | **MEDIUM** | Medium | Run with `--no-daemon --console=plain` in isolated CI Linux runner (`ubuntu-latest`) and clean Windows shell. | Isolate Metro bundling step from Gradle JVM test step; never mark stalled runs as PASS. |
| **R-6C7-04** | MIUI/ColorOS aggressive OEM battery killer prevents >30m Deep Doze or kills FGS | **HIGH** | Medium | Keep device unwhitelisted during Test **D-01/D-02**; capture `dumpsys deviceidle` & `dumpsys activity services`. | Report exact OEM behavior (`PARTIAL`/`BLOCKED`); never simulate Doze to force PASS. |
| **R-6C7-05** | OPPO SIM lacks cellular `INTERNET` (`IMS`-only) | **MEDIUM** | High | Execute primary cellular handover (**C-01/C-02**) on Xiaomi (`etisalat` LTE); mark OPPO cellular `BLOCKED` unless data SIM inserted. | Document SIM prerequisite clearly; still run OPPO Wi-Fi loss/recovery (**C-03**). |
| **R-6C7-06** | Staging accidentally connects to `basyta_dev` / port `5432` or leaks secrets | **CRITICAL** | Low | Enforce isolated `basyta_staging` DB, `sslmode=require`, Secret Manager injection, and DB identity gate. | Abort staging startup immediately if `current_database() != basyta_staging`. |
| **R-6C7-07** | Existing production blockers (least-privilege DB role, distributed Redis Socket.IO adapter, real SMS/S3/FCM, `captain_debt_threshold`, cancellation fee workflow) | **HIGH** | High | Keep all 8 blockers explicitly tracked as pre-production gates in Workstream F. | Do not authorize production cutover until all 8 blockers are closed. |
