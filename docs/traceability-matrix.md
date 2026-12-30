# Requirements Traceability Matrix (RTM)

**Project:** بسيطة / BASYTA – Local Mobility & Delivery Platform  
**SRS Version:** v1.6 (Controlled)  
**Last Updated:** Phase 09 (Orders & Dispatch Engine)

## 1. Functional Requirements (FR)

| Req ID | Category | Summary | Status | Code Module | Test Case | Notes |
|---|---|---|---|---|---|---|
| FR-AUTH-001 | Auth | Register account with phone number | Implemented (Phase 07) | `apps/api/src/modules/auth/` | `test/phase07-core.e2e-spec.ts` |
| FR-AUTH-002 | Auth | Verify phone number with OTP | Implemented (Phase 07) | `auth.service.ts` (`HMAC-SHA256`), `sms.provider.ts` | `crypto.util.spec.ts`, `phase07-core.e2e-spec.ts` |
| FR-AUTH-003 | Auth | Login and logout | Implemented (Phase 07) | `auth.controller.ts`, `auth.service.ts` | `phase07-core.e2e-spec.ts` |
| FR-AUTH-004 | Auth | Account access recovery mechanism | Pending (Support flow) | - | Phase 07+ / 10 |
| FR-AUTH-005 | Auth | Block unauthorized users from restricted features | Implemented (Phase 07) | `auth.guards.ts` (`JwtAuthGuard`, `RolesGuard`) | `phase07-core.e2e-spec.ts` |
| FR-AUTH-006 | Auth | Separate permissions for Customer, Captain, Admin | Implemented (Phase 07) | `auth.guards.ts` (`RolesGuard`, `PermissionsGuard`) | `phase07-core.e2e-spec.ts` |
| FR-AUTH-007 | Auth | Session and access token management | Implemented (Phase 07) | `auth.service.ts`, `RefreshSession` | `phase07-core.e2e-spec.ts` |
| FR-AUTH-008 | Auth | Log security events (login attempts, account changes) | Implemented (Phase 07) | `audit.service.ts`, `AuditLog` | `phase07-core.e2e-spec.ts` |
| FR-CUS-001 | Customer | Edit allowed personal data | Implemented (Phase 07) | `users.controller.ts`, `users.service.ts` | `phase07-core.e2e-spec.ts` |
| FR-CUS-002 | Customer | View account details | Implemented (Phase 07) | `users.controller.ts` (`/users/me`, `/customers/me`) | `phase07-core.e2e-spec.ts` |
| FR-CUS-003 | Customer | View past order history | Pending | - | Phase 07+ (Orders) / 09 |
| FR-CUS-004 | Customer | View individual trip details | Pending | - | Phase 07+ (Orders) / 09 |
| FR-CUS-005 | Customer | Submit rating after service completion | Pending | - | Phase 07+ (Orders) / 09 |
| FR-CUS-006 | Customer | Submit complaint linked to specific order | Pending | - | Phase 07+ (Orders) / 09 |
| FR-CUS-007 | Customer | Admin can suspend violating accounts | Implemented (Phase 07) | `admin.controller.ts`, `admin.service.ts` | `phase07-core.e2e-spec.ts` |
| FR-CAP-001 | Captain | Apply to work as Captain | Implemented (Phase 07) | `captains.controller.ts`, `captains.service.ts` | `phase07-core.e2e-spec.ts` |
| FR-CAP-002 | Captain | Record required Captain data | Implemented (Phase 07) | `captains.dto.ts` (`MOTORCYCLE`/`TRICYCLE`) | `phase07-core.e2e-spec.ts` |
| FR-CAP-003 | Captain | Upload required documents per Admin policy | Implemented (Phase 07) | `captains.service.ts`, `storage.provider.ts` | `captains.service.spec.ts` |
| FR-CAP-004 | Captain | Approval states: Pending, Under Review, Approved, Rejected, Suspended | Implemented (Phase 07) | `schema.prisma`, `admin.service.ts` | `phase07-core.e2e-spec.ts` |
| FR-CAP-005 | Captain | Block order reception before approval | Implemented (Phase 07) | `captains.service.ts` (`CAPTAIN_NOT_APPROVED`) | `captains.service.spec.ts`, `phase07-core.e2e-spec.ts` |
| FR-CAP-006 | Captain | Toggle availability (Available / Unavailable) | Implemented (Phase 07) | `captains.controller.ts` (`/captains/me/availability`) | `phase07-core.e2e-spec.ts` |
| FR-CAP-007 | Captain | No new orders when Unavailable or Suspended | Implemented (Phase 07) | `admin.repository.ts`, `captains.service.ts` | `phase07-core.e2e-spec.ts` |
| FR-CAP-008 | Captain | Prevent accepting conflicting concurrent orders | Schema + DB Lock (Phase 07) | `CaptainActiveAssignment` (`UNIQUE(captain_id)`) | `phase07-core.e2e-spec.ts` |
| FR-CAP-009 | Captain | View trip history | Pending | - | - | Phase 07 / 09 |
| FR-CAP-010 | Captain | View account statement, commissions, settlements | Pending | - | - | Phase 08 / 09 |
| FR-MAP-001 | Maps | Interactive map in Customer app | Specified (Phase 03/04) | `phase-04-maps-and-location-specification.md §3, §6` | - | OD-009 Conditionally Approved |
| FR-MAP-002 | Maps | Locate current position via GPS with permission | Specified (Phase 04) | `phase-04-maps-and-location-specification.md §6, §8` | - | Phase 04 / 09 |
| FR-MAP-003 | Maps | Select pickup location on map | Specified (Phase 04) | `phase-04-maps-and-location-specification.md §3, §6` | - | Phase 04 / 09 |
| FR-MAP-004 | Maps | Destinations linked to approved ServicePoints | Implemented (Phase 08) | `maps-zones.controller.ts`, `ServicePoint` | `phase08-maps-pricing.e2e-spec.ts` |
| FR-MAP-005 | Maps | Link geographic locations to Admin ServicePoints | Implemented (Phase 08) | `maps-zones.repository.ts` (`OD-021` PostGIS) | `phase08-maps-pricing.e2e-spec.ts` |
| FR-MAP-006 | Maps | Validate route before creating order | Implemented (Phase 08) | `pricing.service.ts` (`validateRoutePricing`) | `phase08-maps-pricing.e2e-spec.ts` |
| FR-MAP-007 | Maps | Display route line on map | Backend Ready (Phase 08) | `Route.adminRouteGeometry` (`OD-023`) | `phase08-maps-pricing.e2e-spec.ts` |
| FR-MAP-008 | Maps | Display approved fixed price for route | Implemented (Phase 08) | `pricing.service.ts` (`DECIMAL(12,2)`) | `phase08-maps-pricing.e2e-spec.ts` |
| FR-MAP-009 | Maps | Do NOT auto-calculate price from GPS distance | Implemented (Phase 08) | `pricing.service.ts`, `map.provider.ts` | `phase08-maps-pricing.e2e-spec.ts` |
| FR-MAP-010 | Maps | Support directional pricing (A→B != B→A) | Implemented (Phase 08) | `routes` table & `pricing.service.ts` | `phase08-maps-pricing.e2e-spec.ts` |
| FR-MAP-011 | Maps | Block order creation on inactive/undefined route | Implemented (Phase 08) | `pricing.service.ts` (`NO_ACTIVE_ROUTE`) | `phase08-maps-pricing.e2e-spec.ts` |
| FR-MAP-012 | Maps | Show Captain location to Customer after acceptance | Specified (Phase 04) | `phase-04-maps-and-location-specification.md §7, §12` | - | Phase 11 |
| FR-MAP-013 | Maps | Update Captain location during trip | Specified (Phase 04) | `phase-04-maps-and-location-specification.md §7, §9` | - | Phase 11 |
| FR-MAP-014 | Maps | Stop location sharing after trip ends | Specified (Phase 04) | `phase-04-maps-and-location-specification.md §7, §12` | - | Phase 11 |
| FR-MAP-015 | Maps | Record timestamp of last location update | Specified (Phase 04) | `phase-04-maps-and-location-specification.md §7, §10` | - | Phase 11 |
| FR-MAP-016 | Maps | Handle connection loss (show last known location + timestamp) | Specified (Phase 04) | `phase-04-maps-and-location-specification.md §10` | - | Phase 11 |
| FR-TRIP-001 | Trips | Customer selects service type (Ride / Delivery) | Pending | - | - | Phase 07 / 09 |
| FR-TRIP-002 | Trips | Customer selects pickup and dropoff | Pending | - | - | Phase 07 / 09 |
| FR-TRIP-003 | Trips | Show approved price before confirmation | Pending | - | - | Phase 07 / 09 |
| FR-TRIP-004 | Trips | Customer selects available payment method | Pending | - | - | Depends on OD-018 |
| FR-TRIP-005 | Trips | Customer confirms order creation | Pending | - | - | Phase 07 / 09 |
| FR-TRIP-006 | Trips | Generate unique order ID | Pending | - | - | Phase 07 |
| FR-TRIP-007 | Trips | Dispatch order to eligible available Captains | Pending | - | - | Depends on OD-014 |
| FR-TRIP-008 | Trips | Captain can accept or reject order | Pending | - | - | Phase 07 / 09 |
| FR-TRIP-009 | Trips | Prevent acceptance by more than one Captain | Pending | - | - | Phase 07 (Atomic lock) |
| FR-TRIP-010 | Trips | Show Captain details to Customer after acceptance | Pending | - | - | Phase 07 / 09 |
| FR-TRIP-011 | Trips | Real-time order status updates | Pending | - | - | Phase 11 |
| FR-TRIP-012 | Trips | Snapshot price and commission on order at creation | Pending | - | - | Phase 07 / 08 |
| FR-TRIP-013 | Trips | Future price changes do not affect past trips | Pending | - | - | Phase 07 / 08 |
| FR-GPS-001 | GPS | Receive Captain coordinates from app | Specified (Phase 04) | `phase-04-maps-and-location-specification.md §7, §11` | - | Phase 11 |
| FR-GPS-002 | GPS | Order-linked tracking starts after Captain acceptance | Specified (Phase 04) | `phase-04-maps-and-location-specification.md §7` | - | Phase 11 |
| FR-GPS-003 | GPS | Tracking continues during active sharing states | Specified (Phase 04) | `phase-04-maps-and-location-specification.md §7` | - | Phase 11 |
| FR-GPS-004 | GPS | Verify location update belongs to right Captain & order | Specified (Phase 04) | `phase-04-maps-and-location-specification.md §12` | - | Phase 11 |
| FR-GPS-005 | GPS | Real-time or near-real-time location updates | Specified (Phase 04) | `phase-04-maps-and-location-specification.md §7, §9` | - | Phase 11 |
| FR-GPS-006 | GPS | Show last known location on disconnect | Specified (Phase 04) | `phase-04-maps-and-location-specification.md §10` | - | Phase 11 |
| FR-GPS-007 | GPS | Resume updates on reconnect | Specified (Phase 04) | `phase-04-maps-and-location-specification.md §10, §11` | - | Phase 11 |
| FR-GPS-008 | GPS | Stop tracking on trip completion or cancellation | Specified (Phase 04) | `phase-04-maps-and-location-specification.md §7, §8` | - | Phase 11 |
| FR-GPS-009 | GPS | No continuous tracking outside active orders | Specified (Phase 04) | `phase-04-maps-and-location-specification.md §7` | - | Phase 11 |
| FR-GPS-010 | GPS | Android location permissions & battery optimization (CHG-002) | Specified (Phase 04) | `phase-04-maps-and-location-specification.md §8` | - | Android v1 only |
| FR-GPS-011 | GPS | Location data retention & anonymization/deletion policy | Specified (Phase 04) | `phase-04-maps-and-location-specification.md §12` | - | 90-day policy (OD-013) |
| FR-CAN-001 | Cancel | Customer can cancel per policy | Pending | - | - | Depends on OD-002 |
| FR-CAN-002 | Cancel | Captain can request cancellation per permissions | Pending | - | - | Depends on OD-002 |
| FR-CAN-003 | Cancel | Record cancelling party | Pending | - | - | Phase 07 |
| FR-CAN-004 | Cancel | Record cancellation reason | Pending | - | - | Phase 07 |
| FR-CAN-005 | Cancel | Determine fee per configurable policy | Pending | - | - | Depends on OD-002 |
| FR-CAN-006 | Cancel | Record cancellation timestamp & trip status | Pending | - | - | Phase 07 |
| FR-CAN-007 | Cancel | Separate cancellation fees from normal trip commission | Pending | - | - | Phase 08 |
| FR-CAN-008 | Cancel | Admin review for exceptional cancellations | Pending | - | - | Phase 10 |
| FR-CAN-009 | Cancel | Record cancellation fee collection & distribution | Pending | - | - | Depends on OD-002 |
| FR-FIN-001 | Finance | 10% platform commission on completed rides (CHG-003) | Pending | - | - | Delivery commission OD-017 |
| FR-FIN-002 | Finance | Calculate commission from approved order price at creation | Pending | - | - | Phase 08 |
| FR-FIN-003 | Finance | Store fare, commission, captain share in trip record | Pending | - | - | Phase 08 |
| FR-FIN-004 | Finance | No normal commission on cancelled trips | Pending | - | - | Phase 08 |
| FR-FIN-005 | Finance | Separate fare from cancellation fees | Pending | - | - | Phase 08 |
| FR-FIN-006 | Finance | Record all financial movements in Financial Ledger | Pending | - | - | Phase 08 |
| FR-FIN-007 | Finance | Disallow direct edits on approved ledger entries | Pending | - | - | Phase 08 |
| FR-FIN-008 | Finance | Use documented reversal entries for corrections | Pending | - | - | Phase 08 |
| FR-FIN-009 | Finance | Link every ledger entry to trip/settlement/operation | Pending | - | - | Phase 08 |
| FR-FIN-010 | Finance | Support financial audit by Admin | Pending | - | - | Phase 08 / 10 |
| FR-SET-001 | Settle | Create weekly settlement cycle | Pending | - | - | Depends on OD-015 |
| FR-SET-002 | Settle | Aggregate completed trips in period | Pending | - | - | Phase 08 |
| FR-SET-003 | Settle | Calculate total trip fares | Pending | - | - | Phase 08 |
| FR-SET-004 | Settle | Calculate platform commission | Pending | - | - | Phase 08 |
| FR-SET-005 | Settle | Calculate cash vs electronic collections | Pending | - | - | Phase 08 |
| FR-SET-006 | Settle | Calculate net Captain payable or debt | Pending | - | - | Phase 08 |
| FR-SET-007 | Settle | Generate settlement statement per Captain | Pending | - | - | Phase 08 / 10 |
| FR-SET-008 | Settle | Support review before approval | Pending | - | - | Phase 08 / 10 |
| FR-SET-009 | Settle | Record approval and approver | Pending | - | - | Phase 08 / 10 |
| FR-SET-010 | Settle | Record payment proof upon payout | Pending | - | - | Phase 08 / 10 |
| FR-SET-011 | Settle | Prevent including same trip in multiple settlements | Pending | - | - | Phase 08 |
| FR-SET-012 | Settle | Support carrying forward debts & unpaid balances | Pending | - | - | Phase 08 |
| FR-REV-001 | Review | Customer can rate completed trip | Pending | - | - | Phase 07 / 09 |
| FR-REV-002 | Review | Optional comment on rating | Pending | - | - | Phase 07 / 09 |
| FR-REV-003 | Review | Link rating to trip, customer, captain | Pending | - | - | Phase 07 |
| FR-REV-004 | Review | Prevent duplicate rating for same trip | Pending | - | - | Phase 07 |
| FR-REV-005 | Review | Customer can submit complaint | Pending | - | - | Phase 07 / 09 |
| FR-REV-006 | Review | Admin can track complaints & update status | Pending | - | - | Phase 07 / 10 |
| FR-REV-007 | Review | Store complaint handling history & actions | Pending | - | - | Phase 07 / 10 |

