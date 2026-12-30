# Architecture Decisions Record (ADR)

**Project:** بسيطة / BASYTA  
**Phase:** Phase 05 – System Architecture & Technology Selection

---

### ADR-001: Modular Monolith Backend (NestJS)
- **Context:** System requires strong transactional integrity across Orders, Financial Ledger, Settlements, and Geofencing with a lean team.
- **Decision:** Use **NestJS** as a Modular Monolith (`TypeScript`) over Express/Fastify or Microservices.
- **Consequences:** Built-in DI, Guards (RBAC), Pipes, and Socket.IO gateways accelerate development and enforce module boundaries without distributed-transaction complexity.

### ADR-002: PostgreSQL + PostGIS as Primary Database (`OD-010`)
- **Context:** Financial ledger requires `DECIMAL` precision, ACID transactions, and row-level locking; Hybrid Map requires Point-in-Polygon containment and area calculation (`OD-021`).
- **Decision:** Use **PostgreSQL** with **PostGIS** extension over MongoDB.
- **Consequences:** Guarantees financial consistency, atomic Captain order acceptance (`FOR UPDATE`), and exact spatial containment queries.

### ADR-003: Prisma ORM + Targeted Raw SQL
- **Context:** Need type-safe CRUD and clean migrations alongside PostGIS spatial queries and atomic financial locks.
- **Decision:** Use **Prisma** for schema/migrations and standard queries, plus parameterized `$queryRaw` inside repositories for PostGIS and `SELECT ... FOR UPDATE`.
- **Consequences:** High developer productivity without sacrificing spatial or locking precision.

### ADR-004: React Native (TypeScript) for Independent Android Apps (`CHG-002`)
- **Context:** v1 targets Android Customer and Captain apps (`Android 8.0+`), with future iOS extensibility and shared TypeScript ecosystem.
- **Decision:** Use **React Native** (two independent apps) over Flutter.
- **Consequences:** Full TypeScript sharing (`design-tokens`, `i18n`, `shared-types`) with Backend and Admin; requires dedicated Android Foreground Service integration for reliable background GPS (`FR-GPS-010`).

### ADR-005: REST + Socket.IO (Over GraphQL)
- **Context:** Clear transactional endpoints + real-time location/order status broadcasts.
- **Decision:** Use **REST (JSON)** for all commands/queries and **Socket.IO** for real-time events.
- **Consequences:** Simpler rate limiting, idempotency headers, and mobile offline retry handling than GraphQL.

### ADR-006: Zustand + TanStack Query for Mobile State Management
- **Context:** Mobile apps need reliable server-state caching/retries and lightweight local state.
- **Decision:** **TanStack Query** for server state + **Zustand** for auth/UI/active-trip local state (over Redux Toolkit).
- **Consequences:** Minimal boilerplate and clean separation between server cache and device state.

### ADR-007: React + Vite + TypeScript + Tailwind CSS for Admin Web Dashboard
- **Context:** Internal Admin SPA behind RBAC authentication requiring RTL/LTR support and BASYTA design tokens.
- **Decision:** **React + Vite + TypeScript + Tailwind CSS** (over Next.js).
- **Consequences:** Fast builds, zero SSR complexity, native logical RTL/LTR CSS utilities.

### ADR-008: Google Maps Platform Behind `MapProviderInterface` (`OD-009`)
- **Context:** Need best Egyptian rural village coverage while remaining vendor-decoupled and ToS-compliant (`OD-023`).
- **Decision:** Conditionally adopt **Google Maps Platform** wrapped in `MapProviderInterface` (pending billing/API key/quota/SKU estimate setup).
- **Consequences:** High rural accuracy without coupling pricing or core logic to Google.

### ADR-009: Abstract External Provider Interfaces (`SmsProvider`, `PaymentGateway`, `StorageProvider`, `PushProvider`)
- **Context:** v1 launches Cash-only (`OD-018`); SMS provider (`OD-011`) and Cloud Storage (`OD-025`) are pending final vendor selection.
- **Decision:** Define strict TypeScript interfaces in Backend for all external providers with mock/sandbox adapters for local/testing and pluggable production adapters.
- **Consequences:** Unblocks Phase 06–10 development without locking into unapproved vendors.

### ADR-010: Testing Stack (Jest/Vitest, Supertest, Playwright, RNTL)
- **Context:** SRS `§13` requires Functional, Map/GPS, Financial, and Security testing.
- **Decision:** Unit/Integration (`Jest` in NestJS, `Vitest` in packages), API E2E (`Supertest`), Admin Web E2E (`Playwright`), Mobile Component/Logic (`React Native Testing Library`).
- **Consequences:** Full automated coverage across all layers prior to physical Android device QA.

### ADR-011: Monorepo Tooling (`pnpm` + `Turborepo`) (`OD-024`)
- **Context:** Workspace contains 4 apps (`backend`, `admin-web`, `customer-android`, `captain-android`) and 3 shared packages (`design-tokens`, `i18n`, `shared-types`).
- **Decision:** Adopt **`pnpm` workspaces + `Turborepo`** (Approved).
- **Consequences:** Strict dependency boundaries (prevents phantom imports), fast disk-efficient installs, and cached parallel lint/typecheck/test/build pipelines.

### ADR-012: Central `CaptainActiveAssignment` Concurrency Lock
- **Context:** `RideOrder` and `DeliveryOrder` live in separate tables (`CHG-004`). Checking both tables inside a transaction is insufficient to prevent race conditions under concurrent acceptance of a Ride and a Delivery.
- **Decision:** Introduce a central `CaptainActiveAssignment` table with `UNIQUE(captain_id)` inserted atomically on acceptance and deleted atomically on terminal transition.
- **Consequences:** Database-guaranteed single active order per Captain across both service types while preserving independent Ride and Delivery lifecycles.

### ADR-013: External-Secret HMAC-SHA256 for 4-Digit OTPs
- **Context:** 4-digit OTPs have only `10,000` combinations; salted hashing alone is vulnerable to offline brute-force if the DB is leaked.
- **Decision:** Compute `HMAC-SHA256` using an external secret (`OTP_HMAC_SECRET`) stored outside the DB, bound to purpose, target ID, and salt, with versioned key rotation.
- **Consequences:** Offline guessing is infeasible from a DB dump alone without changing the approved 4-digit OTP format.
