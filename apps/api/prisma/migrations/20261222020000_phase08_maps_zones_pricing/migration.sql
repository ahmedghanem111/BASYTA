-- CreateTable
CREATE TABLE "service_areas" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "center_lat" DECIMAL(10,7) NOT NULL,
    "center_lng" DECIMAL(10,7) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'EGP',
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "service_areas_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "service_zones" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "area_id" UUID NOT NULL,
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "boundary" geometry(Geometry, 4326) NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "service_zones_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "service_zones_boundary_valid_chk" CHECK (ST_IsValid("boundary") AND ST_GeometryType("boundary") IN ('ST_Polygon', 'ST_MultiPolygon'))
);

CREATE TABLE "service_points" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "area_id" UUID NOT NULL,
    "zone_id" UUID NOT NULL,
    "name_ar" TEXT NOT NULL,
    "name_en" TEXT NOT NULL,
    "lat" DECIMAL(10,7) NOT NULL,
    "lng" DECIMAL(10,7) NOT NULL,
    "location" geometry(Point, 4326) NOT NULL,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "service_points_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "routes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "area_id" UUID NOT NULL,
    "origin_zone_id" UUID NOT NULL,
    "origin_point_id" UUID,
    "destination_point_id" UUID NOT NULL,
    "service_type" "OrderType" NOT NULL,
    "fare_amount" DECIMAL(12,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'EGP',
    "admin_route_geometry" JSONB,
    "description_ar" TEXT,
    "description_en" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "routes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "routes_fare_positive_chk" CHECK ("fare_amount" > 0),
    CONSTRAINT "routes_origin_dest_diff_chk" CHECK ("origin_point_id" IS NULL OR "origin_point_id" <> "destination_point_id")
);

-- CreateIndex
CREATE INDEX "service_areas_is_active_idx" ON "service_areas"("is_active");
CREATE INDEX "service_zones_area_id_is_active_idx" ON "service_zones"("area_id", "is_active");
CREATE INDEX "service_zones_boundary_gix" ON "service_zones" USING GIST ("boundary");
CREATE INDEX "service_points_area_id_zone_id_is_active_idx" ON "service_points"("area_id", "zone_id", "is_active");
CREATE INDEX "service_points_display_order_idx" ON "service_points"("display_order");
CREATE INDEX "service_points_location_gix" ON "service_points" USING GIST ("location");
CREATE UNIQUE INDEX "routes_origin_zone_id_destination_point_id_service_type_key" ON "routes"("origin_zone_id", "destination_point_id", "service_type");
CREATE INDEX "routes_area_id_service_type_is_active_idx" ON "routes"("area_id", "service_type", "is_active");

-- AddForeignKey
ALTER TABLE "service_zones" ADD CONSTRAINT "service_zones_area_id_fkey" FOREIGN KEY ("area_id") REFERENCES "service_areas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "service_points" ADD CONSTRAINT "service_points_area_id_fkey" FOREIGN KEY ("area_id") REFERENCES "service_areas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "service_points" ADD CONSTRAINT "service_points_zone_id_fkey" FOREIGN KEY ("zone_id") REFERENCES "service_zones"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "routes" ADD CONSTRAINT "routes_area_id_fkey" FOREIGN KEY ("area_id") REFERENCES "service_areas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "routes" ADD CONSTRAINT "routes_origin_zone_id_fkey" FOREIGN KEY ("origin_zone_id") REFERENCES "service_zones"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "routes" ADD CONSTRAINT "routes_origin_point_id_fkey" FOREIGN KEY ("origin_point_id") REFERENCES "service_points"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "routes" ADD CONSTRAINT "routes_destination_point_id_fkey" FOREIGN KEY ("destination_point_id") REFERENCES "service_points"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
