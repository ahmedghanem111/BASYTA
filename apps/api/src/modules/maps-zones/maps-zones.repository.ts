import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

export interface ResolvedZoneRow {
  id: string;
  areaId: string;
  nameAr: string;
  nameEn: string;
  priority: number;
  areaSqMeters: number;
  areaNameAr: string;
  areaNameEn: string;
  currency: string;
}

export interface ZoneSummaryRow {
  id: string;
  areaId: string;
  nameAr: string;
  nameEn: string;
  priority: number;
  isActive: boolean;
  boundaryGeoJson: string;
  createdAt: Date;
  updatedAt: Date;
}

@Injectable()
export class MapsZonesRepository {
  constructor(private readonly prisma: PrismaService) {}

  async listAreas(onlyActive: boolean) {
    return this.prisma.serviceArea.findMany({
      where: onlyActive ? { isActive: true } : {},
      orderBy: { createdAt: 'desc' },
    });
  }

  async findAreaById(id: string) {
    return this.prisma.serviceArea.findUnique({ where: { id } });
  }

  async createArea(data: {
    nameAr: string;
    nameEn: string;
    centerLat: number;
    centerLng: number;
    isActive?: boolean;
  }) {
    return this.prisma.serviceArea.create({ data });
  }

  async updateArea(
    id: string,
    data: {
      nameAr?: string;
      nameEn?: string;
      centerLat?: number;
      centerLng?: number;
      isActive?: boolean;
    },
  ) {
    return this.prisma.serviceArea.update({ where: { id }, data });
  }

  /**
   * Validates GeoJSON Polygon/MultiPolygon using PostGIS ST_GeomFromGeoJSON + ST_IsValid + ST_Area.
   */
  async validatePolygonGeometry(geoJsonStr: string): Promise<{ valid: boolean; reason?: string }> {
    try {
      const rows = await this.prisma.$queryRaw<
        Array<{ is_valid: boolean; geom_type: string; area_sqm: number }>
      >`
        SELECT
          ST_IsValid(geom) AS is_valid,
          ST_GeometryType(geom) AS geom_type,
          ST_Area(geom::geography) AS area_sqm
        FROM (
          SELECT ST_SetSRID(ST_GeomFromGeoJSON(${geoJsonStr}), 4326) AS geom
        ) sub
      `;
      const row = rows[0];
      if (!row) return { valid: false, reason: 'EMPTY_GEOMETRY' };
      if (!row.is_valid) return { valid: false, reason: 'INVALID_TOPOLOGY' };
      if (row.geom_type !== 'ST_Polygon' && row.geom_type !== 'ST_MultiPolygon') {
        return { valid: false, reason: 'UNSUPPORTED_GEOMETRY_TYPE' };
      }
      if (!(Number(row.area_sqm) > 0)) {
        return { valid: false, reason: 'ZERO_AREA_POLYGON' };
      }
      return { valid: true };
    } catch {
      return { valid: false, reason: 'MALFORMED_GEOJSON' };
    }
  }

  async createZone(params: {
    areaId: string;
    nameAr: string;
    nameEn: string;
    boundaryGeoJsonStr: string;
    priority: number;
    isActive: boolean;
  }): Promise<ZoneSummaryRow> {
    const rows = await this.prisma.$queryRaw<ZoneSummaryRow[]>`
      INSERT INTO "service_zones" ("area_id", "name_ar", "name_en", "boundary", "priority", "is_active", "updated_at")
      VALUES (
        ${params.areaId}::uuid,
        ${params.nameAr},
        ${params.nameEn},
        ST_SetSRID(ST_GeomFromGeoJSON(${params.boundaryGeoJsonStr}), 4326),
        ${params.priority},
        ${params.isActive},
        NOW()
      )
      RETURNING
        "id"::text,
        "area_id"::text AS "areaId",
        "name_ar" AS "nameAr",
        "name_en" AS "nameEn",
        "priority",
        "is_active" AS "isActive",
        ST_AsGeoJSON("boundary") AS "boundaryGeoJson",
        "created_at" AS "createdAt",
        "updated_at" AS "updatedAt"
    `;
    return rows[0]!;
  }

