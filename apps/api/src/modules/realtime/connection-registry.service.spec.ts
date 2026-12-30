import { UserRole } from '@prisma/client';
import {
  ConnectionRegistryService,
  ManagedSocketHandle,
  MAX_CONCURRENT_SOCKETS_PER_USER,
} from './connection-registry.service';

function makeSocket(
  id: string,
  connected = true,
): ManagedSocketHandle & { disconnected: boolean; emitted: unknown[]; leftRooms: string[] } {
  const handle = {
    id,
    connected,
    disconnected: false,
    emitted: [] as unknown[],
    leftRooms: [] as string[],
    emit: (_event: string, payload: unknown) => {
      handle.emitted.push(payload);
    },
    disconnect: () => {
      handle.connected = false;
      handle.disconnected = true;
    },
    leave: async (room: string) => {
      await Promise.resolve();
      handle.leftRooms.push(room);
    },
  };
  return handle;
}

describe('ConnectionRegistryService (5-Connection Limit & Lifecycle)', () => {
  it('allows up to 5 concurrent connections, rejects the 6th, and cleans up stale/disconnected sockets', () => {
    const registry = new ConnectionRegistryService();
    const userId = 'u-1';

    const sockets = Array.from({ length: MAX_CONCURRENT_SOCKETS_PER_USER }, (_, i) =>
      makeSocket(`s-${i}`, true),
    );
    for (const s of sockets) {
      expect(registry.tryAcquireSlot(userId, s, 'sess-1').allowed).toBe(true);
    }
    expect(registry.getActiveCount(userId)).toBe(5);

    // 6th rejected
    const s6 = makeSocket('s-6', true);
    expect(registry.tryAcquireSlot(userId, s6, 'sess-1')).toEqual({
      allowed: false,
      code: 'CONNECTION_LIMIT_EXCEEDED',
    });

    // Abnormal disconnect (connected becomes false without releaseSocket yet) frees slot automatically
    sockets[0]!.connected = false;
    expect(registry.tryAcquireSlot(userId, s6, 'sess-1').allowed).toBe(true);
    expect(registry.getActiveCount(userId)).toBe(5);

    // Explicit releaseSocket cleans up
    registry.releaseSocket('s-6');
    expect(registry.getActiveCount(userId)).toBe(4);
  });

  it('disconnects all sockets belonging to a revoked session without leaking slots', () => {
    const registry = new ConnectionRegistryService();
    const s1 = makeSocket('s-1');
    const s2 = makeSocket('s-2');
    const sOther = makeSocket('s-other');

    registry.tryAcquireSlot('u-1', s1, 'sess-revoked');
    registry.tryAcquireSlot('u-1', s2, 'sess-revoked');
    registry.tryAcquireSlot('u-1', sOther, 'sess-active');

    const count = registry.disconnectSession('sess-revoked', 'LOGOUT');
    expect(count).toBe(2);
    expect(s1.disconnected).toBe(true);
    expect(s2.disconnected).toBe(true);
    expect(sOther.disconnected).toBe(false);
    expect(registry.getActiveCount('u-1')).toBe(1);
  });

  it('enforces max 1 admin location room, max 50 order location rooms per socket, idempotent repeat, and cleanup', () => {
    const registry = new ConnectionRegistryService();
    const s1 = makeSocket('s-loc-1');
    registry.tryAcquireSlot('adm-1', s1, 'sess-1');

    // Admin location room: max 1, repeated is idempotent, different room name rejected
    expect(registry.subscribeAdminLocationRoom('s-loc-1', 'admin:locations')).toEqual({
      allowed: true,
      alreadySubscribed: false,
    });
    expect(registry.subscribeAdminLocationRoom('s-loc-1', 'admin:locations')).toEqual({
      allowed: true,
      alreadySubscribed: true,
    });
    expect(registry.subscribeAdminLocationRoom('s-loc-1', 'admin:locations:other')).toEqual({
      allowed: false,
      code: 'LOCATION_SUBSCRIPTION_LIMIT_EXCEEDED',
    });

    // Order location rooms: max 50 per socket, repeated is idempotent, 51st rejected
    for (let i = 1; i <= 50; i += 1) {
      expect(registry.subscribeOrderLocationRoom('s-loc-1', `location:order:RIDE:ord-${i}`)).toEqual({
        allowed: true,
        alreadySubscribed: false,
        count: i,
      });
    }
    expect(registry.subscribeOrderLocationRoom('s-loc-1', 'location:order:RIDE:ord-1')).toEqual({
      allowed: true,
      alreadySubscribed: true,
      count: 50,
    });
    expect(registry.subscribeOrderLocationRoom('s-loc-1', 'location:order:RIDE:ord-51')).toEqual({
      allowed: false,
      code: 'LOCATION_SUBSCRIPTION_LIMIT_EXCEEDED',
    });

    // Unsubscribe frees a slot
    registry.unsubscribeOrderLocationRoom('s-loc-1', 'location:order:RIDE:ord-50');
    expect(registry.subscribeOrderLocationRoom('s-loc-1', 'location:order:RIDE:ord-51')).toEqual({
      allowed: true,
      alreadySubscribed: false,
      count: 50,
    });

    // Disconnect / release cleans up all location subscriptions
    registry.releaseSocket('s-loc-1');
    expect(registry.getSocketLocationSubscriptions('s-loc-1')).toEqual({ adminRooms: [], orderRooms: [] });
  });

  it('discovers admins subscribed only to order rooms and awaits async leave across multiple sockets', async () => {
    const registry = new ConnectionRegistryService();
    const sAdm1 = makeSocket('s-adm-1');
    const sAdm2 = makeSocket('s-adm-2');
    const sCust = makeSocket('s-cust');

    registry.tryAcquireSlot('adm-1', sAdm1, 'sess-a1', UserRole.ADMIN);
    registry.tryAcquireSlot('adm-1', sAdm2, 'sess-a2', UserRole.ADMIN);
    registry.tryAcquireSlot('cust-1', sCust, 'sess-c1', UserRole.CUSTOMER);

    // sAdm1 only has order location rooms (no admin:locations); sAdm2 has admin:locations + order room
    registry.subscribeOrderLocationRoom('s-adm-1', 'location:order:RIDE:r-1');
    registry.subscribeOrderLocationRoom('s-adm-1', 'location:order:DELIVERY:d-1');
    registry.subscribeAdminLocationRoom('s-adm-2', 'admin:locations');
    registry.subscribeOrderLocationRoom('s-adm-2', 'location:order:RIDE:r-2');
    registry.subscribeOrderLocationRoom('s-cust', 'location:order:RIDE:r-1');

    // Only ADMIN subscriber userIds are returned (customer excluded)
    expect(registry.getAllAdminLocationSubscriberUserIds()).toEqual(['adm-1']);

    const affected = await registry.revokeLocationSubscriptionsForUser('adm-1', 'FORBIDDEN_LOCATION_PERMISSION');
    expect(affected).toBe(2);
    expect(sAdm1.leftRooms).toEqual(['location:order:RIDE:r-1', 'location:order:DELIVERY:d-1']);
    expect(sAdm2.leftRooms).toEqual(['admin:locations', 'location:order:RIDE:r-2']);
    expect(sAdm1.disconnected).toBe(false);
    expect(sAdm2.disconnected).toBe(false);
    expect(registry.getSocketLocationSubscriptions('s-adm-1')).toEqual({ adminRooms: [], orderRooms: [] });
    expect(registry.getSocketLocationSubscriptions('s-adm-2')).toEqual({ adminRooms: [], orderRooms: [] });
    expect(registry.getSocketLocationSubscriptions('s-cust')).toEqual({
      adminRooms: [],
      orderRooms: ['location:order:RIDE:r-1'],
    });
  });
});
