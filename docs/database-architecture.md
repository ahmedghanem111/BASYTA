# Database Architecture (PostgreSQL + PostGIS)

**Project:** بسيطة / BASYTA  
**Phase:** Phase 05 – System Architecture & Technology Selection  
**Note:** Conceptual & logical schema specification only (no DDL/migrations executed in Phase 05).

---

## 1. Entity-Relationship Diagram (ERD)

```mermaid
erDiagram
    User ||--o| CustomerProfile : has
    User ||--o| CaptainProfile : has
    User ||--o{ Notification : receives
    User ||--o{ AuditLog : performs
    AdminRole ||--o{ AdminPermission : grants
    User }o--o| AdminRole : assigned

    CaptainProfile ||--o{ CaptainDocument : uploads
    CaptainProfile ||--o| CaptainActiveAssignment : holds_at_most_one
    ServiceArea ||--o{ ServiceZone : contains
    ServiceArea ||--o{ ServicePoint : contains
    ServiceZone ||--o{ ServicePoint : groups
    ServiceZone ||--o{ Route : origin_zone
    ServicePoint ||--o{ Route : destination_point

    CustomerProfile ||--o{ RideOrder : books
    CaptainProfile ||--o{ RideOrder : fulfills
    Route ||--o{ RideOrder : prices

    CustomerProfile ||--o{ DeliveryOrder : books
    CaptainProfile ||--o{ DeliveryOrder : fulfills
    Route ||--o{ DeliveryOrder : prices

    RideOrder ||--o{ OrderStatusHistory : tracks
    DeliveryOrder ||--o{ OrderStatusHistory : tracks
    RideOrder ||--o{ LocationUpdate : logs
    DeliveryOrder ||--o{ LocationUpdate : logs
    RideOrder ||--o| Cancellation : may_have
    DeliveryOrder ||--o| Cancellation : may_have
    RideOrder ||--o| Review : may_have
    DeliveryOrder ||--o| Review : may_have
    RideOrder ||--o{ Complaint : may_have
    DeliveryOrder ||--o{ Complaint : may_have

    LedgerEntry }o--o| CaptainProfile : affects
    LedgerEntry }o--o| CustomerProfile : affects
    Settlement ||--o{ SettlementItem : includes
    CaptainProfile ||--o{ Settlement : receives
    SettlementItem }o--o| RideOrder : settles
    SettlementItem }o--o| DeliveryOrder : settles
```

---

## 2. Core Entities & Separation Rules

1. **Identity & Profiles:**
   - `User`: `id (UUID)`, `phone (unique)`, `email (nullable, Admin)`, `password_hash (Admin only)`, `role` (`CUSTOMER` | `CAPTAIN` | `ADMIN`), `admin_role_id`, `status` (`ACTIVE` | `SUSPENDED`), `preferred_lang` (`ar` | `en`), `created_at`.
   - `CustomerProfile`: `user_id (PK/FK)`, `full_name`, `customer_due_balance DECIMAL(12,2) DEFAULT 0.00`, `rating_avg`.
   - `CaptainProfile`: `user_id (PK/FK)`, `full_name`, `vehicle_type` (`MOTORCYCLE` | `TRICYCLE`), `approval_status` (`PENDING` | `UNDER_REVIEW` | `APPROVED` | `REJECTED` | `SUSPENDED`), `rejection_reason`, `availability` (`AVAILABLE` | `UNAVAILABLE`), `active_area_id`, `rating_avg`.
   - `CaptainDocument`: `id`, `captain_id`, `doc_type` (`NATIONAL_ID_FRONT`, `NATIONAL_ID_BACK`, `DRIVER_LICENSE`, `VEHICLE_LICENSE`, `PERSONAL_PHOTO`, `CRIMINAL_RECORD`), `storage_key` (private bucket), `verification_status`.
   - `CaptainActiveAssignment` *(Central Concurrency Lock)*: `captain_id (PK / UNIQUE FK -> CaptainProfile)`, `order_type` (`RIDE` | `DELIVERY`), `order_id (UUID)`, `assigned_at (TIMESTAMPTZ)`. Guarantees at most **one** active order per Captain across both `RideOrder` and `DeliveryOrder` at the DB constraint level.