  async findZoneById(id: string): Promise<ZoneSummaryRow | null> {
    const rows = await this.prisma.$queryRaw<ZoneSummaryRow[]>`
      SELECT
        "id"::text,
        "area_id"::text AS "areaId",
        "name_ar" AS "nameAr",
        "name_en" AS "nameEn",
        "priority",
        "is_active" AS "isActive",
        ST_AsGeoJSON("boundary") AS "boundaryGeoJson",
        "created_at" AS "createdAt",
        "updated_at" AS "updatedAt"
      FROM "service_zones"
      WHERE "id" = ${id}::uuid
      LIMIT 1
    `;
    return rows[0] ?? null;
  }

  async listZones(onlyActive: boolean): Promise<ZoneSummaryRow[]> {
    const whereClause = onlyActive ? Prisma.sql`WHERE "is_active" = true` : Prisma.empty;
    return this.prisma.$queryRaw<ZoneSummaryRow[]>`
      SELECT
        "id"::text,
        "area_id"::text AS "areaId",
        "name_ar" AS "nameAr",
        "name_en" AS "nameEn",
        "priority",
        "is_active" AS "isActive",
        ST_AsGeoJSON("boundary") AS "boundaryGeoJson",
        "created_at" AS "createdAt",
        "updated_at" AS "updatedAt"
      FROM "service_zones"
      ${whereClause}
      ORDER BY "priority" DESC, "created_at" DESC
    `;
  }

  async updateZone(
    id: string,
    params: {
      nameAr?: string;
      nameEn?: string;
      boundaryGeoJsonStr?: string;
      priority?: number;
      isActive?: boolean;
    },
  ): Promise<ZoneSummaryRow> {
    const sets: Prisma.Sql[] = [Prisma.sql`"updated_at" = NOW()`];
    if (params.nameAr !== undefined) sets.push(Prisma.sql`"name_ar" = ${params.nameAr}`);
    if (params.nameEn !== undefined) sets.push(Prisma.sql`"name_en" = ${params.nameEn}`);
    if (params.priority !== undefined) sets.push(Prisma.sql`"priority" = ${params.priority}`);
    if (params.isActive !== undefined) sets.push(Prisma.sql`"is_active" = ${params.isActive}`);
    if (params.boundaryGeoJsonStr !== undefined) {
      sets.push(
        Prisma.sql`"boundary" = ST_SetSRID(ST_GeomFromGeoJSON(${params.boundaryGeoJsonStr}), 4326)`,
      );
    }

    const rows = await this.prisma.$queryRaw<ZoneSummaryRow[]>`
      UPDATE "service_zones"
      SET ${Prisma.join(sets, ', ')}
      WHERE "id" = ${id}::uuid
      RETURNING
        "id"::text,
        "area_id"::text AS "areaId",
        "name_ar" AS "nameAr",
        "name_en" AS "nameEn",
        "priority",
        "is_active" AS "isActive",
        ST_AsGeoJSON("boundary") AS "boundaryGeoJson",
        "created_at" AS "createdAt",
        "updated_at" AS "updatedAt"
    `;
    return rows[0]!;
  }

  /**
   * OD-021 Deterministic Overlapping Zone Resolution:
   * 1. Highest priority
   * 2. Smallest geographic area
   * 3. Deterministic smallest zone id
   * Uses ST_Covers so boundary/vertex points are inclusive.
   */
  async resolveZoneForPoint(lat: number, lng: number): Promise<ResolvedZoneRow | null> {
    const rows = await this.prisma.$queryRaw<ResolvedZoneRow[]>`
      SELECT
        z."id"::text AS "id",
        z."area_id"::text AS "areaId",
        z."name_ar" AS "nameAr",
        z."name_en" AS "nameEn",
        z."priority",
        ST_Area(z."boundary"::geography) AS "areaSqMeters",
        a."name_ar" AS "areaNameAr",
        a."name_en" AS "areaNameEn",
        a."currency"
      FROM "service_zones" z
      INNER JOIN "service_areas" a ON a."id" = z."area_id"
      WHERE z."is_active" = true
        AND a."is_active" = true
        AND ST_Covers(z."boundary", ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326))
      ORDER BY
        z."priority" DESC,
        ST_Area(z."boundary"::geography) ASC,
        z."id"::text ASC
      LIMIT 1
    `;
    return rows[0] ?? null;
  }

