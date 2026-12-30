import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../audit/audit.service';
import { MapsZonesRepository } from '../maps-zones/maps-zones.repository';
import { MapsZonesService } from '../maps-zones/maps-zones.service';
import {
  CreateRouteDto,
  ListRoutesQueryDto,
  UpdateRouteDto,
  ValidateRoutePricingDto,
} from './dto/pricing.dto';
import { PricingRepository } from './pricing.repository';

@Injectable()
export class PricingService {
  constructor(
    private readonly pricingRepo: PricingRepository,
    private readonly mapsZonesRepo: MapsZonesRepository,
    private readonly mapsZonesService: MapsZonesService,
    private readonly auditService: AuditService,
  ) {}

  listPublicRoutes(query: ListRoutesQueryDto) {
    return this.pricingRepo.listRoutes({
      onlyActive: true,
      areaId: query.areaId,
      originZoneId: query.originZoneId,
      serviceType: query.serviceType,
    });
  }

  async getPublicRouteById(id: string) {
    const route = await this.pricingRepo.findRouteById(id);
    if (!route || !route.isActive || !route.area.isActive || !route.originZone.isActive || !route.destinationPoint.isActive) {
      throw new NotFoundException({ code: 'NO_ACTIVE_ROUTE', messageKey: 'errors.noActiveRoute' });
    }
    return {
      ...route,
      fareAmount: route.fareAmount.toString(),
    };
  }

  /**
   * Authoritative Hybrid Map & Fixed Pricing validation.
   * Price comes strictly from Backend Route record — never from GPS distance.
   */
  async validateRoutePricing(dto: ValidateRoutePricingDto) {
    const { zone } = await this.mapsZonesService.validateLocation(dto.pickupLat, dto.pickupLng);

    const destPoint = await this.mapsZonesRepo.findPointById(dto.destinationPointId);
    if (!destPoint || !destPoint.isActive || !destPoint.area.isActive || !destPoint.zone.isActive) {
      throw new UnprocessableEntityException({
        code: 'INACTIVE_DESTINATION',
        messageKey: 'errors.noActiveRoute',
      });
    }

    const route = await this.pricingRepo.findActiveRoute(
      zone.id,
      dto.destinationPointId,
      dto.serviceType,
    );
    if (!route) {
      throw new UnprocessableEntityException({
        code: 'NO_ACTIVE_ROUTE',
        messageKey: 'errors.noActiveRoute',
      });
    }

    return {
      valid: true,
      routeId: route.id,
      serviceType: route.serviceType,
      fareAmount: route.fareAmount.toString(),
      currency: route.currency,
      pricingSource: 'BACKEND_FIXED_ROUTE',
      originZone: zone,
      destinationPoint: route.destinationPoint,
      adminRouteGeometry: route.adminRouteGeometry,
    };
  }

  // --- Admin Routes & Pricing Operations ---

  listAdminRoutes(query: ListRoutesQueryDto) {
    return this.pricingRepo.listRoutes({
      onlyActive: false,
      areaId: query.areaId,
      originZoneId: query.originZoneId,
      serviceType: query.serviceType,
    });
  }

  async createRoute(actorUserId: string, dto: CreateRouteDto, requestId?: string) {
    if (dto.originPointId && dto.originPointId === dto.destinationPointId) {
      throw new BadRequestException({
        code: 'SAME_ORIGIN_DESTINATION',
        messageKey: 'common.errorGeneric',
      });
    }

    const area = await this.mapsZonesRepo.findAreaById(dto.areaId);
    const originZone = await this.mapsZonesRepo.findZoneById(dto.originZoneId);
    const destPoint = await this.mapsZonesRepo.findPointById(dto.destinationPointId);

    if (!area || !originZone || originZone.areaId !== dto.areaId || !destPoint || destPoint.areaId !== dto.areaId) {
      throw new BadRequestException({
        code: 'INVALID_ROUTE_REFERENCES',
        messageKey: 'common.errorGeneric',
      });
    }

    if (dto.originPointId) {
      const originPoint = await this.mapsZonesRepo.findPointById(dto.originPointId);
      if (!originPoint || originPoint.areaId !== dto.areaId) {
        throw new BadRequestException({
          code: 'INVALID_ORIGIN_POINT',
          messageKey: 'common.errorGeneric',
        });
      }
    }

    if (dto.adminRouteGeometry) {
      this.assertValidAdminLineString(dto.adminRouteGeometry);
    }

    try {
      const route = await this.pricingRepo.createRoute({
        areaId: dto.areaId,
        originZoneId: dto.originZoneId,
        originPointId: dto.originPointId,
        destinationPointId: dto.destinationPointId,
        serviceType: dto.serviceType,
        fareAmount: new Prisma.Decimal(dto.fareAmount.toFixed(2)),
        adminRouteGeometry: dto.adminRouteGeometry as Prisma.InputJsonValue | undefined,
        descriptionAr: dto.descriptionAr,
        descriptionEn: dto.descriptionEn,
        isActive: dto.isActive ?? true,
      });

      await this.auditService.log({
        actorUserId,
        actorRole: 'ADMIN',
        action: 'ADMIN_ROUTE_CREATED',
        targetType: 'Route',
        targetId: route.id,
        afterJson: {
          originZoneId: route.originZoneId,
          destinationPointId: route.destinationPointId,
          serviceType: route.serviceType,
          fareAmount: route.fareAmount.toString(),
        },
        requestId,
      });

      return route;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException({
          code: 'ROUTE_ALREADY_EXISTS',
          messageKey: 'common.errorGeneric',
        });
      }
      throw error;
    }
  }

  async updateRoute(actorUserId: string, id: string, dto: UpdateRouteDto, requestId?: string) {
    const existing = await this.pricingRepo.findRouteById(id);
    if (!existing) {
      throw new NotFoundException({ code: 'ROUTE_NOT_FOUND', messageKey: 'errors.noActiveRoute' });
    }

    if (dto.adminRouteGeometry) {
      this.assertValidAdminLineString(dto.adminRouteGeometry);
    }

    const updated = await this.pricingRepo.updateRoute(id, {
      fareAmount: dto.fareAmount !== undefined ? new Prisma.Decimal(dto.fareAmount.toFixed(2)) : undefined,
      adminRouteGeometry: dto.adminRouteGeometry as Prisma.InputJsonValue | undefined,
      descriptionAr: dto.descriptionAr,
      descriptionEn: dto.descriptionEn,
      isActive: dto.isActive,
    });

    await this.auditService.log({
      actorUserId,
      actorRole: 'ADMIN',
      action: 'ADMIN_ROUTE_UPDATED',
      targetType: 'Route',
      targetId: id,
      beforeJson: { fareAmount: existing.fareAmount.toString(), isActive: existing.isActive },
      afterJson: { fareAmount: updated.fareAmount.toString(), isActive: updated.isActive },
      requestId,
    });

    return updated;
  }

  private assertValidAdminLineString(geom: Record<string, unknown>): void {
    if (geom.type !== 'LineString' || !Array.isArray(geom.coordinates) || geom.coordinates.length < 2) {
      throw new UnprocessableEntityException({
        code: 'INVALID_GEOMETRY',
        messageKey: 'common.errorGeneric',
      });
    }
  }
}
