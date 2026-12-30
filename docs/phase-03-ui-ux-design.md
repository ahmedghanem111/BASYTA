# Phase 03: UI/UX Design Specification

**Project:** بسيطة / BASYTA – Local Mobility & Delivery Platform  
**SRS Version:** v1.2 (Controlled)  
**Phase:** Phase 03 – UI/UX Design  
**Status:** Draft for Owner Approval

---

## 1. Brand Identity & Design Tokens (`CHG-001`)

### 1.1 Visual Direction
- **Name:** بسيطة (Arabic) / BASYTA (English).
- **Theme:** Warm, colorful Egyptian rural-inspired identity featuring local motorcycle/tricycle iconography, clear village landmark cues, and friendly, accessible typography.
- **Unresolved Decisions Policy:** Dynamic policy values (e.g., cancellation fee split, max due balance limit, OTP TTL) are rendered dynamically from Backend/Admin Settings—never hardcoded in UI copy.

### 1.2 Shared Color Design Tokens
All three applications (Customer Android, Captain Android, Admin Web) consume a single shared token definition:

| Token Name | Hex | Role & Usage |
|---|---|---|
| `color.brand.navy` | `#123653` | Primary brand, headings, Dashboard Sidebar, text on bright action buttons |
| `color.brand.turquoise` | `#08B9B5` | Primary buttons/CTAs, Ride Service (`RIDE`) accent |
| `color.brand.orange` | `#FFA91F` | Delivery Service (`DELIVERY`) accent, highlighted badges |
| `color.brand.green` | `#22B66B` | Success, Accept order, Captain Available status |
| `color.accent.golden` | `#F4A340` | Secondary warm highlight, ratings/stars |
| `color.accent.coral` | `#EF5949` | Reject order, Cancel, Errors, Suspended/Unavailable status |
| `color.accent.purple` | `#7955C7` | Secondary/Admin analytical accent |
| `color.neutral.background` | `#F7F9FC` | App & Dashboard page backgrounds |
| `color.neutral.surface` | `#FFFFFF` | Cards, bottom sheets, modals, table surfaces |
| `color.text.primary` | `#263746` | Primary body text & titles on light surfaces |
| `color.text.secondary` | `#8493A2` | Captions, hints, secondary metadata (never for small critical text) |

### 1.3 Accessibility & Contrast Rules
1. **High-Contrast Button Text:** Always use `color.brand.navy` (`#123653`) text/icons on `turquoise` (`#08B9B5`), `orange` (`#FFA91F`), and `green` (`#22B66B`) backgrounds.
2. **No Color-Only Status:** Every status badge (order state, captain approval, settlement status) MUST pair color with a localized text label and an icon.
3. **Minimum Touch Targets:** `48x48dp` on Android for all interactive buttons and toggles.

---

## 2. Bilingual (AR/EN) & Bidirectional (RTL/LTR) Rules (`§7.5`)

- **Zero Hardcoded Strings:** Every label, error, button, and placeholder uses i18n keys (`ar`, `en`).
- **Logical Layout:** Use `marginStart`/`marginEnd`, `paddingStart`/`paddingEnd`, and `flexDirection` adapting automatically to RTL (Arabic default) and LTR (English).
- **Icon Mirroring:** Directional navigation icons (back arrows, chevrons, next/prev) mirror in RTL; semantic icons (map pin, phone, motorcycle, checkmark, clock) do NOT mirror.
- **Typography:** Arabic-friendly sans-serif (e.g., `Cairo` / `Tajawal`) paired with `Inter` / `Roboto` for English & tabular numerals (`fontVariant: ['tabular-nums']` for prices, OTPs, and timers).

---

## 3. Customer Mobile Application (Android) — Independent Design

### 3.1 Screen Inventory & User Flows
1. **Splash & Language Selection (`C-01`)**: BASYTA logo, Arabic/English switcher, automatic session check.
2. **Phone Auth & OTP (`C-02`, `UC-001`)**: Phone input (`+20`), 4/6-digit OTP verification with resend countdown, and "Account Recovery / Contact Support" link (`FR-AUTH-004`).
3. **Home Screen (`C-03`)**:
   - Top bar: Menu/Profile, Notifications bell, Active Zone badge.
   - Due Balance Alert Banner (if `customer_due_balance > 0`, showing exact amount; if blocked by `max_customer_due_limit`, disables order creation with "Settle Due Balance" info).
   - Two prominent service cards: **مشاوير / Ride** (Turquoise `#08B9B5`) & **توصيل / Delivery** (Orange `#FFA91F`).
   - Quick access to active order banner (if any) & recent destinations.