2. **Geographic & Pricing Entities:**
   - `ServiceArea`: `id`, `name_ar`, `name_en`, `center_lat`, `center_lng`, `currency DEFAULT 'EGP'`, `is_active`.
   - `ServiceZone`: `id`, `area_id`, `name_ar`, `name_en`, `boundary GEOMETRY(Polygon, 4326)` (or center+radius), `priority INT`, `area_sq_meters DOUBLE PRECISION` (computed), `is_active`.
   - `ServicePoint`: `id`, `area_id`, `zone_id`, `name_ar`, `name_en`, `location GEOMETRY(Point, 4326)`, `is_active`.
   - `Route`: `id`, `area_id`, `origin_zone_id`, `destination_point_id`, `service_type` (`RIDE` | `DELIVERY`), `fare_amount DECIMAL(12,2)`, `admin_route_geometry JSONB` (Admin-authored only per `OD-023`), `is_active`. Unique index on `(origin_zone_id, destination_point_id, service_type)`.

3. **Separated Order Tables (`CHG-004`):**
   - `RideOrder`: `id`, `order_number (unique)`, `customer_id`, `captain_id (nullable)`, `route_id`, `pickup_location GEOMETRY(Point,4326)`, `pickup_zone_id`, `destination_point_id`, `status` (Ride State Machine enum), `fare_amount DECIMAL(12,2)`, `commission_rate DECIMAL(5,2)`, `commission_amount DECIMAL(12,2)`, `due_balance_applied DECIMAL(12,2)`, `payment_method` (`CASH`), `payment_status`, `last_location GEOMETRY(Point,4326)`, `last_location_at`, `expires_at`, `accepted_at`, `completed_at`, `created_at`.
   - `DeliveryOrder`: `id`, `order_number (unique)`, `customer_id`, `captain_id (nullable)`, `route_id`, `pickup_location`, `pickup_zone_id`, `destination_point_id`, `sender_name`, `sender_phone`, `receiver_name`, `receiver_phone`, `shipment_description`, `payer` (`SENDER` | `RECEIVER`), `status` (Delivery State Machine enum), `fare_amount DECIMAL(12,2)`, `commission_rate DECIMAL(5,2)`, `commission_amount DECIMAL(12,2)`, `due_balance_applied DECIMAL(12,2)`, `pod_otp_hash`, `pod_otp_expires_at`, `pod_otp_attempts`, `pod_otp_resend_count`, `pod_photo_key`, `payment_method`, `payment_status`, `last_location`, `last_location_at`, `expires_at`, `accepted_at`, `delivered_at`, `created_at`.
   - `OrderStatusHistory`: `id`, `order_type` (`RIDE` | `DELIVERY`), `order_id`, `from_status`, `to_status`, `changed_by_user_id`, `actor_role`, `notes`, `created_at`.

4. **Tracking, Cancellations, Financial Ledger & Settlements:**
   - `LocationUpdate`: `id (BIGINT)`, `order_type`, `order_id`, `captain_id`, `location GEOMETRY(Point,4326)`, `accuracy_meters`, `speed_mps`, `heading`, `recorded_at`, `created_at`. *(Purged/anonymized after 90 days per `OD-013`.)*
   - `Cancellation`: `id`, `order_type`, `order_id`, `cancelled_by_user_id`, `cancelled_by_role`, `status_at_cancel`, `reason`, `fee_amount DECIMAL(12,2)`, `captain_share DECIMAL(12,2)`, `platform_share DECIMAL(12,2)`, `idempotency_key (unique)`, `created_at`. Unique constraint on `(order_type, order_id)`.
   - `LedgerEntry` *(Append-Only / Immutable)*: `id`, `entry_type` (`RIDE_CASH_COLLECTED`, `DELIVERY_CASH_COLLECTED`, `PLATFORM_COMMISSION`, `CANCELLATION_FEE_DUE`, `CANCELLATION_CAPTAIN_SHARE`, `DUE_BALANCE_COLLECTED`, `DUE_BALANCE_CLEARED`, `SETTLEMENT_PAYOUT`, `REVERSAL`), `account_owner_type` (`PLATFORM`, `CAPTAIN`, `CUSTOMER`), `account_owner_id`, `direction` (`DEBIT` | `CREDIT`), `amount DECIMAL(12,2)`, `currency`, `reference_type`, `reference_id`, `reversal_of_entry_id (nullable)`, `idempotency_key (unique)`, `created_by`, `created_at`.
   - `Settlement`: `id`, `settlement_number`, `captain_id`, `period_start`, `period_end`, `total_fares DECIMAL(12,2)`, `total_commissions DECIMAL(12,2)`, `total_cash_collected DECIMAL(12,2)`, `previous_balance_carried DECIMAL(12,2)`, `net_amount DECIMAL(12,2)`, `paid_amount DECIMAL(12,2)`, `remaining_balance DECIMAL(12,2)`, `status` (`DRAFT` | `CALCULATED` | `REVIEWED` | `APPROVED` | `PAID` | `PARTIALLY_PAID`), `payment_proof_key`, `approved_by`, `approved_at`, `created_at`.
   - `SettlementItem`: `id`, `settlement_id`, `order_type`, `order_id`, `fare_amount`, `commission_amount`, `cash_collected`, `net_captain_amount`. **Unique constraint on `(order_type, order_id)`** enforces `BR-015` / `FR-SET-011`.

