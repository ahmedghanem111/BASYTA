-- CreateEnum
CREATE TYPE "RideStatus" AS ENUM ('REQUESTED', 'SEARCHING_FOR_CAPTAIN', 'ACCEPTED', 'CAPTAIN_ARRIVING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'EXPIRED');
CREATE TYPE "DeliveryStatus" AS ENUM ('REQUESTED', 'SEARCHING_FOR_CAPTAIN', 'ACCEPTED', 'CAPTAIN_GOING_TO_PICKUP', 'PACKAGE_PICKED_UP', 'IN_DELIVERY', 'DELIVERED', 'CANCELLED', 'EXPIRED');
CREATE TYPE "DeliveryPayer" AS ENUM ('SENDER', 'RECEIVER');
CREATE TYPE "CaptainOfferStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'CANCELLED');
CREATE TYPE "CancellationFeeIntentStatus" AS ENUM ('NONE', 'PENDING_FINANCIAL_POSTING');

-- CreateTable
CREATE TABLE "ride_orders" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "order_number" TEXT NOT NULL,
    "customer_id" UUID NOT NULL,
    "captain_id" UUID,
    "route_id" UUID NOT NULL,
    "origin_zone_id" UUID NOT NULL,
    "origin_point_id" UUID,
    "destination_point_id" UUID NOT NULL,
    "pickup_lat" DECIMAL(10,7) NOT NULL,
    "pickup_lng" DECIMAL(10,7) NOT NULL,
    "pickup_location" geometry(Point, 4326) NOT NULL,
    "vehicle_type" "VehicleType",
    "notes" TEXT,
    "status" "RideStatus" NOT NULL DEFAULT 'REQUESTED',
    "fare_amount" DECIMAL(12,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'EGP',
    "pricing_snapshot_at" TIMESTAMP(3) NOT NULL,
    "accepted_at" TIMESTAMP(3),
    "arriving_at" TIMESTAMP(3),
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "expired_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ride_orders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ride_orders_fare_positive_chk" CHECK ("fare_amount" > 0)
);

CREATE TABLE "delivery_orders" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "order_number" TEXT NOT NULL,
    "customer_id" UUID NOT NULL,
    "captain_id" UUID,
    "route_id" UUID NOT NULL,
    "origin_zone_id" UUID NOT NULL,
    "origin_point_id" UUID,
    "destination_point_id" UUID NOT NULL,
    "pickup_lat" DECIMAL(10,7) NOT NULL,
    "pickup_lng" DECIMAL(10,7) NOT NULL,
    "pickup_location" geometry(Point, 4326) NOT NULL,
    "vehicle_type" "VehicleType" NOT NULL,
    "delivery_description" TEXT NOT NULL,
    "sender_name" TEXT NOT NULL,
    "sender_phone" TEXT NOT NULL,
    "receiver_name" TEXT NOT NULL,
    "receiver_phone" TEXT NOT NULL,
    "payer" "DeliveryPayer" NOT NULL,
    "instructions" TEXT,
    "status" "DeliveryStatus" NOT NULL DEFAULT 'REQUESTED',
    "fare_amount" DECIMAL(12,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'EGP',
    "pricing_snapshot_at" TIMESTAMP(3) NOT NULL,
    "pod_photo_storage_key" TEXT,
    "accepted_at" TIMESTAMP(3),
    "going_to_pickup_at" TIMESTAMP(3),
    "picked_up_at" TIMESTAMP(3),
    "in_delivery_at" TIMESTAMP(3),
    "delivered_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "expired_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "delivery_orders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "delivery_orders_fare_positive_chk" CHECK ("fare_amount" > 0)
);

CREATE TABLE "order_status_history" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "order_type" "OrderType" NOT NULL,
    "ride_order_id" UUID,
    "delivery_order_id" UUID,
    "from_status" TEXT,
    "to_status" TEXT NOT NULL,
    "actor_user_id" UUID,
    "actor_role" TEXT NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "order_status_history_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "order_status_history_single_order_chk" CHECK (num_nonnulls("ride_order_id", "delivery_order_id") = 1)
);

CREATE TABLE "captain_offers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "captain_id" UUID NOT NULL,
    "order_type" "OrderType" NOT NULL,
    "ride_order_id" UUID,
    "delivery_order_id" UUID,
    "status" "CaptainOfferStatus" NOT NULL DEFAULT 'PENDING',
    "expires_at" TIMESTAMP(3) NOT NULL,
    "responded_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "captain_offers_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "captain_offers_single_order_chk" CHECK (num_nonnulls("ride_order_id", "delivery_order_id") = 1)
);

CREATE TABLE "cancellations" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "order_type" "OrderType" NOT NULL,
    "ride_order_id" UUID,
    "delivery_order_id" UUID,
    "cancelled_by_user_id" UUID NOT NULL,
    "cancelled_by_role" TEXT NOT NULL,
    "status_at_cancel" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "fee_amount" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    "currency" TEXT NOT NULL DEFAULT 'EGP',
    "fee_intent_status" "CancellationFeeIntentStatus" NOT NULL DEFAULT 'NONE',
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "cancellations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "cancellations_single_order_chk" CHECK (num_nonnulls("ride_order_id", "delivery_order_id") = 1)
);

