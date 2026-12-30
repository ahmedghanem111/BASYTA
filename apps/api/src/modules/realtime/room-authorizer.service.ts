import { Injectable } from '@nestjs/common';
import { DeliveryStatus, OrderType, Prisma, RideStatus, UserRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  ADMIN_LOCATIONS_ROOM,
  ADMIN_MONITORING_ROOM,
  formatLocationOrderRoom,
  formatOrderRoom,
  formatUserRoom,
  RealtimePrincipal,
} from './realtime.types';

export const MONITORING_READ_PERMISSION = 'monitoring:orders:read';
export const MONITORING_LOCATIONS_READ_PERMISSION = 'monitoring:locations:read';

const ACTIVE_RIDE_LOCATION_STATUSES = new Set<string>([
  RideStatus.ACCEPTED,
  RideStatus.CAPTAIN_ARRIVING,
  RideStatus.IN_PROGRESS,
]);

const ACTIVE_DELIVERY_LOCATION_STATUSES = new Set<string>([
  DeliveryStatus.ACCEPTED,
  DeliveryStatus.CAPTAIN_GOING_TO_PICKUP,
  DeliveryStatus.PACKAGE_PICKED_UP,
  DeliveryStatus.IN_DELIVERY,
]);

export class WsForbiddenException extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

@Injectable()
export class RoomAuthorizerService {
  constructor(private readonly prisma: PrismaService) {}

  authorizeUserRoom(principal: RealtimePrincipal, targetUserId: string): string {
    if (targetUserId !== principal.userId) {
      throw new WsForbiddenException('FORBIDDEN_USER_ROOM', 'Cannot subscribe to another user room');
    }
    return formatUserRoom(principal.userId);
  }

  authorizeMonitoringRoom(principal: RealtimePrincipal): string {
    if (principal.role !== UserRole.ADMIN || !principal.permissions.includes(MONITORING_READ_PERMISSION)) {
      throw new WsForbiddenException(
        'FORBIDDEN_MONITORING_PERMISSION',
        'Missing monitoring:orders:read permission',
      );
    }
    return ADMIN_MONITORING_ROOM;
  }

  async authorizeOrderRoom(
    principal: RealtimePrincipal,
    orderType: OrderType,
    orderId: string,
  ): Promise<string> {
    if (principal.role === UserRole.ADMIN) {
      if (!principal.permissions.includes(MONITORING_READ_PERMISSION)) {
        throw new WsForbiddenException(
          'FORBIDDEN_MONITORING_PERMISSION',
          'Admin requires monitoring:orders:read permission',
        );
      }
      return formatOrderRoom(orderType, orderId);
    }

    if (principal.role === UserRole.CUSTOMER) {
      const order =
        orderType === OrderType.RIDE
          ? await this.prisma.rideOrder.findUnique({
              where: { id: orderId },
              select: { customerId: true },
            })
          : await this.prisma.deliveryOrder.findUnique({
              where: { id: orderId },
              select: { customerId: true },
            });

      if (!order || order.customerId !== principal.userId) {
        throw new WsForbiddenException('FORBIDDEN_ORDER_ROOM', 'Customer does not own this order');
      }
      return formatOrderRoom(orderType, orderId);
    }

    if (principal.role === UserRole.CAPTAIN) {
      const assignment = await this.prisma.captainActiveAssignment.findUnique({
        where: { captainId: principal.userId },
        select: { orderType: true, orderId: true },
      });
      if (!assignment || assignment.orderType !== orderType || assignment.orderId !== orderId) {
        throw new WsForbiddenException(
          'FORBIDDEN_ORDER_ROOM',
          'Captain does not have an active assignment for this order',
        );
      }

      const order =
        orderType === OrderType.RIDE
          ? await this.prisma.rideOrder.findUnique({
              where: { id: orderId },
              select: { captainId: true },
            })
          : await this.prisma.deliveryOrder.findUnique({
              where: { id: orderId },
              select: { captainId: true },
            });

      if (!order || order.captainId !== principal.userId) {
        throw new WsForbiddenException('FORBIDDEN_ORDER_ROOM', 'Captain is not assigned to this order');
      }
      return formatOrderRoom(orderType, orderId);
    }

    throw new WsForbiddenException('FORBIDDEN_ORDER_ROOM', 'Unauthorized role');
  }

