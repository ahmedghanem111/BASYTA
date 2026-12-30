# Phase 02: Business Model & Rules Specification

**Project:** بسيطة / BASYTA – Local Mobility & Delivery Platform  
**SRS Version:** v1.2 (Controlled)  
**Phase:** Phase 02 – Business Model & Rules  
**Status:** Draft for Owner Approval

---

## 1. Service Models & Scope

### 1.1 Ride Service (خدمة المشاوير)
- **Purpose:** Transporting a passenger from a pickup location within an approved service zone to an approved destination `ServicePoint`.
- **Vehicle Types (v1 - `OD-019`):** `MOTORCYCLE` (موتوسيكل), `TRICYCLE` (تروسيكل). Extensible table for future vehicle types.
- **Pricing:** Fixed directional fare defined per `(origin_zone_or_point, destination_point, service_type='RIDE')`. Never calculated from GPS distance (`FR-MAP-009`, `BR-002`).

### 1.2 Delivery Service (خدمة التوصيل)
- **Purpose (`OD-004`):** Point-to-point delivery of packages AND store/restaurant orders using a **free-text shipment description** (no product catalogs, menus, or merchant apps in v1 per SRS `§2.3`).
- **Required Fields:** Sender name & phone, Receiver name & phone, Pickup location (within approved service zone), Dropoff location (approved `ServicePoint`), Shipment description, Payer selection (`SENDER` or `RECEIVER` per `OD-018`).
- **Pricing:** Fixed directional delivery fare defined per `(origin_zone_or_point, destination_point, service_type='DELIVERY')`.
- **Proof of Delivery (`OD-005`):** 4-digit OTP sent to Receiver (mandatory to transition to `DELIVERED`), plus optional photo capture by Captain:
  - **Expiration & Attempts:** OTP has a configurable expiration TTL (e.g., 15 minutes from arrival/delivery attempt) and a configurable maximum verification attempts limit (e.g., 5 attempts) before temporary lockout.
  - **Controlled Resend:** Resend is rate-limited with a cooldown timer (e.g., 60 seconds) and max resend cap per order.
  - **Backend Authority:** The order MUST NOT transition to `DELIVERED` until the Backend validates the OTP against the stored hash/value and confirms it is active and unexpired.

---

## 2. Hybrid Map & Zone-Based Pricing Rules (`OD-020`, `BR-001`..`BR-005`, `BR-017`)

1. **Geographic Hierarchy:**
   - `ServiceArea` (e.g., Village / District) → contains `ServiceZone` (sub-areas/polygons or center+radius managed by Admin) and `ServicePoint` (approved landmarks/destinations).
2. **Pickup Resolution:**
   - Customer freely places a pickup pin on the map (or uses GPS).
   - Backend checks which active `ServiceZone` contains the coordinates.
   - **Out-of-Zone Rejection:** If coordinates fall outside all active `ServiceZone`s, order creation is blocked with a clear localized error (`OUT_OF_SERVICE_AREA`).
3. **Destination & Route Validation:**
   - After resolving the origin zone/point, Customer selects an approved destination `ServicePoint`.
   - Backend looks up an active `Route` matching `(origin, destination, service_type)`.
   - If no active route exists (`BR-001`, `FR-MAP-011`), order creation is rejected.
4. **Directional Independence (`BR-003`):**
   - Route `A → B` and Route `B → A` are separate records with independent prices.
5. **Price & Commission Immutability (`FR-TRIP-012`, `FR-TRIP-013`, `BR-004`, `BR-005`, `BR-007`):**
   - Neither Customer nor Captain can edit the price.
   - Approved `fare_amount`, `commission_rate`, and `commission_amount` are snapshotted onto the order at creation time. Future Admin price changes only affect new orders.

---

## 3. Order Lifecycle State Machines

### 3.1 Ride State Machine (`§4.6.1`, `BR-012`)

| State | Allowed Next States | Actor(s) | Key Side Effects & Guards |
|---|---|---|---|
| `REQUESTED` | `SEARCHING_FOR_CAPTAIN`, `CANCELLED` | System / Customer | Order created, price & commission snapshotted |
| `SEARCHING_FOR_CAPTAIN` | `ACCEPTED`, `CANCELLED`, `EXPIRED` | System / Captain / Customer | Broadcast to eligible Captains; expires after 90s (`OD-014`) |
| `ACCEPTED` | `CAPTAIN_ARRIVING`, `CANCELLED` | Captain / Customer / Admin | Atomic lock prevents >1 Captain (`BR-011`); GPS tracking starts (`FR-GPS-002`); Free cancellation if Captain hasn't moved |
| `CAPTAIN_ARRIVING` | `IN_PROGRESS`, `CANCELLED` | Captain / Customer / Admin | Captain is en route to pickup; cancellation fee applies (`OD-002`) |
| `IN_PROGRESS` | `COMPLETED`, `CANCELLED` | Captain / Admin | Passenger picked up; Customer cancellation blocked (Admin exceptional termination only) |
| `COMPLETED` | *(Terminal)* | Captain | GPS tracking stops (`BR-013`); Financial Ledger entries posted; eligible for rating & weekly settlement |
| `CANCELLED` | *(Terminal)* | Customer / Captain / Admin | GPS tracking stops; cancellation record & fee ledger entry (if applicable) created |
| `EXPIRED` | *(Terminal)* | System | No Captain accepted within 90s timeout |