## 2. Business Rules (BR)

| Rule ID | Summary | Status | Spec / Code Module | Test Case |
|---|---|---|---|---|
| BR-001 | Cannot create trip on inactive route | Implemented (Phase 08) | `pricing.service.ts` | `phase08-maps-pricing.e2e-spec.ts` |
| BR-002 | Price comes from approved route in system | Implemented (Phase 08) | `pricing.service.ts` | `phase08-maps-pricing.e2e-spec.ts` |
| BR-003 | Each route direction has independent price | Implemented (Phase 08) | `routes` (`originZoneId`, `destinationPointId`) | `phase08-maps-pricing.e2e-spec.ts` |
| BR-004 | Neither Customer nor Captain can edit trip price | Implemented (Phase 08) | `ValidateRoutePricingDto` (`forbidNonWhitelisted`) | `phase08-maps-pricing.e2e-spec.ts` |
| BR-005 | Approved price stored at order creation | Specified (Phase 02) | `phase-02-business-model-and-rules.md §2` | - |
| BR-006 | Base platform commission 10% on completed ride (CHG-003); Delivery configurable starting 10% of fare (CHG-005) | Specified (Phase 02) | `phase-02-business-model-and-rules.md §6` | - |
| BR-007 | Commission rate & amount stored as snapshot on trip | Specified (Phase 02) | `phase-02-business-model-and-rules.md §2, §6` | - |
| BR-008 | No normal commission on cancelled trips | Specified (Phase 02) | `phase-02-business-model-and-rules.md §6` | - |
| BR-009 | Captain cannot receive orders before approval | Specified (Phase 02) | `phase-02-business-model-and-rules.md §4` | - |
| BR-010 | Captain cannot execute conflicting concurrent order | Architected (Phase 05) | `database-architecture.md §2, §3` (`CaptainActiveAssignment`) | - |
| BR-011 | Prevent acceptance by more than one Captain | Architected (Phase 05) | `database-architecture.md §3` (`SELECT FOR UPDATE` + `CaptainActiveAssignment`) | - |
| BR-012 | Trip cannot be completed without valid state transitions | Specified (Phase 02) | `phase-02-business-model-and-rules.md §3` | - |
| BR-013 | Tracking stops after trip ends | Specified (Phase 02) | `phase-02-business-model-and-rules.md §3` | - |
| BR-014 | Every financial movement recorded auditably | Specified (Phase 02) | `phase-02-business-model-and-rules.md §6` | - |
| BR-015 | Trip cannot be included in more than one settlement | Specified (Phase 02) | `phase-02-business-model-and-rules.md §6` | - |
| BR-016 | Sensitive admin operations logged in Audit Log | Specified (Phase 02) | `phase-02-business-model-and-rules.md §7` | - |
| BR-017 | Separate Areas, ServicePoints, Routes for geographic expansion | Specified (Phase 02) | `phase-02-business-model-and-rules.md §2` | - |

