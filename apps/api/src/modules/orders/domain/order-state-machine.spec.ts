import { UnprocessableEntityException } from '@nestjs/common';
import { DeliveryStatus, OrderType, RideStatus } from '@prisma/client';
import {
  assertDeliveryTransition,
  assertRideTransition,
  canCustomerCancel,
  doesCancelIncurFee,
  isDeliveryTerminal,
  isRideTerminal,
} from './order-state-machine';

describe('Order State Machines (Phase 09 Unit)', () => {
  it('enforces valid Ride lifecycle and blocks terminal reopening', () => {
    expect(() =>
      assertRideTransition(RideStatus.SEARCHING_FOR_CAPTAIN, RideStatus.ACCEPTED),
    ).not.toThrow();
    expect(() =>
      assertRideTransition(RideStatus.ACCEPTED, RideStatus.CAPTAIN_ARRIVING),
    ).not.toThrow();
    expect(() =>
      assertRideTransition(RideStatus.CAPTAIN_ARRIVING, RideStatus.IN_PROGRESS),
    ).not.toThrow();
    expect(() =>
      assertRideTransition(RideStatus.IN_PROGRESS, RideStatus.COMPLETED),
    ).not.toThrow();

    expect(() =>
      assertRideTransition(RideStatus.ACCEPTED, RideStatus.COMPLETED),
    ).toThrow(UnprocessableEntityException);
    expect(() =>
      assertRideTransition(RideStatus.COMPLETED, RideStatus.IN_PROGRESS),
    ).toThrow(UnprocessableEntityException);
    expect(isRideTerminal(RideStatus.COMPLETED)).toBe(true);
    expect(isRideTerminal(RideStatus.CANCELLED)).toBe(true);
  });

  it('enforces valid Delivery lifecycle and blocks terminal reopening', () => {
    expect(() =>
      assertDeliveryTransition(DeliveryStatus.ACCEPTED, DeliveryStatus.CAPTAIN_GOING_TO_PICKUP),
    ).not.toThrow();
    expect(() =>
      assertDeliveryTransition(
        DeliveryStatus.CAPTAIN_GOING_TO_PICKUP,
        DeliveryStatus.PACKAGE_PICKED_UP,
      ),
    ).not.toThrow();
    expect(() =>
      assertDeliveryTransition(DeliveryStatus.PACKAGE_PICKED_UP, DeliveryStatus.IN_DELIVERY),
    ).not.toThrow();
    expect(() =>
      assertDeliveryTransition(DeliveryStatus.IN_DELIVERY, DeliveryStatus.DELIVERED),
    ).not.toThrow();

    expect(() =>
      assertDeliveryTransition(DeliveryStatus.ACCEPTED, DeliveryStatus.DELIVERED),
    ).toThrow(UnprocessableEntityException);
    expect(() =>
      assertDeliveryTransition(DeliveryStatus.DELIVERED, DeliveryStatus.IN_DELIVERY),
    ).toThrow(UnprocessableEntityException);
    expect(isDeliveryTerminal(DeliveryStatus.DELIVERED)).toBe(true);
  });

  it('applies cancellation fee ONLY at CAPTAIN_ARRIVING / CAPTAIN_GOING_TO_PICKUP', () => {
    expect(doesCancelIncurFee(OrderType.RIDE, RideStatus.SEARCHING_FOR_CAPTAIN)).toBe(false);
    expect(doesCancelIncurFee(OrderType.RIDE, RideStatus.ACCEPTED)).toBe(false);
    expect(doesCancelIncurFee(OrderType.RIDE, RideStatus.CAPTAIN_ARRIVING)).toBe(true);

    expect(doesCancelIncurFee(OrderType.DELIVERY, DeliveryStatus.ACCEPTED)).toBe(false);
    expect(doesCancelIncurFee(OrderType.DELIVERY, DeliveryStatus.CAPTAIN_GOING_TO_PICKUP)).toBe(
      true,
    );

    expect(canCustomerCancel(OrderType.RIDE, RideStatus.IN_PROGRESS)).toBe(false);
    expect(canCustomerCancel(OrderType.DELIVERY, DeliveryStatus.PACKAGE_PICKED_UP)).toBe(false);
  });
});