  async createPoint(params: {
    areaId: string;
    zoneId: string;
    nameAr: string;
    nameEn: string;
    lat: number;
    lng: number;
    displayOrder: number;
    isActive: boolean;
  }) {
    const rows = await this.prisma.$queryRaw<Array<{ id: string }>>`
      INSERT INTO "service_points" ("area_id", "zone_id", "name_ar", "name_en", "lat", "lng", "location", "display_order", "is_active", "updated_at")
      VALUES (
        ${params.areaId}::uuid,
        ${params.zoneId}::uuid,
        ${params.nameAr},
        ${params.nameEn},
        ${params.lat},
        ${params.lng},
        ST_SetSRID(ST_MakePoint(${params.lng}, ${params.lat}), 4326),
        ${params.displayOrder},
        ${params.isActive},
        NOW()
      )
      RETURNING "id"::text
    `;
    return this.findPointById(rows[0]!.id);
  }

  async findPointById(id: string) {
    return this.prisma.servicePoint.findUnique({
      where: { id },
      include: {
        zone: { select: { id: true, nameAr: true, nameEn: true, isActive: true } },
        area: { select: { id: true, nameAr: true, nameEn: true, isActive: true } },
      },
    });
  }

  async updatePoint(
    id: string,
    params: {
      zoneId?: string;
      nameAr?: string;
      nameEn?: string;
      lat?: number;
      lng?: number;
      displayOrder?: number;
      isActive?: boolean;
    },
  ) {
    const sets: Prisma.Sql[] = [Prisma.sql`"updated_at" = NOW()`];
    if (params.zoneId !== undefined) sets.push(Prisma.sql`"zone_id" = ${params.zoneId}::uuid`);
    if (params.nameAr !== undefined) sets.push(Prisma.sql`"name_ar" = ${params.nameAr}`);
    if (params.nameEn !== undefined) sets.push(Prisma.sql`"name_en" = ${params.nameEn}`);
    if (params.displayOrder !== undefined) sets.push(Prisma.sql`"display_order" = ${params.displayOrder}`);
    if (params.isActive !== undefined) sets.push(Prisma.sql`"is_active" = ${params.isActive}`);
    if (params.lat !== undefined && params.lng !== undefined) {
      sets.push(Prisma.sql`"lat" = ${params.lat}`);
      sets.push(Prisma.sql`"lng" = ${params.lng}`);
      sets.push(
        Prisma.sql`"location" = ST_SetSRID(ST_MakePoint(${params.lng}, ${params.lat}), 4326)`,
      );
    }

    await this.prisma.$executeRaw`
      UPDATE "service_points"
      SET ${Prisma.join(sets, ', ')}
      WHERE "id" = ${id}::uuid
    `;
    return this.findPointById(id);
  }

  async listPoints(params: {
    onlyActive: boolean;
    areaId?: string;
    zoneId?: string;
    search?: string;
    page: number;
    limit: number;
  }) {
    const skip = (params.page - 1) * params.limit;
    const where: Prisma.ServicePointWhereInput = {
      ...(params.onlyActive ? { isActive: true } : {}),
      ...(params.areaId ? { areaId: params.areaId } : {}),
      ...(params.zoneId ? { zoneId: params.zoneId } : {}),
      ...(params.search
        ? {
            OR: [
              { nameAr: { contains: params.search, mode: 'insensitive' } },
              { nameEn: { contains: params.search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      this.prisma.servicePoint.findMany({
        where,
        orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }],
        skip,
        take: params.limit,
      }),
      this.prisma.servicePoint.count({ where }),
    ]);
    return { items, total, page: params.page, limit: params.limit };
  }
}