5. **Engagement, Governance & Notifications:**
   - `Notification`, `Review` (unique `(order_type, order_id)`), `Complaint`, `AdminRole`, `AdminPermission`, `AuditLog` (append-only).

---

## 3. Indexing, Transactions & Concurrency Strategy

1. **Spatial & Lookup Indexes:**
   - `GIST` index on `ServiceZone.boundary` and `ServicePoint.location` for fast `ST_Contains` / `OD-021` area sorting.
   - Composite index on `RideOrder(status, pickup_zone_id, created_at)` and `DeliveryOrder(status, pickup_zone_id, created_at)` for dispatch.
   - `PRIMARY KEY / UNIQUE(captain_id)` on `CaptainActiveAssignment` plus unique index on `(order_type, order_id)` to guarantee strictly **1 active order per Captain** across both Ride and Delivery (`OD-014`, `BR-010`, `BR-011`).
   - Index on `LocationUpdate(order_type, order_id, recorded_at DESC)` and `LocationUpdate(created_at)` for the 90-day purge job.
   - Unique index on `LedgerEntry(idempotency_key)` and `SettlementItem(order_type, order_id)`.
2. **Transaction Boundaries & Atomic Assignment/Release:**
   - **Atomic Order Acceptance:** Single DB transaction locks the target `RideOrder` or `DeliveryOrder` row (`SELECT ... FOR UPDATE`), verifies `status = SEARCHING_FOR_CAPTAIN` and `captain_id IS NULL`. It then executes `INSERT INTO CaptainActiveAssignment (captain_id, order_type, order_id)`.
     - *Concurrency:* If the Captain simultaneously accepts a Ride and a Delivery, the second transaction hits the `UNIQUE(captain_id)` constraint and rolls back cleanly (`CAPTAIN_BUSY`), while a competing Captain hits the row lock / `captain_id IS NOT NULL` check (`ORDER_ALREADY_TAKEN`).
     - *Idempotency:* If the same Captain retries accepting the same `(order_type, order_id)` (e.g., network retry), the transaction detects `order.captain_id === captainId` and matching `CaptainActiveAssignment`, returning `200 OK` idempotently.
   - **Atomic Release on Terminal State:** When `RideOrder` transitions to `COMPLETED` / `CANCELLED` or `DeliveryOrder` transitions to `DELIVERED` / `CANCELLED`, the **exact same DB transaction** executes `DELETE FROM CaptainActiveAssignment WHERE captain_id = :captainId AND order_type = :orderType AND order_id = :orderId`. Matching on `(captain_id, order_type, order_id)` prevents ever releasing an unrelated assignment.
   - **Failure & Retry Handling:** Any transaction failure rolls back both the order status update and `CaptainActiveAssignment` change atomically; no orphaned locks or double-assignments can persist.
   - **Order Completion (`COMPLETED` / `DELIVERED`):** Single DB transaction updates Order status, releases `CaptainActiveAssignment`, logs `OrderStatusHistory`, posts `LedgerEntry` rows, and clears applied `customer_due_balance`.
   - **Cancellation with Fee:** Single DB transaction verifies non-cancelled state, releases `CaptainActiveAssignment` (if assigned), creates `Cancellation` (unique `(order_type, order_id)`), posts `LedgerEntry`, and increments `CustomerProfile.customer_due_balance`.
