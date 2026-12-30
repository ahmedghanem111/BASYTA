import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import {
  CreateServiceAreaDto,
  CreateServicePointDto,
  CreateServiceZoneDto,
  ListDestinationsQueryDto,
  UpdateServiceAreaDto,
  UpdateServicePointDto,
  UpdateServiceZoneDto,
} from './dto/maps-zones.dto';
import { MapsZonesRepository } from './maps-zones.repository';
import { MAP_PROVIDER, MapProviderInterface } from './providers/map.provider';

@Injectable()
export class MapsZonesService {
  constructor(
    private readonly repo: MapsZonesRepository,
    private readonly auditService: AuditService,
    @Inject(MAP_PROVIDER) private readonly mapProvider: MapProviderInterface,
  ) {}

  listPublicZones() {
    return this.repo.listZones(true);
  }

  listPublicDestinations(query: ListDestinationsQueryDto) {
    return this.repo.listPoints({
      onlyActive: true,
      areaId: query.areaId,
      zoneId: query.zoneId,
      search: query.search,
      page: query.page,
      limit: query.limit,
    });
  }

  async validateLocation(lat: number, lng: number) {
    const zone = await this.repo.resolveZoneForPoint(lat, lng);
    if (!zone) {
      throw new UnprocessableEntityException({
        code: 'OUT_OF_SERVICE_AREA',
        messageKey: 'errors.outOfServiceArea',
      });
    }
    return {
      valid: true,
      zone,
      basemap: this.mapProvider.getBasemapMetadata(),
    };
  }

  // --- Admin Geography Operations ---

  listAdminAreas() {
    return this.repo.listAreas(false);
  }

  async createArea(actorUserId: string, dto: CreateServiceAreaDto, requestId?: string) {
    const area = await this.repo.createArea(dto);
    await this.auditService.log({
      actorUserId,
      actorRole: 'ADMIN',
      action: 'ADMIN_AREA_CREATED',
      targetType: 'ServiceArea',
      targetId: area.id,
      afterJson: dto as unknown as Prisma.InputJsonValue,
      requestId,
    });
    return area;
  }

  async updateArea(actorUserId: string, id: string, dto: UpdateServiceAreaDto, requestId?: string) {
    const existing = await this.repo.findAreaById(id);
    if (!existing) {
      throw new NotFoundException({ code: 'AREA_NOT_FOUND', messageKey: 'common.errorGeneric' });
    }
    const updated = await this.repo.updateArea(id, dto);
    await this.auditService.log({
      actorUserId,
      actorRole: 'ADMIN',
      action: 'ADMIN_AREA_UPDATED',
      targetType: 'ServiceArea',
      targetId: id,
      beforeJson: { nameEn: existing.nameEn, isActive: existing.isActive },
      afterJson: { nameEn: updated.nameEn, isActive: updated.isActive },
      requestId,
    });
    return updated;
  }

  listAdminZones() {
    return this.repo.listZones(false);
  }

  async createZone(actorUserId: string, dto: CreateServiceZoneDto, requestId?: string) {
    const area = await this.repo.findAreaById(dto.areaId);
    if (!area) {
      throw new NotFoundException({ code: 'AREA_NOT_FOUND', messageKey: 'common.errorGeneric' });
    }

    const geoJsonStr = JSON.stringify(dto.boundaryGeoJson);
    const check = await this.repo.validatePolygonGeometry(geoJsonStr);
    if (!check.valid) {
      throw new UnprocessableEntityException({
        code: 'INVALID_GEOMETRY',
        messageKey: 'common.errorGeneric',
      });
    }

    const zone = await this.repo.createZone({
      areaId: dto.areaId,
      nameAr: dto.nameAr,
      nameEn: dto.nameEn,
      boundaryGeoJsonStr: geoJsonStr,
      priority: dto.priority ?? 0,
      isActive: dto.isActive ?? true,
    });

    await this.auditService.log({
      actorUserId,
      actorRole: 'ADMIN',
      action: 'ADMIN_ZONE_CREATED',
      targetType: 'ServiceZone',
      targetId: zone.id,
      afterJson: { nameEn: zone.nameEn, priority: zone.priority, isActive: zone.isActive },
      requestId,
    });
    return zone;
  }

