import { describe, expect, it } from 'vitest';
import {
  CaptainApprovalStatus,
  DeliveryPayer,
  DeliveryStatus,
  RideStatus,
  ServiceType,
  SettlementStatus,
  VehicleType,
} from './index';

describe('BASYTA Shared Types', () => {
  it('separates Ride and Delivery lifecycles (CHG-004)', () => {
    expect(Object.values(RideStatus)).toContain('CAPTAIN_ARRIVING');
    expect(Object.values(RideStatus)).toContain('COMPLETED');
    expect(Object.values(DeliveryStatus)).toContain('CAPTAIN_GOING_TO_PICKUP');
    expect(Object.values(DeliveryStatus)).toContain('PACKAGE_PICKED_UP');
    expect(Object.values(DeliveryStatus)).toContain('DELIVERED');
  });

  it('defines approved v1 service, vehicle, payer, captain, and settlement enums', () => {
    expect(Object.values(ServiceType)).toEqual(['RIDE', 'DELIVERY']);
    expect(Object.values(VehicleType)).toEqual(['MOTORCYCLE', 'TRICYCLE']);
    expect(Object.values(DeliveryPayer)).toEqual(['SENDER', 'RECEIVER']);
    expect(Object.values(CaptainApprovalStatus)).toHaveLength(5);
    expect(Object.values(SettlementStatus)).toHaveLength(6);
  });
});