4. **Ride Request Flow (`C-04`..`C-07`, `UC-002`)**:
   - **Pickup Selection (`C-04`)**: Interactive map + "Locate Me" GPS button. Live zone validation indicator; if outside active zones, shows clear out-of-area error.
   - **Destination & Price Preview (`C-05`)**: Searchable list of approved `ServicePoint`s valid from the resolved origin zone, showing **fixed directional price** (`BR-002`, `BR-003`).
   - **Order Confirmation (`C-06`)**: Route line on map (`FR-MAP-007`), fixed fare, Cash payment badge (+ due balance addition if any), cancellation policy summary, and Turquoise "Confirm Ride" CTA.
   - **Searching & Live Tracking (`C-07`)**: 90s searching animation with Cancel button → once `ACCEPTED`, shows Captain card (name, photo, vehicle, rating, call button) + live Captain marker + last-updated timestamp (`FR-MAP-015`).
5. **Delivery Request Flow (`C-08`..`C-10`, `UC-003`, `CHG-004`)**:
   - **Pickup & Dropoff (`C-08`)**: Map pickup (zone-checked) + approved `ServicePoint` dropoff.
   - **Shipment & Payer Details (`C-09`)**: Sender name/phone (pre-filled option), Receiver name/phone, free-text shipment description (packages or store/restaurant items per `OD-004`), Payer toggle (`SENDER` vs `RECEIVER` per `OD-018`).
   - **Delivery Tracking (`C-10`)**: Stepper showing Delivery State Machine (`ACCEPTED` → `CAPTAIN_GOING_TO_PICKUP` → `PACKAGE_PICKED_UP` → `IN_DELIVERY` → `DELIVERED`), plus Receiver 4-digit OTP status indicator.
6. **Cancellation Modal (`C-11`, `FR-CAN-001`)**:
   - Displays whether cancellation is **Free** or exact **Fixed Fee** (e.g. when Captain is in `CAPTAIN_ARRIVING` / `CAPTAIN_GOING_TO_PICKUP`) *before* user confirms, plus reason selector.
7. **Post-Trip Rating & Complaint (`C-12`, `FR-REV-001..005`)**: 1–5 Golden stars (`#F4A340`), optional comment, and "Report Issue / Complaint" link.
8. **Order History, Profile & Notifications (`C-13`..`C-15`)**: Past Ride/Delivery tabs, detailed receipt (fare snapshot, due balance, status), editable profile, due balance history, and notifications log.

---

## 4. Captain Mobile Application (Android) — Independent Design

### 4.1 Screen Inventory & User Flows
1. **Splash & Language Selection (`K-01`)**: BASYTA Captain branding, AR/EN switch.
2. **Phone Auth & OTP (`K-02`)**: Phone + OTP login/registration.
3. **Captain Onboarding & Approval Status (`K-03`, `FR-CAP-001..004`)**:
   - Registration form: Personal info, Vehicle type (`MOTORCYCLE` / `TRICYCLE`), Document upload slots (National ID front/back, Driver License, Vehicle License, Personal Photo, optional Criminal Record per `OD-019`).
   - Status screens for `PENDING`, `UNDER_REVIEW`, `REJECTED` (with Admin reason & resubmit), and `SUSPENDED`.
4. **Captain Home Dashboard (`K-04`, `FR-CAP-006`)**:
   - Prominent Availability Toggle: **متاح / Available** (Green `#22B66B`) vs **غير متاح / Unavailable** (Coral `#EF5949`). Disabled if not `APPROVED`.
   - Current Service Area indicator, today's completed trips count, cash collected, and net balance summary.
5. **Incoming Order Request (`K-05`, `UC-004`)**:
   - Full-screen / high-priority bottom sheet with **90-second countdown ring**, Service Type badge (Ride Turquoise / Delivery Orange), Origin Zone/Pickup & Destination, Fixed Fare, Payer (for Delivery), **Accept** (Green `#22B66B`) and **Reject** (Coral `#EF5949`).
6. **Active Ride Execution (`K-06`)**:
   - Step-by-step action bar: `Start Arriving` (`CAPTAIN_ARRIVING`) → `Start Ride` (`IN_PROGRESS`) → `Complete Ride` (`COMPLETED`) + Cash collection confirmation (showing fare + any customer due balance).
   - Map navigation shortcut + Call Customer button + Cancel request option (per policy).
7. **Active Delivery Execution (`K-07`, `CHG-004`, `OD-005`)**:
   - Step-by-step action bar: `Go to Pickup` (`CAPTAIN_GOING_TO_PICKUP`) → `Confirm Package Picked Up` (`PACKAGE_PICKED_UP`, prompts cash collection if `SENDER` pays) → `Start Delivery` (`IN_DELIVERY`) → `Verify Delivery` (`DELIVERED` modal: **4-digit Receiver OTP input** with remaining attempts & resend button + optional photo upload + cash collection confirmation if `RECEIVER` pays).