  async updateZone(actorUserId: string, id: string, dto: UpdateServiceZoneDto, requestId?: string) {
    const existing = await this.repo.findZoneById(id);
    if (!existing) {
      throw new NotFoundException({ code: 'ZONE_NOT_FOUND', messageKey: 'common.errorGeneric' });
    }

    let boundaryGeoJsonStr: string | undefined;
    if (dto.boundaryGeoJson) {
      boundaryGeoJsonStr = JSON.stringify(dto.boundaryGeoJson);
      const check = await this.repo.validatePolygonGeometry(boundaryGeoJsonStr);
      if (!check.valid) {
        throw new UnprocessableEntityException({
          code: 'INVALID_GEOMETRY',
          messageKey: 'common.errorGeneric',
        });
      }
    }

    const updated = await this.repo.updateZone(id, {
      nameAr: dto.nameAr,
      nameEn: dto.nameEn,
      boundaryGeoJsonStr,
      priority: dto.priority,
      isActive: dto.isActive,
    });

    await this.auditService.log({
      actorUserId,
      actorRole: 'ADMIN',
      action: 'ADMIN_ZONE_UPDATED',
      targetType: 'ServiceZone',
      targetId: id,
      beforeJson: { priority: existing.priority, isActive: existing.isActive },
      afterJson: { priority: updated.priority, isActive: updated.isActive },
      requestId,
    });
    return updated;
  }

  listAdminDestinations(query: ListDestinationsQueryDto) {
    return this.repo.listPoints({
      onlyActive: false,
      areaId: query.areaId,
      zoneId: query.zoneId,
      search: query.search,
      page: query.page,
      limit: query.limit,
    });
  }

  async createDestination(actorUserId: string, dto: CreateServicePointDto, requestId?: string) {
    const zone = await this.repo.findZoneById(dto.zoneId);
    if (!zone || zone.areaId !== dto.areaId) {
      throw new BadRequestException({
        code: 'INVALID_ZONE_FOR_AREA',
        messageKey: 'common.errorGeneric',
      });
    }

    const point = await this.repo.createPoint({
      areaId: dto.areaId,
      zoneId: dto.zoneId,
      nameAr: dto.nameAr,
      nameEn: dto.nameEn,
      lat: dto.lat,
      lng: dto.lng,
      displayOrder: dto.displayOrder ?? 0,
      isActive: dto.isActive ?? true,
    });

    await this.auditService.log({
      actorUserId,
      actorRole: 'ADMIN',
      action: 'ADMIN_DESTINATION_CREATED',
      targetType: 'ServicePoint',
      targetId: point?.id,
      afterJson: { nameEn: dto.nameEn, zoneId: dto.zoneId },
      requestId,
    });
    return point;
  }

  async updateDestination(
    actorUserId: string,
    id: string,
    dto: UpdateServicePointDto,
    requestId?: string,
  ) {
    const existing = await this.repo.findPointById(id);
    if (!existing) {
      throw new NotFoundException({ code: 'DESTINATION_NOT_FOUND', messageKey: 'common.errorGeneric' });
    }
    if ((dto.lat !== undefined) !== (dto.lng !== undefined)) {
      throw new BadRequestException({
        code: 'COORDINATES_PAIR_REQUIRED',
        messageKey: 'common.errorGeneric',
      });
    }

    const updated = await this.repo.updatePoint(id, dto);
    await this.auditService.log({
      actorUserId,
      actorRole: 'ADMIN',
      action: 'ADMIN_DESTINATION_UPDATED',
      targetType: 'ServicePoint',
      targetId: id,
      beforeJson: { nameEn: existing.nameEn, isActive: existing.isActive },
      afterJson: { nameEn: updated?.nameEn, isActive: updated?.isActive },
      requestId,
    });
    return updated;
  }
}
