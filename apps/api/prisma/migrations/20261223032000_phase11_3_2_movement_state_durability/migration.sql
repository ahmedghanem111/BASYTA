-- Phase 11.3.2: Persist movement classification state on captain_current_locations
ALTER TABLE "captain_current_locations"
  ADD COLUMN "movement_state" VARCHAR(16) NOT NULL DEFAULT 'MOVING',
  ADD COLUMN "movement_state_entered_at" TIMESTAMPTZ(6),
  ADD COLUMN "consecutive_stationary_fixes" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "captain_current_locations"
  ADD CONSTRAINT "captain_current_locations_movement_state_check"
  CHECK ("movement_state" IN ('MOVING', 'STATIONARY') AND "consecutive_stationary_fixes" >= 0);
