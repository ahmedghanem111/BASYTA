import { UnprocessableEntityException } from '@nestjs/common';
import { DeliveryStatus, OrderType, RideStatus } from '@prisma/client';

export const RIDE_TRANSITIONS: Record<RideStatus, ReadonlyArray<RideStatus>> = {
  [RideStatus.REQUESTED]: [RideStatus.SEARCHING_FOR_CAPTAIN, RideStatus.CANCELLED],
  [RideStatus.SEARCHING_FOR_CAPTAIN]: [
    RideStatus.ACCEPTED,
    RideStatus.CANCELLED,
    RideStatus.EXPIRED,
  ],
  [RideStatus.ACCEPTED]: [RideStatus.CAPTAIN_ARRIVING, RideStatus.CANCELLED],
  [RideStatus.CAPTAIN_ARRIVING]: [RideStatus.IN_PROGRESS, RideStatus.CANCELLED],
  [RideStatus.IN_PROGRESS]: [RideStatus.COMPLETED, RideStatus.CANCELLED],
  [RideStatus.COMPLETED]: [],
  [RideStatus.CANCELLED]: [],
  [RideStatus.EXPIRED]: [],
};

export const DELIVERY_TRANSITIONS: Record<DeliveryStatus, ReadonlyArray<DeliveryStatus>> = {
  [DeliveryStatus.REQUESTED]: [DeliveryStatus.SEARCHING_FOR_CAPTAIN, DeliveryStatus.CANCELLED],
  [DeliveryStatus.SEARCHING_FOR_CAPTAIN]: [
    DeliveryStatus.ACCEPTED,
    DeliveryStatus.CANCELLED,
    DeliveryStatus.EXPIRED,
  ],
  [DeliveryStatus.ACCEPTED]: [DeliveryStatus.CAPTAIN_GOING_TO_PICKUP, DeliveryStatus.CANCELLED],
  [DeliveryStatus.CAPTAIN_GOING_TO_PICKUP]: [
    DeliveryStatus.PACKAGE_PICKED_UP,
    DeliveryStatus.CANCELLED,
  ],
  [DeliveryStatus.PACKAGE_PICKED_UP]: [DeliveryStatus.IN_DELIVERY, DeliveryStatus.CANCELLED],
  [DeliveryStatus.IN_DELIVERY]: [DeliveryStatus.DELIVERED, DeliveryStatus.CANCELLED],
  [DeliveryStatus.DELIVERED]: [],
  [DeliveryStatus.CANCELLED]: [],
  [DeliveryStatus.EXPIRED]: [],
};

export function isRideTerminal(status: RideStatus): boolean {
  return (
    status === RideStatus.COMPLETED ||
    status === RideStatus.CANCELLED ||
    status === RideStatus.EXPIRED
  );
}

export function isDeliveryTerminal(status: DeliveryStatus): boolean {
  return (
    status === DeliveryStatus.DELIVERED ||
    status === DeliveryStatus.CANCELLED ||
    status === DeliveryStatus.EXPIRED
  );
}

export function assertRideTransition(from: RideStatus, to: RideStatus): void {
  if (!RIDE_TRANSITIONS[from].includes(to)) {
    throw new UnprocessableEntityException({
      code: 'INVALID_STATE_TRANSITION',
      messageKey: 'common.errorGeneric',
    });
  }
}

export function assertDeliveryTransition(from: DeliveryStatus, to: DeliveryStatus): void {
  if (!DELIVERY_TRANSITIONS[from].includes(to)) {
    throw new UnprocessableEntityException({
      code: 'INVALID_STATE_TRANSITION',
      messageKey: 'common.errorGeneric',
    });
  }
}

/**
 * Approved cancellation fee stages (Phase 02 / Phase 09 §8):
 * - Free before acceptance and after acceptance before Captain starts moving.
 * - Fixed fee ONLY at CAPTAIN_ARRIVING (Ride) or CAPTAIN_GOING_TO_PICKUP (Delivery).
 */
export function doesCancelIncurFee(orderType: OrderType, currentStatus: string): boolean {
  if (orderType === OrderType.RIDE) {
    return currentStatus === RideStatus.CAPTAIN_ARRIVING;
  }
  return currentStatus === DeliveryStatus.CAPTAIN_GOING_TO_PICKUP;
}

export function canCustomerCancel(orderType: OrderType, currentStatus: string): boolean {
  if (orderType === OrderType.RIDE) {
    return (
      currentStatus === RideStatus.REQUESTED ||
      currentStatus === RideStatus.SEARCHING_FOR_CAPTAIN ||
      currentStatus === RideStatus.ACCEPTED ||
      currentStatus === RideStatus.CAPTAIN_ARRIVING
    );
  }
  return (
    currentStatus === DeliveryStatus.REQUESTED ||
    currentStatus === DeliveryStatus.SEARCHING_FOR_CAPTAIN ||
    currentStatus === DeliveryStatus.ACCEPTED ||
    currentStatus === DeliveryStatus.CAPTAIN_GOING_TO_PICKUP
  );
}
