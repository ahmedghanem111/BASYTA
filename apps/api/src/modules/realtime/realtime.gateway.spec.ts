import { UserRole } from '@prisma/client';
import { Socket } from 'socket.io';
import { ConnectionRegistryService } from './connection-registry.service';
import { MAX_JS_TIMER_DELAY_MS, RealtimeGateway } from './realtime.gateway';
import { RealtimePrincipal } from './realtime.types';
import { RoomAuthorizerService } from './room-authorizer.service';
import { WsAuthException, WsAuthService } from './ws-auth.service';

interface MockSocket {
  id: string;
  connected: boolean;
  handshake: { auth: { token?: string }; headers: Record<string, string> };
  data: Record<string, unknown>;
  joinedRooms: string[];
  emitted: Array<{ event: string; payload: unknown }>;
  join: jest.Mock<Promise<void>, [string]>;
  leave: jest.Mock<Promise<void>, [string]>;
  emit: jest.Mock<void, [string, unknown]>;
  disconnect: jest.Mock<void, [boolean?]>;
}

function makeMockSocket(id: string, token = 'tok-valid', onDisconnect?: (sock: MockSocket) => void): MockSocket {
  const sock: MockSocket = {
    id,
    connected: true,
    handshake: { auth: { token }, headers: {} },
    data: {},
    joinedRooms: [],
    emitted: [],
    join: jest.fn(async (room: string) => {
      sock.joinedRooms.push(room);
    }),
    leave: jest.fn(async (_room: string) => undefined),
    emit: jest.fn((event: string, payload: unknown) => {
      sock.emitted.push({ event, payload });
    }),
    disconnect: jest.fn(() => {
      if (!sock.connected) return;
      sock.connected = false;
      onDisconnect?.(sock);
    }),
  };
  return sock;
}

