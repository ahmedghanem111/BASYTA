# Phase 05: System Architecture & Technology Selection

**Project:** بسيطة / BASYTA – Local Mobility & Delivery Platform  
**SRS Version:** v1.6 (Controlled)  
**Phase:** Phase 05 – System Architecture & Technology Selection  
**Status:** Amended & Updated (Phase 05 Final Architecture Review)

---

## 1. Architectural Principles

1. **Modular Monolith First:** Single deployable NestJS backend with strict internal module boundaries—avoiding premature microservices overhead while keeping modules cleanly extractable if scale demands.
2. **Independent Mobile Apps:** Separate Android applications for **Customer** and **Captain** (v1 Android-only per `CHG-002`, extensible for future iOS).
3. **Single Source of Truth:** Central Backend enforces all business rules, geofencing, fixed directional pricing, state machines (separate Ride & Delivery), and financial ledger integrity.
4. **Shared Core Without Coupled UI:** Share TypeScript types, i18n keys, BASYTA design tokens, and API/validation schemas via workspace packages—never share complex screen flows between Customer and Captain apps.
5. **Bilingual & Bidirectional from Day 1:** Arabic (`RTL`) and English (`LTR`) across all apps.
6. **Multi-Area Scalability:** Geographic entities (`ServiceArea`, `ServiceZone`, `ServicePoint`, `Route`) are 100% data-driven from Admin Dashboard (`BR-017`).

---

## 2. Technology Selection Summary & Trade-offs

*(Detailed per-decision rationale and alternatives are documented in [architecture-decisions-record.md](./architecture-decisions-record.md).)*

| Domain | Selected Technology | Primary Alternative(s) | Key Reason & Trade-off |
|---|---|---|---|
| **Mobile Framework** | **React Native (TypeScript)** | Flutter (Dart) | Aligns with SRS `§9`; unifies TypeScript across Mobile, Admin, and Backend; easy sharing of i18n, tokens, and Zod/DTO types. Trade-off: requires native Kotlin/Java bridge or mature module for Android Foreground Location Service (`OD-010`/`FR-GPS-010`). |
| **Backend Framework** | **NestJS (Node.js + TypeScript)** | Express / Fastify | Built-in Modular Monolith structure, DI, Guards (RBAC), Pipes (Validation), and first-class WebSocket/Socket.IO gateway support. Trade-off: slightly more boilerplate than Fastify, worth it for maintainability. |
| **Database** | **PostgreSQL + PostGIS** | MongoDB | `OD-010` baseline: ACID transactions, `DECIMAL(12,2)` financial precision, `SELECT ... FOR UPDATE` atomic locks, and native PostGIS `ST_Contains` / `ST_Area` for `ServiceZone` geofencing (`OD-021`). |
| **ORM / Data Access** | **Prisma** (+ raw SQL for PostGIS/Ledger locks) | TypeORM | Type-safe schema, clean migrations, predictable queries; raw `$queryRaw` used cleanly for PostGIS spatial queries and row-level financial locks. |
| **API Style** | **REST (OpenAPI) + Socket.IO** | GraphQL | Simpler caching, straightforward rate limiting, clear REST contracts for mobile/admin, and Socket.IO for low-latency real-time order dispatch & GPS tracking. |
| **Mobile State Management** | **Zustand + TanStack Query** | Redux Toolkit | TanStack Query handles server state, caching, retries, and offline mutation awareness; Zustand keeps local UI/session state minimal with low boilerplate. |
| **Admin Web Framework** | **React + Vite + TypeScript + Tailwind CSS (RTL-ready)** | Next.js | Pure SPA behind auth (`§9`); fast Vite builds, logical CSS utilities (`ms-`/`me-`, `ps-`/`pe-`) for RTL/LTR, and zero SSR server overhead. |
| **Testing Frameworks** | **Jest / Vitest + Supertest + Playwright + RNTL** | Mocha / Cypress | Unified TS testing: Jest/Vitest for unit/integration, Supertest for Backend APIs, Playwright for Admin E2E, React Native Testing Library for mobile components. |
| **Maps & Location** | **Google Maps Platform** (behind `MapProviderInterface`) + `react-native-maps` + Android Foreground Location Service | Mapbox / OSM | Conditionally approved (`OD-009`); best Egyptian village coverage; wrapped behind abstract interface. |

---

## 3. Backend Modular Monolith Architecture

### 3.1 Layered Separation Rules (Per Module)
1. **Controllers / Gateways:** HTTP/WebSocket entrypoints only. Handle DTO validation, Auth/RBAC guards, and response formatting. **Zero business logic.**
2. **Services (Application & Domain Logic):** Enforce state machine transitions, pricing lookups, dispatch rules, and transaction boundaries.
3. **Repositories (Data Access):** Encapsulate Prisma & PostGIS queries. **Zero business rules.**
4. **Domain Models & Policies:** Pure functions/classes for Ride vs Delivery state transitions, commission calculations, and geofence tie-breaking.

### 3.2 Backend Modules & Responsibilities

