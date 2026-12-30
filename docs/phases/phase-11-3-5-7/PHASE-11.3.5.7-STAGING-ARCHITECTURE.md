# BASYTA — Phase 11.3.5.7: Staging Architecture

**Status:** PLANNING ONLY — EXECUTION NOT AUTHORIZED  
**Date:** 2026-12-27

---

## 1. Objective & Scope

Specify the isolated staging environment topology (`https://` REST + `wss://` Socket.IO) required to validate cellular handover, TLS, FCM, and extended physical-device tracking without touching production or `basyta_dev`.

**Out of Scope:** Selecting a specific cloud vendor without owner cost/availability sign-off (`OD-025`, `OD-026` remain `UNKNOWN` until owner approval).

## 2. Target Topology

```mermaid
flowchart LR
    M["Captain Android APK (Release/Staging Build)"] -->|"HTTPS / WSS (TLS 1.2+)"| RP["Reverse Proxy (Nginx / Caddy / Cloud LB)"]
    A["Admin Web Staging"] -->|"HTTPS"| RP
    RP -->|"HTTP / WS Upgrade :4100"| API["NestJS API Container (NODE_ENV=staging)"]
    API -->|"TLS sslmode=require"| DB["Managed/Isolated PostgreSQL 16 + PostGIS 3.4 (basyta_staging)"]
    API -->|"rediss:// :6380"| RD["Staging Redis (Rate Limit + Socket.IO Adapter)"]
    API -->|"HTTPS"| S3["Staging S3-Compatible Bucket"]
    API -->|"HTTPS"| FCM["FCM Staging Project"]
```

## 3. Technical Requirements (Grounded in `.env.staging.example` & `infrastructure-architecture.md`)

| Layer | Requirement | Evidence / Gap |
|---|---|---|
| **DNS & TLS** | Public FQDN (e.g., `staging-api.<domain>`) with valid CA-signed TLS cert (Let's Encrypt / managed ACM). | Required for Android `https://` & `wss://` without cleartext exceptions. |
| **Reverse Proxy & WebSocket** | Forward `Upgrade: websocket`, `Connection: upgrade`, `X-Forwarded-For`, `X-Forwarded-Proto: https`; idle proxy timeout > 60s for Socket.IO heartbeats. | Socket.IO `/realtime` namespace requires WebSocket upgrade support. |
| **API Configuration** | `NODE_ENV=staging`, `API_PORT=4100`, `CORS_ORIGINS=https://staging-admin...`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `OTP_HMAC_SECRET_CURRENT/PREVIOUS`. | Defined in `.env.staging.example`; secrets injected via Secret Manager only. |
| **Android Network & URL** | `EXPO_PUBLIC_API_URL=https://<staging-host>/api/v1`; add `network_security_config.xml` disabling cleartext in release/staging builds. | Currently `env.ts` defaults to `http://10.0.2.2:4100/api/v1` and `AndroidManifest.xml` lacks `networkSecurityConfig`. |
| **Database Isolation** | Separate `basyta_staging` database with least-privilege runtime role (non-superuser so `TRUNCATE` / trigger protections hold). | `basyta_dev` (17 `FAILED` rows) and `basyta_e2e` (18 `PUBLISHED` rows) remain untouched. |
| **Observability & Health** | Structured JSON logs (`requestId`, `captainId`, `orderId`, no raw GPS/PII/secrets); `/api/v1/health/live` & `/api/v1/health/ready`. | `apps/api` already logs structured JSON and exposes both health endpoints. |
| **Backup & Restore** | Pre-deployment automated snapshot + WAL archiving; isolated restore verification drill before Phase 11.3.5.7 field tests. | Documented in `docs/infrastructure-architecture.md §3`. |

## 4. Infrastructure & Service Cost Considerations

- **Compute / DB / Redis / S3:** Exact monthly pricing is **UNKNOWN** pending cloud provider selection (`OD-025` S3-compatible storage, `OD-026` Managed PostgreSQL + PostGIS in `docs/infrastructure-architecture.md`).
- **External APIs:** Google Maps Server/Android keys (`OD-009` budget alerts required), VictoryLink SMS (`SMS_PROVIDER=victorylink` in `.env.staging.example` — per-SMS cost **UNKNOWN**), Firebase Cloud Messaging (`FCM_PROJECT_ID` — free tier for push notifications).
