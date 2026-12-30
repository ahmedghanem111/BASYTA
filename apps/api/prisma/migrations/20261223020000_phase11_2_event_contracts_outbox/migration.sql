-- Phase 11.2: Per-Order Sequence, Outbox Head-of-Line Blocking, Audited Abandonment & Consumer Idempotency

ALTER TYPE "OutboxStatus" ADD VALUE IF NOT EXISTS 'ABANDONED';

ALTER TABLE "ride_orders"
  ADD COLUMN IF NOT EXISTS "event_seq" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "delivery_orders"
  ADD COLUMN IF NOT EXISTS "event_seq" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "outbox_events"
  ADD COLUMN IF NOT EXISTS "sequence" INTEGER;

CREATE UNIQUE INDEX IF NOT EXISTS "outbox_events_aggregate_sequence_key"
  ON "outbox_events"("aggregate_type", "aggregate_id", "sequence")
  WHERE "sequence" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "outbox_events_hol_blocking_idx"
  ON "outbox_events"("aggregate_type", "aggregate_id", "status", "sequence", "created_at");

CREATE TABLE IF NOT EXISTS "outbox_consumer_processing" (
  "event_id" UUID NOT NULL,
  "consumer_name" TEXT NOT NULL,
  "processed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "outbox_consumer_processing_pkey" PRIMARY KEY ("event_id", "consumer_name")
);
