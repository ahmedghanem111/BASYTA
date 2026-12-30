-- Phase 10.9 Financial Integrity Hardening: Immutable Payment Allocation Reversal Lifecycle

ALTER TYPE "CaptainPaymentStatus" ADD VALUE IF NOT EXISTS 'REVERSED';

ALTER TABLE "payment_allocations"
  ADD COLUMN IF NOT EXISTS "reversed_at" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "reversal_transaction_id" UUID;

DROP INDEX IF EXISTS "payment_allocations_target_transaction_id_idx";
CREATE INDEX IF NOT EXISTS "payment_allocations_target_transaction_id_reversed_at_idx"
  ON "payment_allocations"("target_transaction_id", "reversed_at");
