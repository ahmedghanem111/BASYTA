-- CreateEnum
CREATE TYPE "LocationFreshnessStatus" AS ENUM ('FRESH', 'STALE', 'UNAVAILABLE');

-- CreateTable: location_updates (Option A non-partitioned MVP table)
CREATE TABLE "location_updates" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "captain_id" UUID NOT NULL,
    "order_type" "OrderType" NOT NULL,
    "order_id" UUID NOT NULL,
    "tracking_session_id" UUID NOT NULL,
    "location_sequence" BIGINT NOT NULL,
    "latitude" DECIMAL(10,7) NOT NULL,
    "longitude" DECIMAL(10,7) NOT NULL,
    "geom" geometry(Point, 4326) NOT NULL,
    "accuracy_meters" REAL NOT NULL,
    "speed_mps" REAL,
    "heading_degrees" REAL,
    "is_buffered" BOOLEAN NOT NULL DEFAULT false,
    "captured_at" TIMESTAMPTZ(6) NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "location_updates_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "location_updates_lat_bounds_chk" CHECK ("latitude" >= -90 AND "latitude" <= 90),
    CONSTRAINT "location_updates_lng_bounds_chk" CHECK ("longitude" >= -180 AND "longitude" <= 180),
    CONSTRAINT "location_updates_srid_chk" CHECK (ST_SRID("geom") = 4326),
    CONSTRAINT "location_updates_geom_bounds_chk" CHECK (
        ST_X("geom") >= -180 AND ST_X("geom") <= 180 AND
        ST_Y("geom") >= -90 AND ST_Y("geom") <= 90
    ),
    CONSTRAINT "location_updates_accuracy_pos_chk" CHECK ("accuracy_meters" > 0),
    CONSTRAINT "location_updates_seq_pos_chk" CHECK ("location_sequence" >= 1)
);

-- CreateTable: captain_current_locations (Derived current-location projection)
CREATE TABLE "captain_current_locations" (
    "captain_id" UUID NOT NULL,
    "order_type" "OrderType" NOT NULL,
    "order_id" UUID NOT NULL,
    "tracking_session_id" UUID NOT NULL,
    "location_sequence" BIGINT NOT NULL,
    "latitude" DECIMAL(10,7) NOT NULL,
    "longitude" DECIMAL(10,7) NOT NULL,
    "geom" geometry(Point, 4326) NOT NULL,
    "accuracy_meters" REAL NOT NULL,
    "speed_mps" REAL,
    "heading_degrees" REAL,
    "freshness_status" "LocationFreshnessStatus" NOT NULL DEFAULT 'FRESH',
    "captured_at" TIMESTAMPTZ(6) NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "stale_since" TIMESTAMPTZ(6),
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "captain_current_locations_pkey" PRIMARY KEY ("captain_id"),
    CONSTRAINT "captain_current_locations_lat_bounds_chk" CHECK ("latitude" >= -90 AND "latitude" <= 90),
    CONSTRAINT "captain_current_locations_lng_bounds_chk" CHECK ("longitude" >= -180 AND "longitude" <= 180),
    CONSTRAINT "captain_current_locations_srid_chk" CHECK (ST_SRID("geom") = 4326),
    CONSTRAINT "captain_current_locations_geom_bounds_chk" CHECK (
        ST_X("geom") >= -180 AND ST_X("geom") <= 180 AND
        ST_Y("geom") >= -90 AND ST_Y("geom") <= 90
    ),
    CONSTRAINT "captain_current_locations_accuracy_pos_chk" CHECK ("accuracy_meters" > 0),
    CONSTRAINT "captain_current_locations_seq_pos_chk" CHECK ("location_sequence" >= 1)
);

-- Unique & B-tree Indexes
CREATE UNIQUE INDEX "location_updates_idempotency_key"
    ON "location_updates"("captain_id", "order_type", "order_id", "tracking_session_id", "location_sequence");

CREATE INDEX "location_updates_order_captured_idx"
    ON "location_updates"("order_type", "order_id", "captured_at" DESC);

CREATE INDEX "location_updates_captain_received_idx"
    ON "location_updates"("captain_id", "received_at" DESC);

CREATE INDEX "location_updates_received_at_idx"
    ON "location_updates"("received_at");

CREATE INDEX "captain_current_locations_order_idx"
    ON "captain_current_locations"("order_type", "order_id");

CREATE INDEX "captain_current_locations_freshness_idx"
    ON "captain_current_locations"("freshness_status", "received_at");

-- Spatial GIST Indexes
CREATE INDEX "location_updates_geom_gist_idx"
    ON "location_updates" USING GIST ("geom");

CREATE INDEX "captain_current_locations_geom_gist_idx"
    ON "captain_current_locations" USING GIST ("geom");

-- Foreign Keys
ALTER TABLE "location_updates"
    ADD CONSTRAINT "location_updates_captain_id_fkey"
    FOREIGN KEY ("captain_id") REFERENCES "captain_profiles"("user_id")
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "captain_current_locations"
    ADD CONSTRAINT "captain_current_locations_captain_id_fkey"
    FOREIGN KEY ("captain_id") REFERENCES "captain_profiles"("user_id")
    ON DELETE CASCADE ON UPDATE CASCADE;

-- Central configuration defaults for Phase 11.3
INSERT INTO "platform_settings" ("key", "value_json", "description", "updated_at")
VALUES
    ('location_stale_threshold_seconds', '45'::jsonb, 'Seconds without fresh valid GPS before LOCATION_STALE', CURRENT_TIMESTAMP),
    ('location_max_accuracy_meters', '75'::jsonb, 'Maximum accepted GPS accuracy in meters', CURRENT_TIMESTAMP),
    ('location_max_buffered_age_seconds', '1800'::jsonb, 'Maximum accepted buffered GPS point age in seconds (30 minutes)', CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO NOTHING;