8. **Trip History & Financial Statements (`K-08`..`K-09`, `FR-CAP-009..010`)**:
   - Order history list (Ride & Delivery).
   - Financial Ledger summary (cash collected, platform commissions, net payable/receivable) & Weekly Settlements list (`DRAFT`..`PAID`/`PARTIALLY_PAID`) with payment proof view.

---

## 5. Admin Web Dashboard (React) — Independent Design

### 5.1 Layout & Navigation Shell
- **Sidebar (`#123653` Navy):** Collapsible, RTL/LTR aware, grouped navigation matching SRS `§4.14` + Audit Log.
- **Top Bar:** Global search, Language toggle (AR/EN), Admin role badge (RBAC), Notifications.
- **Content Area (`#F7F9FC`):** White cards (`#FFFFFF`), consistent data tables with pagination, filters, and export actions.

### 5.2 Dashboard Modules (`§4.14`)
1. **Dashboard Overview (`A-01`)**: KPI cards (Total/Active/Completed/Cancelled trips, Customers, Approved & Available Captains, Total Revenue & Commissions, Pending Settlements) + charts.
2. **Users Management (`A-02`)**: Customer table, profile drawer, `customer_due_balance` & manual clearance action (creates ledger entry + audit log), trip history, Suspend/Activate.
3. **Captains Management (`A-03`)**: Captain queue by approval state, secure Document Viewer, Approve/Reject (with reason)/Suspend actions, Captain trips & financial statement.
4. **Geographic Management (`A-04`)**: Service Areas CRUD, Interactive Map editor for `ServiceZone` polygons/radii and `ServicePoint` pins, active/inactive toggles.
5. **Routes & Pricing (`A-05`, `UC-006`)**: Matrix/table of directional routes (`Origin → Destination`, `RIDE` vs `DELIVERY`), fixed price editor, active toggle, price change history (preserving past trip snapshots).
6. **Trips & Deliveries Management (`A-06`)**: Live & historical orders table, Ride vs Delivery state badges, detail drawer (timeline, GPS last update, POD status), exceptional cancellation review.
7. **Financial Management (`A-07`, `UC-005`)**:
   - Immutable Financial Ledger table + Reversal Entry modal (requires reason, logged in AuditLog).
   - Weekly Settlements generator (Thu 23:59 cycle), Review & Approve workflow, Payout & Payment Proof upload (`PAID` / `PARTIALLY_PAID`), Debt carry-forward tracking.
8. **Support & Complaints (`A-08`)**: Ticket queue, linked order summary, status transitions (`OPEN` → `IN_REVIEW` → `RESOLVED` → `CLOSED`), action history timeline.
9. **Reports & Settings (`A-09`..`A-10`)**:
   - Operational, Customer, Captain, and Financial reports (`§12`).
   - Dynamic Settings form: Delivery commission %, Cancellation fee & Captain/Platform split ratio, Max customer due limit, POD OTP TTL/max attempts/cooldown, Dispatch timeout (90s), GPS retention days (90d), Audit Log viewer.

---

## 6. Mandatory UI States Matrix (All 3 Applications)

| State | Customer App (Android) | Captain App (Android) | Admin Dashboard (Web) |
|---|---|---|---|
| **Loading** | Skeleton cards for routes/history; spinner on CTA during API call (prevents double-tap) | Skeleton dashboard & earnings; disabled toggle/Accept button while locking order | Table/chart skeletons; button loading spinners on mutations |
| **Empty** | Friendly rural-themed illustration + clear CTA (e.g., "No trips yet — Book your first ride") | Empty state for "No orders in your area yet" / "No settlements yet" | Clean empty table state with "Clear filters" or "+ Add new" CTA |
| **Error** | Localized inline/toast error (e.g., `OUT_OF_SERVICE_AREA`, `MAX_DUE_EXCEEDED`, `INVALID_OTP`) with Retry button | Localized error banner/dialog (e.g., "Order already taken by another Captain", "Invalid POD OTP — X attempts left") | Form validation errors + API error toast with actionable message |
| **Offline / Reconnecting** | Top persistent Coral/Golden banner ("No internet connection — Reconnecting"); Live map shows last known Captain location + timestamp (`FR-MAP-016`) | Persistent Offline banner; queues/retries location updates on reconnect (`FR-GPS-007`); warns before losing active tracking | Top connection lost banner; disables destructive mutations until reconnected |
| **Permission Denied** | Clear modal explaining *why* GPS is needed (`§7.7`) with "Open App Settings" button + manual pin fallback where applicable | Blocking banner for Foreground/Background Location or Notifications permission (cannot go `AVAILABLE` without GPS) with "Open Settings" CTA | RBAC "Access Denied (403)" view for unauthorized Admin routes (`NFR-SEC-003`) |