### 3.2 Delivery State Machine (`CHG-004`, `OD-005`)

| State | Allowed Next States | Actor(s) | Key Side Effects & Guards |
|---|---|---|---|
| `REQUESTED` | `SEARCHING_FOR_CAPTAIN`, `CANCELLED` | System / Customer | Order created with sender/receiver details, payer (`SENDER`/`RECEIVER`), price & commission snapshotted |
| `SEARCHING_FOR_CAPTAIN` | `ACCEPTED`, `CANCELLED`, `EXPIRED` | System / Captain / Customer | Broadcast to eligible Captains; expires after 90s |
| `ACCEPTED` | `CAPTAIN_GOING_TO_PICKUP`, `CANCELLED` | Captain / Customer / Admin | Atomic lock (`BR-011`); GPS tracking starts; Free cancellation before Captain starts moving |
| `CAPTAIN_GOING_TO_PICKUP` | `PACKAGE_PICKED_UP`, `CANCELLED` | Captain / Customer / Admin | Captain moving to pickup; cancellation fee applies (`OD-002`) |
| `PACKAGE_PICKED_UP` | `IN_DELIVERY`, `CANCELLED` | Captain / Admin | Package collected (if `SENDER` pays, cash collected here); system generates/sends 4-digit POD OTP to Receiver (`OD-005`) |
| `IN_DELIVERY` | `DELIVERED`, `CANCELLED` | Captain / Admin | En route to dropoff; Customer cancellation blocked (Admin exceptional termination only) |
| `DELIVERED` | *(Terminal)* | Captain | Requires Backend-verified **4-digit Receiver OTP** (unexpired, within attempt limit) + optional photo (`OD-005`); if `RECEIVER` pays, cash collected; GPS tracking stops; Financial Ledger entries posted |
| `CANCELLED` | *(Terminal)* | Customer / Captain / Admin | GPS tracking stops; cancellation record & fee ledger entry (if applicable) created |
| `EXPIRED` | *(Terminal)* | System | No Captain accepted within 90s timeout |

---

## 4. Captain Eligibility, Dispatch & Concurrency (`FR-CAP-004..008`, `BR-009..011`, `OD-014`, `OD-019`)

1. **Onboarding & Approval:**
   - States: `PENDING` → `UNDER_REVIEW` → `APPROVED` | `REJECTED` | `SUSPENDED`.
   - Required Documents (`OD-019`): National ID (front & back), Driver's License, Vehicle License, Personal Photo, and optional/configurable Criminal Record Check (فيش جنائي) per Admin policy.
   - Only `APPROVED` Captains can toggle availability to `AVAILABLE` and receive orders (`BR-009`).
2. **Dispatch Rules (`OD-014`):**
   - Eligible Captains: `status = APPROVED`, `availability = AVAILABLE`, `active_area = order.area`, and **0 active orders** (`BR-010`).
   - Total acceptance timeout: **90 seconds** before transitioning to `EXPIRED`.
   - Atomic acceptance lock (`UPDATE ... WHERE status = 'SEARCHING_FOR_CAPTAIN'`) guarantees only one Captain can accept (`FR-TRIP-009`, `BR-011`).

---

## 5. Cancellation Policy & Customer Due Balance (`FR-CAN-001..009`, `OD-002`)

1. **Fee Trigger Rules & Idempotency:**
   - **Free:** In `REQUESTED`, `SEARCHING_FOR_CAPTAIN`, and `ACCEPTED` (while Captain has NOT transitioned to `CAPTAIN_ARRIVING` / `CAPTAIN_GOING_TO_PICKUP`).
   - **Fixed Configurable Fee:** Once Captain is in `CAPTAIN_ARRIVING` or `CAPTAIN_GOING_TO_PICKUP`, cancelling incurs a fixed fee configured in Admin Settings.
   - **In-Transit (`IN_PROGRESS`, `PACKAGE_PICKED_UP`, `IN_DELIVERY`):** Standard cancellation disabled; requires Admin exceptional intervention & review (`FR-CAN-008`).
   - **Strict Idempotency:** Cancellation fee creation is protected by an atomic order state check (`status != 'CANCELLED'`) and a unique constraint / idempotency key per `(order_id, cancellation_id)` so duplicate API calls or concurrent status updates can NEVER charge or record the fee twice.