describe('Phase 11.3.5.6a: RealtimeGateway Per-Socket JWT Expiry Timer', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-27T12:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  function createGateway(authenticateTokenImpl: (token: string | undefined) => Promise<RealtimePrincipal>) {
    const prisma = {
      $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn({})),
    };
    const wsAuth = {
      authenticateToken: jest.fn(authenticateTokenImpl),
    } as unknown as WsAuthService;
    const registry = new ConnectionRegistryService();
    const roomAuthorizer = {
      authorizeUserRoom: jest.fn((principal: RealtimePrincipal, userId: string) => {
        if (principal.userId !== userId) throw new Error('FORBIDDEN');
        return `user:${userId}`;
      }),
    } as unknown as RoomAuthorizerService;

    const gateway = new RealtimeGateway(prisma as never, wsAuth, registry, roomAuthorizer);
    gateway.setNowMsForTesting(() => Date.now());
    return { gateway, wsAuth, registry, roomAuthorizer };
  }

  it('1. Socket disconnects exactly when JWT expires without incoming events', async () => {
    const expSec = Math.floor(Date.now() / 1000) + 30;
    const { gateway, registry } = createGateway(async () => ({
      userId: 'u-1',
      role: UserRole.CAPTAIN,
      permissions: [],
      sessionId: 'sess-1',
      jwtExp: expSec,
    }));

    const sock = makeMockSocket('sock-1');
    await gateway.handleConnection(sock as unknown as Socket);

    expect(sock.connected).toBe(true);
    expect(registry.getActiveCount('u-1')).toBe(1);

    jest.advanceTimersByTime(29_999);
    expect(sock.connected).toBe(true);

    jest.advanceTimersByTime(1);
    expect(sock.connected).toBe(false);
    expect(sock.emitted).toContainEqual({ event: 'realtime:error', payload: { code: 'TOKEN_EXPIRED' } });
    expect(registry.getActiveCount('u-1')).toBe(0);
    gateway.onModuleDestroy();
  });

  it('2. Socket remains connected before expiration', async () => {
    const expSec = Math.floor(Date.now() / 1000) + 60;
    const { gateway, registry } = createGateway(async () => ({
      userId: 'u-2',
      role: UserRole.CUSTOMER,
      permissions: [],
      sessionId: 'sess-2',
      jwtExp: expSec,
    }));

    const sock = makeMockSocket('sock-2');
    await gateway.handleConnection(sock as unknown as Socket);

    jest.advanceTimersByTime(59_000);
    expect(sock.connected).toBe(true);
    expect(registry.getActiveCount('u-2')).toBe(1);
    gateway.onModuleDestroy();
  });

  it('3. Already-expired JWT is rejected or disconnected immediately without scheduling timer', async () => {
    const expSec = Math.floor(Date.now() / 1000) - 5;
    const { gateway, registry } = createGateway(async () => ({
      userId: 'u-3',
      role: UserRole.CAPTAIN,
      permissions: [],
      sessionId: 'sess-3',
      jwtExp: expSec,
    }));

    const sock = makeMockSocket('sock-3');
    await gateway.handleConnection(sock as unknown as Socket);

    expect(sock.connected).toBe(false);
    expect(sock.emitted).toContainEqual({
      event: 'realtime:error',
      payload: { code: 'INVALID_OR_EXPIRED_TOKEN' },
    });
    expect(gateway.getActiveExpiryTimerCount()).toBe(0);
    expect(registry.getActiveCount('u-3')).toBe(0);
  });

  it('4. Socket disconnect cancels its expiry timer', async () => {
    const expSec = Math.floor(Date.now() / 1000) + 45;
    const { gateway, registry } = createGateway(async () => ({
      userId: 'u-4',
      role: UserRole.CAPTAIN,
      permissions: [],
      sessionId: 'sess-4',
      jwtExp: expSec,
    }));

    const sock = makeMockSocket('sock-4');
    await gateway.handleConnection(sock as unknown as Socket);
    expect(gateway.getActiveExpiryTimerCount()).toBe(1);

    gateway.handleDisconnect(sock as unknown as Socket);
    expect(gateway.getActiveExpiryTimerCount()).toBe(0);
    expect(registry.getActiveCount('u-4')).toBe(0);
  });

  it('5. Session revocation cancels or safely invalidates the expiry timer', async () => {
    const expSec = Math.floor(Date.now() / 1000) + 45;
    const { gateway, registry } = createGateway(async () => ({
      userId: 'u-5',
      role: UserRole.CAPTAIN,
      permissions: [],
      sessionId: 'sess-revoked',
      jwtExp: expSec,
    }));

    const sock = makeMockSocket('sock-5', 'tok-5', (s) => gateway.handleDisconnect(s as unknown as Socket));
    await gateway.handleConnection(sock as unknown as Socket);
    expect(gateway.getActiveExpiryTimerCount()).toBe(1);

    const disconnected = registry.disconnectSession('sess-revoked', 'SESSION_REVOKED');
    expect(disconnected).toBe(1);
    expect(sock.connected).toBe(false);
    expect(gateway.getActiveExpiryTimerCount()).toBe(0);

    // Advancing past expiration must not emit TOKEN_EXPIRED on already-revoked socket
    jest.advanceTimersByTime(50_000);
    expect(sock.emitted.some((e) => (e.payload as { code?: string })?.code === 'TOKEN_EXPIRED')).toBe(false);
  });

  it('6. User suspension invalidates the relevant connections and timers', async () => {
    const expSec = Math.floor(Date.now() / 1000) + 45;
    const { gateway, registry } = createGateway(async () => ({
      userId: 'u-suspended',
      role: UserRole.CAPTAIN,
      permissions: [],
      sessionId: 'sess-6',
      jwtExp: expSec,
    }));

    const s1 = makeMockSocket('sock-6a', 'tok-6a', (s) => gateway.handleDisconnect(s as unknown as Socket));
    const s2 = makeMockSocket('sock-6b', 'tok-6b', (s) => gateway.handleDisconnect(s as unknown as Socket));
    await gateway.handleConnection(s1 as unknown as Socket);
    await gateway.handleConnection(s2 as unknown as Socket);
    expect(gateway.getActiveExpiryTimerCount()).toBe(2);

    const count = registry.disconnectUser('u-suspended', 'ACCOUNT_SUSPENDED');
    expect(count).toBe(2);
    expect(s1.connected).toBe(false);
    expect(s2.connected).toBe(false);
    expect(gateway.getActiveExpiryTimerCount()).toBe(0);
  });

  it('7. An old timer cannot disconnect a newer authenticated socket with reused socket id', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    let currentExp = nowSec + 10;
    const { gateway } = createGateway(async () => ({
      userId: 'u-7',
      role: UserRole.CAPTAIN,
      permissions: [],
      sessionId: 'sess-7',
      jwtExp: currentExp,
    }));

    const oldSock = makeMockSocket('reused-id', 'tok-old');
    await gateway.handleConnection(oldSock as unknown as Socket);

    // Reconnect with same socket id and longer-lived token without waiting for old timer
    currentExp = nowSec + 100;
    const newSock = makeMockSocket('reused-id', 'tok-new');
    await gateway.handleConnection(newSock as unknown as Socket);

    // Advance past old expiry (10s) -> newer socket must stay connected
    jest.advanceTimersByTime(15_000);
    expect(newSock.connected).toBe(true);

    // Advance past new expiry (100s) -> newer socket disconnects cleanly
    jest.advanceTimersByTime(85_000);
    expect(newSock.connected).toBe(false);
  });

  it('8. Multiple sockets for one user have independent timers', async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const { gateway, registry } = createGateway(async (token) => ({
      userId: 'u-8',
      role: UserRole.CAPTAIN,
      permissions: [],
      sessionId: token === 'tok-short' ? 'sess-a' : 'sess-b',
      jwtExp: token === 'tok-short' ? nowSec + 10 : nowSec + 50,
    }));

    const shortSock = makeMockSocket('sock-short', 'tok-short');
    const longSock = makeMockSocket('sock-long', 'tok-long');
    await gateway.handleConnection(shortSock as unknown as Socket);
    await gateway.handleConnection(longSock as unknown as Socket);
    expect(registry.getActiveCount('u-8')).toBe(2);

    jest.advanceTimersByTime(10_000);
    expect(shortSock.connected).toBe(false);
    expect(longSock.connected).toBe(true);
    expect(registry.getActiveCount('u-8')).toBe(1);

    jest.advanceTimersByTime(40_000);
    expect(longSock.connected).toBe(false);
    expect(registry.getActiveCount('u-8')).toBe(0);
  });

  it('9. Timer re-arming works for expiration beyond MAX_JS_TIMER_DELAY_MS', async () => {
    const totalMs = MAX_JS_TIMER_DELAY_MS + 5_000;
    const expSec = Math.floor((Date.now() + totalMs) / 1000);
    const { gateway } = createGateway(async () => ({
      userId: 'u-9',
      role: UserRole.CAPTAIN,
      permissions: [],
      sessionId: 'sess-9',
      jwtExp: expSec,
    }));

    const sock = makeMockSocket('sock-long-exp');
    await gateway.handleConnection(sock as unknown as Socket);

    // Advance by MAX_JS_TIMER_DELAY_MS -> socket must STILL be connected and timer re-armed
    jest.advanceTimersByTime(MAX_JS_TIMER_DELAY_MS);
    expect(sock.connected).toBe(true);
    expect(gateway.getActiveExpiryTimerCount()).toBe(1);

    // Advance remaining 5s -> now expired and disconnected
    jest.advanceTimersByTime(5_000);
    expect(sock.connected).toBe(false);
    expect(sock.emitted).toContainEqual({ event: 'realtime:error', payload: { code: 'TOKEN_EXPIRED' } });
  });

  it('10. revalidateOnEvent remains functional and disconnects on expired/revoked token', async () => {
    const userId = '10101010-1010-4010-8010-101010101010';
    const nowSec = Math.floor(Date.now() / 1000);
    let rejectNext = false;
    const { gateway, registry } = createGateway(async () => {
      if (rejectNext) {
        throw new WsAuthException('SESSION_REVOKED', 'Revoked');
      }
      return {
        userId,
        role: UserRole.CAPTAIN,
        permissions: [],
        sessionId: 'sess-10',
        jwtExp: nowSec + 60,
      };
    });

    const sock = makeMockSocket('sock-10');
    await gateway.handleConnection(sock as unknown as Socket);
    const okRes = await gateway.handleJoinUserRoom(sock as unknown as Socket, { userId });
    expect(okRes).toEqual({ ok: true, room: `user:${userId}` });

    rejectNext = true;
    const failRes = await gateway.handleJoinUserRoom(sock as unknown as Socket, { userId });
    expect(failRes).toEqual({ ok: false, code: 'SESSION_REVOKED' });
    expect(sock.connected).toBe(false);
    expect(gateway.getActiveExpiryTimerCount()).toBe(0);
    expect(registry.getActiveCount(userId)).toBe(0);
  });

  it('11. Timer cleanup occurs during gateway/module shutdown', async () => {
    const expSec = Math.floor(Date.now() / 1000) + 120;
    const { gateway } = createGateway(async () => ({
      userId: 'u-11',
      role: UserRole.CAPTAIN,
      permissions: [],
      sessionId: 'sess-11',
      jwtExp: expSec,
    }));

    const sock = makeMockSocket('sock-11');
    await gateway.handleConnection(sock as unknown as Socket);
    expect(gateway.getActiveExpiryTimerCount()).toBe(1);

    gateway.onModuleDestroy();
    expect(gateway.getActiveExpiryTimerCount()).toBe(0);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('12. Duplicate timer callbacks cannot perform duplicate lifecycle actions', async () => {
    const expSec = Math.floor(Date.now() / 1000) + 10;
    const { gateway } = createGateway(async () => ({
      userId: 'u-12',
      role: UserRole.CAPTAIN,
      permissions: [],
      sessionId: 'sess-12',
      jwtExp: expSec,
    }));

    const sock = makeMockSocket('sock-12');
    await gateway.handleConnection(sock as unknown as Socket);

    // Invoke private expiry handler twice with same generation -> second call is a no-op
    const entry = (gateway as unknown as { expiryTimers: Map<string, { generation: number; jwtExpMs: number }> }).expiryTimers.get('sock-12')!;
    const fn = (gateway as unknown as { handleJwtTimerExpired: (c: Socket, exp: number, gen: number) => void }).handleJwtTimerExpired.bind(gateway);
    fn(sock as unknown as Socket, entry.jwtExpMs, entry.generation);
    fn(sock as unknown as Socket, entry.jwtExpMs, entry.generation);

    expect(sock.disconnect).toHaveBeenCalledTimes(1);
    expect(sock.emitted.filter((e) => (e.payload as { code?: string })?.code === 'TOKEN_EXPIRED')).toHaveLength(1);
  });
});
