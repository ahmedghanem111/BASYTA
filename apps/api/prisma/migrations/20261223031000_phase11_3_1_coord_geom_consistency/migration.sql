-- Enforce that latitude/longitude columns and PostGIS geom represent the exact same geographic point (within DECIMAL(10,7) precision)
ALTER TABLE "location_updates"
  ADD CONSTRAINT "location_updates_coord_geom_sync_chk"
  CHECK (
    ABS(ST_X("geom") - "longitude"::double precision) <= 1e-7
    AND ABS(ST_Y("geom") - "latitude"::double precision) <= 1e-7
  );

ALTER TABLE "captain_current_locations"
  ADD CONSTRAINT "captain_current_locations_coord_geom_sync_chk"
  CHECK (
    ABS(ST_X("geom") - "longitude"::double precision) <= 1e-7
    AND ABS(ST_Y("geom") - "latitude"::double precision) <= 1e-7
  );
