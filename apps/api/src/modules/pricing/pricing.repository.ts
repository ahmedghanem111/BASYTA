import { Injectable } from '@nestjs/common';
import { OrderType, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class PricingRepository {
  constructor(private readonly prisma: PrismaService) {}

  async createRoute(data: {
    areaId: string;
    originZoneId: string;
    originPointId?: string;
    destinationPointId: string;
    serviceType: OrderType;
    fareAmount: Prisma.Decimal;
    adminRouteGeometry?: Prisma.InputJsonValue;
    descriptionAr?: string;
    descriptionEn?: string;
    isActive: boolean;
  }) {
    return this.prisma.route.create({
      data,
      include: {
        originZone: { select: { id: true, nameAr: true, nameEn: true } },
        destinationPoint: { select: { id: true, nameAr: true, nameEn: true, lat: true, lng: true } },
      },
    });
  }

  async findRouteById(id: string) {
    return this.prisma.route.findUnique({
      where: { id },
      include: {
        area: { select: { id: true, nameAr: true, nameEn: true, isActive: true } },
        originZone: { select: { id: true, nameAr: true, nameEn: true, isActive: true } },
        destinationPoint: {
          select: { id: true, nameAr: true, nameEn: true, lat: true, lng: true, isActive: true },
        },
      },
    });
  }

  async findActiveRoute(originZoneId: string, destinationPointId: string, serviceType: OrderType) {
    return this.prisma.route.findFirst({
      where: {
        originZoneId,
        destinationPointId,
        serviceType:
          serviceType === OrderType.RIDE_OR_DELIVERY
            ? OrderType.RIDE_OR_DELIVERY
            : { in: [serviceType, OrderType.RIDE_OR_DELIVERY] },
        isActive: true,
        area: { isActive: true },
        originZone: { isActive: true },
        destinationPoint: { isActive: true },
      },
      include: {
        destinationPoint: {
          select: { id: true, nameAr: true, nameEn: true, lat: true, lng: true },
        },
      },
    });
  }

  async listRoutes(params: {
    onlyActive: boolean;
    areaId?: string;
    originZoneId?: string;
    serviceType?: OrderType;
  }) {
    const serviceTypes =
      params.serviceType &&
      (params.serviceType === OrderType.RIDE || params.serviceType === OrderType.DELIVERY)
        ? { in: [params.serviceType, OrderType.RIDE_OR_DELIVERY] }
        : params.serviceType;
    return this.prisma.route.findMany({
      where: {
        ...(params.onlyActive ? { isActive: true } : {}),
        ...(params.areaId ? { areaId: params.areaId } : {}),
        ...(params.originZoneId ? { originZoneId: params.originZoneId } : {}),
        ...(serviceTypes ? { serviceType: serviceTypes } : {}),
      },
      include: {
        originZone: { select: { id: true, nameAr: true, nameEn: true } },
        destinationPoint: { select: { id: true, nameAr: true, nameEn: true, lat: true, lng: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async updateRoute(
    id: string,
    data: {
      fareAmount?: Prisma.Decimal;
      adminRouteGeometry?: Prisma.InputJsonValue;
      descriptionAr?: string;
      descriptionEn?: string;
      isActive?: boolean;
    },
  ) {
    return this.prisma.route.update({
      where: { id },
      data,
      include: {
        originZone: { select: { id: true, nameAr: true, nameEn: true } },
        destinationPoint: { select: { id: true, nameAr: true, nameEn: true, lat: true, lng: true } },
      },
    });
  }
}