2. **Transparency & Accounting:**
   - System MUST display the exact cancellation fee to the Customer **before** confirming cancellation.
   - Cancellation fees are recorded as **independent `LedgerEntry` records**, strictly separated from normal ride/delivery commissions (`FR-CAN-007`, `FR-FIN-005`).
   - Captain vs Platform split ratio for cancellation fees is a **configurable Admin setting** (no hardcoded 80/20).
3. **Cash-Mode Due Balance Collection & Limit Enforcement:**
   - Because v1 launches Cash-only (`OD-018`), an unpaid cancellation fee is recorded as `customer_due_balance` on the Customer profile.
   - **Max Limit Enforcement:** If `customer_due_balance >= max_customer_due_limit` (configurable in Admin Settings), the Customer is **blocked from creating new orders** with a clear message showing the due amount.
   - **Collection & Separate Settlement:** Due balance can be collected on the Customer's next order (added to the cash collected by Captain and settled via Ledger), OR settled separately via Admin/support manual cash clearance (or via electronic payment once `PaymentGateway` is activated in the future).

---

## 6. Financial Engine, Commissions & Settlements (`FR-FIN-*`, `FR-SET-*`, `BR-006..008`, `BR-014..015`)

1. **Commission Policy (`CHG-003`, `OD-017`):**
   - **Rides:** Fixed `10%` of completed ride fare (`BR-006`).
   - **Delivery:** Configurable in Admin Settings, **starting at `10%` of the delivery fare only** (never calculated on the value of goods/products).
   - **Cancelled Orders:** Normal commission is `0` (`FR-FIN-004`, `BR-008`).
2. **Immutable Financial Ledger (`FR-FIN-006`..`009`, `§6.1`):**
   - All monetary values use fixed-point decimal (`DECIMAL(12,2)`) with currency code (default `EGP`).
   - Every movement (ride fare, commission, cash collection, cancellation fee, settlement payout) creates an immutable `LedgerEntry` linked to its source entity (`Trip`, `Cancellation`, `Settlement`) and idempotency key.
   - Corrections are ONLY allowed via documented **reversal entries** (`FR-FIN-008`), never direct `UPDATE`/`DELETE`.
3. **Cash Flow & Delivery Settlement in v1 (`OD-018`):**
   - **Rides:** Captain collects `100%` of the cash fare (plus any `customer_due_balance` if applicable) from the Customer upon `COMPLETED`.
   - **Delivery (`SENDER` vs `RECEIVER`):**
     - If `payer = SENDER`: Captain collects `100%` of the cash delivery fare from the Sender at `PACKAGE_PICKED_UP`.
     - If `payer = RECEIVER`: Captain collects `100%` of the cash delivery fare from the Receiver at `DELIVERED`.
   - **Ledger Posting (Upon `COMPLETED` / `DELIVERED`):**
     - System records `CASH_COLLECTED` = `delivery_fare` (or `ride_fare`) on Captain's ledger.
     - System debits Platform's commission (`commission_amount`) from Captain's ledger as an amount owed to the Platform.
     - Captain's net earnings (`fare - commission_amount`) and net payable/receivable balance are aggregated into the Weekly Settlement (`FR-SET-005`, `FR-SET-006`).
   - `PaymentGateway` interface is defined for future electronic payments without activating a live gateway in v1.
4. **Weekly Settlements (`FR-SET-001`..`012`, `OD-015`):**
   - **Schedule:** Weekly cycle closes every **Thursday at 23:59**, with Admin review and approval within **24 hours**.
   - **Lifecycle:** `DRAFT` → `CALCULATED` → `REVIEWED` → `APPROVED` → `PAID` | `PARTIALLY_PAID`.
   - **Integrity:** Each completed order can belong to **at most one** `SettlementItem` (`BR-015`, `FR-SET-011`). Unpaid balances/debts carry forward to the next cycle (`FR-SET-012`).

---

## 7. Reviews, Complaints & Audit (`FR-REV-*`, `BR-016`)

- **Reviews:** One rating (1–5) + optional comment per completed Ride/Delivery (`FR-REV-004`).
- **Complaints:** Linked to a specific order; Admin tracks status (`OPEN`, `IN_REVIEW`, `RESOLVED`, `CLOSED`) with full action history (`FR-REV-007`).
- **Audit Log (`BR-016`):** Every sensitive Admin or financial action (Captain approval/suspension, route/price edit, settlement approval, ledger reversal, settings change, user suspension) is recorded in `AuditLog` with actor, timestamp, and before/after values.