CREATE TABLE "delivery_proof_otps" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "delivery_order_id" UUID NOT NULL,
    "receiver_phone" TEXT NOT NULL,
    "salt" TEXT NOT NULL,
    "otp_hmac" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 5,
    "resend_count" INTEGER NOT NULL DEFAULT 0,
    "last_sent_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "consumed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "delivery_proof_otps_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "idempotency_records" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "scope" TEXT NOT NULL,
    "actor_user_id" UUID NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "response_status" INTEGER NOT NULL,
    "response_body" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "idempotency_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ride_orders_order_number_key" ON "ride_orders"("order_number");
CREATE INDEX "ride_orders_customer_id_created_at_idx" ON "ride_orders"("customer_id", "created_at" DESC);
CREATE INDEX "ride_orders_captain_id_status_idx" ON "ride_orders"("captain_id", "status");
CREATE INDEX "ride_orders_status_origin_zone_id_idx" ON "ride_orders"("status", "origin_zone_id");

CREATE UNIQUE INDEX "delivery_orders_order_number_key" ON "delivery_orders"("order_number");
CREATE INDEX "delivery_orders_customer_id_created_at_idx" ON "delivery_orders"("customer_id", "created_at" DESC);
CREATE INDEX "delivery_orders_captain_id_status_idx" ON "delivery_orders"("captain_id", "status");
CREATE INDEX "delivery_orders_status_origin_zone_id_idx" ON "delivery_orders"("status", "origin_zone_id");

CREATE INDEX "order_status_history_ride_order_id_created_at_idx" ON "order_status_history"("ride_order_id", "created_at" ASC);
CREATE INDEX "order_status_history_delivery_order_id_created_at_idx" ON "order_status_history"("delivery_order_id", "created_at" ASC);

CREATE UNIQUE INDEX "captain_offers_captain_id_ride_order_id_key" ON "captain_offers"("captain_id", "ride_order_id");
CREATE UNIQUE INDEX "captain_offers_captain_id_delivery_order_id_key" ON "captain_offers"("captain_id", "delivery_order_id");
CREATE INDEX "captain_offers_captain_id_status_expires_at_idx" ON "captain_offers"("captain_id", "status", "expires_at");

CREATE UNIQUE INDEX "cancellations_ride_order_id_key" ON "cancellations"("ride_order_id");
CREATE UNIQUE INDEX "cancellations_delivery_order_id_key" ON "cancellations"("delivery_order_id");
CREATE UNIQUE INDEX "cancellations_idempotency_key_key" ON "cancellations"("idempotency_key");

CREATE INDEX "delivery_proof_otps_delivery_order_id_created_at_idx" ON "delivery_proof_otps"("delivery_order_id", "created_at" DESC);
CREATE UNIQUE INDEX "idempotency_records_scope_actor_user_id_idempotency_key_key" ON "idempotency_records"("scope", "actor_user_id", "idempotency_key");

-- AddForeignKey
ALTER TABLE "ride_orders" ADD CONSTRAINT "ride_orders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer_profiles"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ride_orders" ADD CONSTRAINT "ride_orders_captain_id_fkey" FOREIGN KEY ("captain_id") REFERENCES "captain_profiles"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ride_orders" ADD CONSTRAINT "ride_orders_route_id_fkey" FOREIGN KEY ("route_id") REFERENCES "routes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ride_orders" ADD CONSTRAINT "ride_orders_destination_point_id_fkey" FOREIGN KEY ("destination_point_id") REFERENCES "service_points"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "delivery_orders" ADD CONSTRAINT "delivery_orders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customer_profiles"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "delivery_orders" ADD CONSTRAINT "delivery_orders_captain_id_fkey" FOREIGN KEY ("captain_id") REFERENCES "captain_profiles"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "delivery_orders" ADD CONSTRAINT "delivery_orders_route_id_fkey" FOREIGN KEY ("route_id") REFERENCES "routes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "delivery_orders" ADD CONSTRAINT "delivery_orders_destination_point_id_fkey" FOREIGN KEY ("destination_point_id") REFERENCES "service_points"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "order_status_history" ADD CONSTRAINT "order_status_history_ride_order_id_fkey" FOREIGN KEY ("ride_order_id") REFERENCES "ride_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "order_status_history" ADD CONSTRAINT "order_status_history_delivery_order_id_fkey" FOREIGN KEY ("delivery_order_id") REFERENCES "delivery_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "captain_offers" ADD CONSTRAINT "captain_offers_captain_id_fkey" FOREIGN KEY ("captain_id") REFERENCES "captain_profiles"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "captain_offers" ADD CONSTRAINT "captain_offers_ride_order_id_fkey" FOREIGN KEY ("ride_order_id") REFERENCES "ride_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "captain_offers" ADD CONSTRAINT "captain_offers_delivery_order_id_fkey" FOREIGN KEY ("delivery_order_id") REFERENCES "delivery_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "cancellations" ADD CONSTRAINT "cancellations_ride_order_id_fkey" FOREIGN KEY ("ride_order_id") REFERENCES "ride_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "cancellations" ADD CONSTRAINT "cancellations_delivery_order_id_fkey" FOREIGN KEY ("delivery_order_id") REFERENCES "delivery_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "delivery_proof_otps" ADD CONSTRAINT "delivery_proof_otps_delivery_order_id_fkey" FOREIGN KEY ("delivery_order_id") REFERENCES "delivery_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