| Module | Core Responsibilities | Key Collaborators |
|---|---|---|
| `AuthModule` | Phone + OTP auth, JWT access/refresh sessions, session revocation, security event logging (`FR-AUTH-*`) | `UsersModule`, `NotificationsModule`, `AuditModule` |
| `UsersModule` | Customer profiles, `customer_due_balance`, account suspension (`FR-CUS-*`) | `AuditModule`, `FinancialModule` |
| `CaptainsModule` | Captain onboarding, document metadata/private URLs, approval workflow (`PENDING`..`SUSPENDED`), availability (`FR-CAP-*`) | `AuditModule`, `StorageProvider` |
| `MapsZonesModule` | `ServiceArea`, `ServiceZone` (PostGIS containment + `OD-021` tie-breaker), `ServicePoint`, `MapProviderInterface` | `PricingModule` |
| `PricingModule` | Directional `Route` management (`A→B` vs `B→A`, `RIDE` vs `DELIVERY`), fixed fare lookup (`BR-001..005`) | `MapsZonesModule`, `AuditModule` |
| `OrdersModule` | Separate `RideOrder` & `DeliveryOrder` creation, snapshots, 90s dispatch, atomic Captain acceptance, POD OTP verification, cancellations, reviews & complaints | `PricingModule`, `CaptainsModule`, `FinancialModule`, `TrackingModule`, `NotificationsModule` |
| `TrackingModule` | Socket.IO live GPS ingestion, 75m accuracy filter, batch offline sync, `last_known_location`, 90-day retention purge job (`FR-GPS-*`) | `OrdersModule`, `AdminModule` |
| `FinancialModule` | Immutable `LedgerEntry` posting, reversal entries, Ride/Delivery commissions, cancellation fee entries, due balance ledger (`FR-FIN-*`) | `OrdersModule`, `AuditModule` |
| `SettlementsModule` | Weekly settlement cycle (Thu 23:59), aggregation, review/approval, payout & proof recording, debt carry-forward (`FR-SET-*`) | `FinancialModule`, `CaptainsModule`, `AuditModule` |
| `NotificationsModule` | Push notifications (FCM), SMS/OTP dispatch via abstract `SmsProvider`, in-app notification log (`§4.12`) | `AuthModule`, `OrdersModule`, `SettlementsModule` |
| `AdminModule` | RBAC roles & permissions, dynamic platform settings (delivery commission %, cancellation fee/split, max due limit, POD OTP TTL/attempts, GPS intervals), reports | All Modules |
| `AuditModule` | Append-only `AuditLog` for all sensitive Admin & financial operations (`BR-016`, `NFR-SEC-008`) | `AdminModule`, `FinancialModule`, `CaptainsModule`, `SettlementsModule` |

---

## 4. Mobile & Monorepo Architecture

### 4.1 Workspace Structure (Conceptual)
- `apps/backend` — NestJS Modular Monolith (REST + Socket.IO).
- `apps/admin-web` — React + Vite + TypeScript Admin Dashboard.
- `apps/customer-android` — React Native Android Customer App.
- `apps/captain-android` — React Native Android Captain App (with native Android Foreground Location Service).
- `packages/design-tokens` — Shared BASYTA colors, spacing, typography tokens (`Phase 03`).
- `packages/i18n` — Shared Arabic (`RTL`) & English (`LTR`) translation dictionaries & error message keys.
- `packages/shared-types` — Shared TypeScript enums, order state types, DTO interfaces, Zod schemas.

### 4.2 Customer vs Captain App Separation
- **Customer App** owns: OTP Auth, Service selection (Ride/Delivery), Hybrid Map pickup + approved destination, Fixed price preview, Delivery sender/receiver/payer form, Live tracking view, Cancellation modal, Ratings & Complaints, Due balance banner & order history.
- **Captain App** owns: Onboarding & Document upload, Approval status screens, Availability toggle, 90s Incoming Order sheet, Ride execution flow, Delivery execution flow (including 4-digit POD OTP modal + optional photo), Android Foreground GPS Service + offline batch buffer, Earnings & Weekly Settlements statement.
- **Rule:** UI components and navigation stacks are **never** coupled between Customer and Captain apps; only `design-tokens`, `i18n`, `shared-types`, and low-level API client utilities are shared.

---

## 5. Phase 05 Decisions Register

| ID | Topic | Status | Details |
|---|---|---|---|
| `OD-024` | Monorepo Package Manager & Tooling | **Closed (Approved)** | Approved **`pnpm` + `Turborepo`**: strict non-hoisted dependency isolation, fast content-addressable store, and parallel cached build/test pipelines across Backend, Admin Web, Mobile, and shared packages. |
| `OD-025` | Cloud Object Storage Provider (Captain Docs, POD Photos, Settlement Proofs) | **Architectural Direction Approved (Vendor Open)** | Approved **S3-compatible Storage** behind `StorageProvider` interface; final vendor selection deferred until cost comparison. |
| `OD-026` | Hosting & Deployment Environment | **Architectural Direction Approved (Vendor Open)** | Approved **Docker** runtime + **Managed PostgreSQL** preferred baseline; final cloud provider deferred until cost, availability, and backup comparison. |
