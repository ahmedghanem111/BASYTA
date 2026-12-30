import { DeliveryStatus, OrderType, RideStatus, UserRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  MONITORING_LOCATIONS_READ_PERMISSION,
  MONITORING_READ_PERMISSION,
  RoomAuthorizerService,
  WsForbiddenException,
} from './room-authorizer.service';

describe('RoomAuthorizerService', () => {
  const mockPrisma = {
    rideOrder: { findUnique: jest.fn() },
    deliveryOrder: { findUnique: jest.fn() },
    captainActiveAssignment: { findUnique: jest.fn() },
  } as unknown as PrismaService;

  const authorizer = new RoomAuthorizerService(mockPrisma);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('blocks customers from joining another user room or another customer order', async () => {
    const principal = { userId: 'cust-1', role: UserRole.CUSTOMER, permissions: [], jwtExp: 9999999999 };
    expect(() => authorizer.authorizeUserRoom(principal, 'cust-2')).toThrow(WsForbiddenException);

    (mockPrisma.rideOrder.findUnique as jest.Mock).mockResolvedValue({ customerId: 'cust-2' });
    await expect(authorizer.authorizeOrderRoom(principal, OrderType.RIDE, 'ord-1')).rejects.toThrow(
      WsForbiddenException,
    );
  });

  it('requires explicit monitoring:orders:read permission for admins', () => {
    const supportAdmin = { userId: 'adm-1', role: UserRole.ADMIN, permissions: ['orders:read'], jwtExp: 9999999999 };
    expect(() => authorizer.authorizeMonitoringRoom(supportAdmin)).toThrow(WsForbiddenException);

    const monitorAdmin = {
      userId: 'adm-2',
      role: UserRole.ADMIN,
      permissions: [MONITORING_READ_PERMISSION],
      jwtExp: 9999999999,
    };
    expect(authorizer.authorizeMonitoringRoom(monitorAdmin)).toBe('admin:monitoring');
  });

  it('strictly separates monitoring:locations:read from monitoring:orders:read for location rooms', async () => {
    const ordersOnlyAdmin = {
      userId: 'adm-orders',
      role: UserRole.ADMIN,
      permissions: [MONITORING_READ_PERMISSION],
      jwtExp: 9999999999,
    };
    expect(() => authorizer.authorizeAdminLocationRoom(ordersOnlyAdmin)).toThrow(WsForbiddenException);
    await expect(
      authorizer.authorizeOrderLocationRoom(ordersOnlyAdmin, OrderType.RIDE, 'ord-1'),
    ).rejects.toThrow(WsForbiddenException);

    const locAdmin = {
      userId: 'adm-loc',
      role: UserRole.ADMIN,
      permissions: [MONITORING_LOCATIONS_READ_PERMISSION],
      jwtExp: 9999999999,
    };
    expect(authorizer.authorizeAdminLocationRoom(locAdmin)).toBe('admin:locations');

    (mockPrisma.rideOrder.findUnique as jest.Mock).mockResolvedValue({ status: RideStatus.IN_PROGRESS });
    await expect(
      authorizer.authorizeOrderLocationRoom(locAdmin, OrderType.RIDE, 'ord-1'),
    ).resolves.toBe('location:order:RIDE:ord-1');

    (mockPrisma.deliveryOrder.findUnique as jest.Mock).mockResolvedValue({
      status: DeliveryStatus.DELIVERED,
    });
    await expect(
      authorizer.authorizeOrderLocationRoom(locAdmin, OrderType.DELIVERY, 'ord-2'),
    ).rejects.toThrow(WsForbiddenException);
  });

  it('authorizes customer owner and assigned captain only for active orders', async () => {
    const cust = { userId: 'cust-1', role: UserRole.CUSTOMER, permissions: [], jwtExp: 9999999999 };
    (mockPrisma.rideOrder.findUnique as jest.Mock).mockResolvedValue({
      customerId: 'cust-1',
      status: RideStatus.ACCEPTED,
    });
    await expect(authorizer.authorizeOrderLocationRoom(cust, OrderType.RIDE, 'ord-1')).resolves.toBe(
      'location:order:RIDE:ord-1',
    );

    const cap = { userId: 'cap-1', role: UserRole.CAPTAIN, permissions: [], jwtExp: 9999999999 };
    (mockPrisma.captainActiveAssignment.findUnique as jest.Mock).mockResolvedValue({
      orderType: OrderType.DELIVERY,
      orderId: 'ord-2',
    });
    (mockPrisma.deliveryOrder.findUnique as jest.Mock).mockResolvedValue({
      captainId: 'cap-1',
      status: DeliveryStatus.IN_DELIVERY,
    });
    await expect(authorizer.authorizeOrderLocationRoom(cap, OrderType.DELIVERY, 'ord-2')).resolves.toBe(
      'location:order:DELIVERY:ord-2',
    );

    (mockPrisma.captainActiveAssignment.findUnique as jest.Mock).mockResolvedValue(null);
    await expect(authorizer.authorizeOrderLocationRoom(cap, OrderType.DELIVERY, 'ord-2')).rejects.toThrow(
      WsForbiddenException,
    );
  });
});