## 3. Non-Functional Requirements (NFR)

| Req ID | Category | Summary | Status | Spec / Verification |
|---|---|---|---|---|
| NFR-PER-001 | Performance | Responsive UI | Architected (Phase 05) | `phase-05-system-architecture-and-technology-selection.md §2` / Phase 12 |
| NFR-PER-002 | Performance | Avoid heavy unnecessary API queries | Architected (Phase 05) | `database-architecture.md §3` / Phase 12 |
| NFR-PER-003 | Performance | Support gradual user growth | Architected (Phase 05) | `phase-05-system-architecture-and-technology-selection.md §1` / Phase 12 |
| NFR-PER-004 | Performance | Optimize GPS updates for data & battery | Architected (Phase 04/05) | `phase-04-maps-and-location-specification.md §9` / Phase 11, 12 |
| NFR-PER-005 | Performance | Heavy reports must not impact trip execution | Architected (Phase 05) | `database-architecture.md §3` / Phase 12 |
| NFR-SEC-001 | Security | HTTPS for all external communications | Architected (Phase 05) | `security-architecture.md §2` / Phase 12, 13 |
| NFR-SEC-002 | Security | Secure password hashing (where passwords used) | Architected (Phase 05) | `security-architecture.md §2` / Phase 07 |
| NFR-SEC-003 | Security | RBAC access control | Architected (Phase 05) | `security-architecture.md §2` / Phase 07, 12 |
| NFR-SEC-004 | Security | Protect API from unauthorized access | Architected (Phase 05) | `security-architecture.md §2`, `api-architecture.md §1` / Phase 07, 12 |
| NFR-SEC-005 | Security | Validate all incoming data | Architected (Phase 05) | `security-architecture.md §2` / Phase 07, 12 |
| NFR-SEC-006 | Security | Protect personal documents from public access | Architected (Phase 05) | `security-architecture.md §2` / Phase 07, 12 |
| NFR-SEC-007 | Security | Do not store sensitive payment data unnecessarily | Architected (Phase 05) | `security-architecture.md §1` / Phase 07, 12 |
| NFR-SEC-008 | Security | Log sensitive admin & financial operations | Architected (Phase 05) | `security-architecture.md §2` / Phase 07, 08 |
| NFR-SEC-009 | Security | Secure secrets & API keys management | Foundation Implemented (Phase 06) | `packages/config/src/index.ts`, `.env.*.example`, `.gitignore` / Verified via `config` tests |
| NFR-SEC-010 | Security | Rate limiting & login brute-force protection | Architected (Phase 05) | `security-architecture.md §2` / Phase 07, 12 |

## 4. Core Use Cases (UC)

| UC ID | Title | Status | Code Module | E2E Test |
|---|---|---|---|---|
| UC-001 | Customer Account Creation | Pending | - | - |
| UC-002 | Ride Request | Pending | - | - |
| UC-003 | Delivery Request (with CHG-004 state machine) | Pending | - | - |
| UC-004 | Order Acceptance by Captain | Pending | - | - |
| UC-005 | Weekly Settlement | Pending | - | - |
| UC-006 | Route & Price Management | Pending | - | - |