  authorizeAdminLocationRoom(principal: RealtimePrincipal): string {
    if (
      principal.role !== UserRole.ADMIN ||
      !principal.permissions.includes(MONITORING_LOCATIONS_READ_PERMISSION)
    ) {
      throw new WsForbiddenException(
        'FORBIDDEN_LOCATION_PERMISSION',
        'Missing monitoring:locations:read permission',
      );
    }
    return ADMIN_LOCATIONS_ROOM;
  }

  async authorizeOrderLocationRoom(
    principal: RealtimePrincipal,
    orderType: OrderType,
    orderId: string,
    db: PrismaService | Prisma.TransactionClient = this.prisma,
  ): Promise<string> {
    const isOrderActive = (status: string) =>
      orderType === OrderType.RIDE
        ? ACTIVE_RIDE_LOCATION_STATUSES.has(status)
        : ACTIVE_DELIVERY_LOCATION_STATUSES.has(status);

    if (principal.role === UserRole.ADMIN) {
      if (!principal.permissions.includes(MONITORING_LOCATIONS_READ_PERMISSION)) {
        throw new WsForbiddenException(
          'FORBIDDEN_LOCATION_PERMISSION',
          'Admin requires monitoring:locations:read permission',
        );
      }
      const order =
        orderType === OrderType.RIDE
          ? await db.rideOrder.findUnique({ where: { id: orderId }, select: { status: true } })
          : await db.deliveryOrder.findUnique({ where: { id: orderId }, select: { status: true } });
      if (!order || !isOrderActive(order.status)) {
        throw new WsForbiddenException('ORDER_NOT_ACTIVE', 'Order is not active for location tracking');
      }
      return formatLocationOrderRoom(orderType, orderId);
    }

    if (principal.role === UserRole.CUSTOMER) {
      const order =
        orderType === OrderType.RIDE
          ? await db.rideOrder.findUnique({
              where: { id: orderId },
              select: { customerId: true, status: true },
            })
          : await db.deliveryOrder.findUnique({
              where: { id: orderId },
              select: { customerId: true, status: true },
            });

      if (!order || order.customerId !== principal.userId) {
        throw new WsForbiddenException('FORBIDDEN_LOCATION_ROOM', 'Not authorized for order location');
      }
      if (!isOrderActive(order.status)) {
        throw new WsForbiddenException('ORDER_NOT_ACTIVE', 'Order is not active for location tracking');
      }
      return formatLocationOrderRoom(orderType, orderId);
    }

    if (principal.role === UserRole.CAPTAIN) {
      const assignment = await db.captainActiveAssignment.findUnique({
        where: { captainId: principal.userId },
        select: { orderType: true, orderId: true },
      });
      if (!assignment || assignment.orderType !== orderType || assignment.orderId !== orderId) {
        throw new WsForbiddenException('FORBIDDEN_LOCATION_ROOM', 'Not authorized for order location');
      }

      const order =
        orderType === OrderType.RIDE
          ? await db.rideOrder.findUnique({
              where: { id: orderId },
              select: { captainId: true, status: true },
            })
          : await db.deliveryOrder.findUnique({
              where: { id: orderId },
              select: { captainId: true, status: true },
            });

      if (!order || order.captainId !== principal.userId) {
        throw new WsForbiddenException('FORBIDDEN_LOCATION_ROOM', 'Not authorized for order location');
      }
      if (!isOrderActive(order.status)) {
        throw new WsForbiddenException('ORDER_NOT_ACTIVE', 'Order is not active for location tracking');
      }
      return formatLocationOrderRoom(orderType, orderId);
    }

    throw new WsForbiddenException('FORBIDDEN_LOCATION_ROOM', 'Unauthorized role');
  }
}
