import { Logger, OnModuleDestroy } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { validate } from 'class-validator';
import { Server, Socket } from 'socket.io';
import { OrderType } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { ConnectionRegistryService } from './connection-registry.service';
import {
  acquireAdminLocationPermissionSharedLock,
  DEFAULT_COORDINATION_LOCK_TIMEOUT_MS,
} from './permission-coordination.util';
import {
  ADMIN_LOCATIONS_ROOM,
  formatLocationOrderRoom,
  formatUserRoom,
  JoinOrderRoomDto,
  JoinUserRoomDto,
  RealtimePrincipal,
  SocketAuthState,
} from './realtime.types';
import { RoomAuthorizerService, WsForbiddenException } from './room-authorizer.service';
import { WsAuthException, WsAuthService } from './ws-auth.service';

export const MAX_JS_TIMER_DELAY_MS = 2_147_483_647;

interface SocketExpiryTimerEntry {
  generation: number;
  timer: ReturnType<typeof setTimeout>;
  jwtExpMs: number;
  userId: string;
  sessionId?: string;
}

@WebSocketGateway({
  namespace: '/realtime',
  cors: {
    origin: true,
    credentials: true,
  },
})
export class RealtimeGateway implements OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy {
  private readonly logger = new Logger(RealtimeGateway.name);
  private lockTimeoutMs = DEFAULT_COORDINATION_LOCK_TIMEOUT_MS;
  private beforeJoinHookForTesting: (() => Promise<void>) | null = null;
  private nowMsFn: () => number = () => Date.now();
  private socketGenerationCounter = 0;
  private readonly expiryTimers = new Map<string, SocketExpiryTimerEntry>();

  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly prisma: PrismaService,
    private readonly wsAuth: WsAuthService,
    private readonly registry: ConnectionRegistryService,
    private readonly roomAuthorizer: RoomAuthorizerService,
  ) {}

  setLockTimeoutForTesting(timeoutMs: number): void {
    this.lockTimeoutMs = timeoutMs;
  }

  setBeforeJoinHookForTesting(hook: (() => Promise<void>) | null): void {
    this.beforeJoinHookForTesting = hook;
  }

  setNowMsForTesting(fn: (() => number) | null): void {
    this.nowMsFn = fn ?? (() => Date.now());
  }

  getActiveExpiryTimerCount(): number {
    return this.expiryTimers.size;
  }

  onModuleDestroy(): void {
    for (const socketId of [...this.expiryTimers.keys()]) {
      this.clearJwtExpiryTimer(socketId);
    }
  }

  private clearJwtExpiryTimer(socketId: string): void {
    const entry = this.expiryTimers.get(socketId);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.expiryTimers.delete(socketId);
  }

  private scheduleJwtExpiryTimer(client: Socket, principal: RealtimePrincipal): boolean {
    this.clearJwtExpiryTimer(client.id);
    const jwtExpMs = principal.jwtExp * 1000;
    const remainingMs = jwtExpMs - this.nowMsFn();

    if (!Number.isFinite(jwtExpMs) || remainingMs <= 0) {
      client.emit('realtime:error', { code: 'INVALID_OR_EXPIRED_TOKEN' });
      this.registry.releaseSocket(client.id);
      client.disconnect(true);
      return false;
    }

    const generation = ++this.socketGenerationCounter;
    this.armJwtExpiryTimer(client, principal.userId, principal.sessionId, jwtExpMs, generation);
    return true;
  }

  private armJwtExpiryTimer(
    client: Socket,
    userId: string,
    sessionId: string | undefined,
    jwtExpMs: number,
    generation: number,
  ): void {
    const remainingMs = jwtExpMs - this.nowMsFn();
    if (remainingMs <= 0) {
      this.handleJwtTimerExpired(client, jwtExpMs, generation);
      return;
    }

    const delayMs = Math.min(MAX_JS_TIMER_DELAY_MS, Math.max(1, remainingMs));
    const timer = setTimeout(() => {
      const current = this.expiryTimers.get(client.id);
      if (!current || current.generation !== generation || current.timer !== timer) {
        return;
      }
      const leftMs = jwtExpMs - this.nowMsFn();
      if (leftMs > 0) {
        this.armJwtExpiryTimer(client, userId, sessionId, jwtExpMs, generation);
        return;
      }
      this.handleJwtTimerExpired(client, jwtExpMs, generation);
    }, delayMs);

    this.expiryTimers.set(client.id, {
      generation,
      timer,
      jwtExpMs,
      userId,
      sessionId,
    });
  }

  private handleJwtTimerExpired(client: Socket, jwtExpMs: number, generation: number): void {
    const current = this.expiryTimers.get(client.id);
    if (!current || current.generation !== generation || current.jwtExpMs !== jwtExpMs) {
      return;
    }
    this.expiryTimers.delete(client.id);
    this.registry.releaseSocket(client.id);
    if (client.connected) {
      try {
        client.emit('realtime:error', { code: 'TOKEN_EXPIRED' });
        client.disconnect(true);
      } catch {
        // Ignore transport errors during forced disconnect
      }
    }
  }

  private extractToken(client: Socket): string | undefined {
    const authToken = client.handshake.auth?.token;
    if (typeof authToken === 'string' && authToken.trim().length > 0) {
      return authToken.startsWith('Bearer ') ? authToken.slice(7).trim() : authToken.trim();
    }
    const header = client.handshake.headers?.authorization;
    if (typeof header === 'string' && header.startsWith('Bearer ')) {
      return header.slice(7).trim();
    }
    return undefined;
  }

  async handleConnection(client: Socket): Promise<void> {
    try {
      const token = this.extractToken(client);
      const principal = await this.wsAuth.authenticateToken(token);

      if (!client.connected) {
        return;
      }

      const slot = this.registry.tryAcquireSlot(
        principal.userId,
        {
          id: client.id,
          connected: client.connected,
          emit: (event, payload) => client.emit(event, payload),
          disconnect: (close) => client.disconnect(close),
          leave: (room) => client.leave(room),
        },
        principal.sessionId,
        principal.role,
      );

      if (!slot.allowed) {
        this.logger.warn(
          JSON.stringify({
            event: 'realtime_connection_rejected',
            reason: slot.code,
            userId: principal.userId,
          }),
        );
        client.emit('realtime:error', { code: slot.code });
        client.disconnect(true);
        return;
      }

      const authState: SocketAuthState = {
        token: token!,
        principal,
      };
      (client.data as { auth?: SocketAuthState }).auth = authState;

      if (!this.scheduleJwtExpiryTimer(client, principal)) {
        return;
      }

      await client.join(formatUserRoom(principal.userId));
      if (!client.connected) {
        this.clearJwtExpiryTimer(client.id);
        this.registry.releaseSocket(client.id);
        return;
      }
      client.emit('realtime:connected', {
        userId: principal.userId,
        role: principal.role,
        activeConnections: slot.activeCount,
      });
    } catch (err) {
      const code = err instanceof WsAuthException ? err.code : 'UNAUTHORIZED';
      this.logger.warn(
        JSON.stringify({
          event: 'realtime_handshake_failed',
          code,
          socketId: client.id,
        }),
      );
      client.emit('realtime:error', { code });
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket): void {
    this.clearJwtExpiryTimer(client.id);
    this.registry.releaseSocket(client.id);
  }

  private async revalidateOnEvent(client: Socket): Promise<SocketAuthState> {
    const auth = (client.data as { auth?: SocketAuthState }).auth;
    if (!auth) {
      this.clearJwtExpiryTimer(client.id);
      client.emit('realtime:error', { code: 'UNAUTHORIZED' });
      client.disconnect(true);
      throw new WsAuthException('UNAUTHORIZED', 'Unauthenticated socket');
    }

    try {
      const refreshedPrincipal = await this.wsAuth.authenticateToken(auth.token);
      auth.principal = refreshedPrincipal;
      return auth;
    } catch (err) {
      const code = err instanceof WsAuthException ? err.code : 'UNAUTHORIZED';
      this.clearJwtExpiryTimer(client.id);
      client.emit('realtime:error', { code });
      this.registry.releaseSocket(client.id);
      client.disconnect(true);
      throw err;
    }
  }

  @SubscribeMessage('join_user_room')
  async handleJoinUserRoom(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: unknown,
  ) {
    try {
      const auth = await this.revalidateOnEvent(client);
      const dto = Object.assign(new JoinUserRoomDto(), body ?? {});
      const errors = await validate(dto);
      if (errors.length > 0) {
        return { ok: false, code: 'INVALID_PAYLOAD' };
      }

      const room = this.roomAuthorizer.authorizeUserRoom(auth.principal, dto.userId);
      await client.join(room);
      return { ok: true, room };
    } catch (err) {
      const code =
        err instanceof WsForbiddenException || err instanceof WsAuthException
          ? err.code
          : 'FORBIDDEN_USER_ROOM';
      return { ok: false, code };
    }
  }

  @SubscribeMessage('join_order')
  async handleJoinOrder(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: unknown,
  ) {
    try {
      const auth = await this.revalidateOnEvent(client);
      const dto = Object.assign(new JoinOrderRoomDto(), body ?? {});
      const errors = await validate(dto);
      if (errors.length > 0) {
        return { ok: false, code: 'INVALID_PAYLOAD' };
      }

      const room = await this.roomAuthorizer.authorizeOrderRoom(
        auth.principal,
        dto.orderType,
        dto.orderId,
      );
      await client.join(room);
      return { ok: true, room };
    } catch (err) {
      const code =
        err instanceof WsForbiddenException || err instanceof WsAuthException
          ? err.code
          : 'FORBIDDEN_ORDER_ROOM';
      return { ok: false, code };
    }
  }

  @SubscribeMessage('leave_order')
  async handleLeaveOrder(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: unknown,
  ) {
    try {
      await this.revalidateOnEvent(client);
      const dto = Object.assign(new JoinOrderRoomDto(), body ?? {});
      const errors = await validate(dto);
      if (errors.length > 0) {
        return { ok: false, code: 'INVALID_PAYLOAD' };
      }

      const room = `order:${dto.orderType}:${dto.orderId}`;
      await client.leave(room);
      return { ok: true, room };
    } catch (err) {
      const code = err instanceof WsAuthException ? err.code : 'UNAUTHORIZED';
      return { ok: false, code };
    }
  }

  @SubscribeMessage('join_monitoring')
  async handleJoinMonitoring(@ConnectedSocket() client: Socket) {
    try {
      const auth = await this.revalidateOnEvent(client);
      const room = this.roomAuthorizer.authorizeMonitoringRoom(auth.principal);
      await client.join(room);
      return { ok: true, room };
    } catch (err) {
      const code =
        err instanceof WsForbiddenException || err instanceof WsAuthException
          ? err.code
          : 'FORBIDDEN_MONITORING_PERMISSION';
      return { ok: false, code };
    }
  }

  @SubscribeMessage('join_order_location')
  async handleJoinOrderLocation(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: unknown,
  ) {
    try {
      const auth = (client.data as { auth?: SocketAuthState }).auth;
      if (!auth) {
        client.emit('realtime:error', { code: 'UNAUTHORIZED' });
        client.disconnect(true);
        return { ok: false, code: 'UNAUTHORIZED' };
      }

      const dto = Object.assign(new JoinOrderRoomDto(), body ?? {});
      const errors = await validate(dto);
      if (errors.length > 0) {
        return { ok: false, code: 'INVALID_PAYLOAD' };
      }

      if (this.beforeJoinHookForTesting) {
        await this.beforeJoinHookForTesting();
      }

      return await this.prisma.$transaction(
        async (tx) => {
          await acquireAdminLocationPermissionSharedLock(tx, this.lockTimeoutMs);

          let refreshedPrincipal;
          try {
            refreshedPrincipal = await this.wsAuth.authenticateToken(auth.token, tx);
            auth.principal = refreshedPrincipal;
          } catch (err) {
            const code = err instanceof WsAuthException ? err.code : 'UNAUTHORIZED';
            client.emit('realtime:error', { code });
            this.registry.releaseSocket(client.id);
            client.disconnect(true);
            return { ok: false, code };
          }

          const room = await this.roomAuthorizer.authorizeOrderLocationRoom(
            refreshedPrincipal,
            dto.orderType,
            dto.orderId,
            tx,
          );

          if (!client.connected) {
            return { ok: false, code: 'SOCKET_DISCONNECTED' };
          }

          const sub = this.registry.subscribeOrderLocationRoom(client.id, room);
          if (!sub.allowed) {
            return { ok: false, code: sub.code };
          }

          if (!sub.alreadySubscribed) {
            await client.join(room);
          }
          return { ok: true, room };
        },
        { timeout: 10_000 },
      );
    } catch (err) {
      if (err instanceof WsForbiddenException || err instanceof WsAuthException) {
        return { ok: false, code: err.code };
      }
      this.logger.warn(
        JSON.stringify({
          event: 'join_order_location_coordination_failed',
          socketId: client.id,
          error: err instanceof Error ? err.message : 'Unknown',
        }),
      );
      return { ok: false, code: 'COORDINATION_UNAVAILABLE' };
    }
  }

  @SubscribeMessage('leave_order_location')
  async handleLeaveOrderLocation(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: unknown,
  ) {
    try {
      await this.revalidateOnEvent(client);
      const dto = Object.assign(new JoinOrderRoomDto(), body ?? {});
      const errors = await validate(dto);
      if (errors.length > 0) {
        return { ok: false, code: 'INVALID_PAYLOAD' };
      }

      const room = formatLocationOrderRoom(dto.orderType, dto.orderId);
      this.registry.unsubscribeOrderLocationRoom(client.id, room);
      await client.leave(room);
      return { ok: true, room };
    } catch (err) {
      const code = err instanceof WsAuthException ? err.code : 'UNAUTHORIZED';
      return { ok: false, code };
    }
  }

  @SubscribeMessage('join_admin_locations')
  async handleJoinAdminLocations(@ConnectedSocket() client: Socket) {
    try {
      const auth = (client.data as { auth?: SocketAuthState }).auth;
      if (!auth) {
        client.emit('realtime:error', { code: 'UNAUTHORIZED' });
        client.disconnect(true);
        return { ok: false, code: 'UNAUTHORIZED' };
      }

      if (this.beforeJoinHookForTesting) {
        await this.beforeJoinHookForTesting();
      }

      return await this.prisma.$transaction(
        async (tx) => {
          await acquireAdminLocationPermissionSharedLock(tx, this.lockTimeoutMs);

          let refreshedPrincipal;
          try {
            refreshedPrincipal = await this.wsAuth.authenticateToken(auth.token, tx);
            auth.principal = refreshedPrincipal;
          } catch (err) {
            const code = err instanceof WsAuthException ? err.code : 'UNAUTHORIZED';
            client.emit('realtime:error', { code });
            this.registry.releaseSocket(client.id);
            client.disconnect(true);
            return { ok: false, code };
          }

          const room = this.roomAuthorizer.authorizeAdminLocationRoom(refreshedPrincipal);
          if (!client.connected) {
            return { ok: false, code: 'SOCKET_DISCONNECTED' };
          }

          const sub = this.registry.subscribeAdminLocationRoom(client.id, room);
          if (!sub.allowed) {
            return { ok: false, code: sub.code };
          }

          if (!sub.alreadySubscribed) {
            await client.join(room);
          }
          return { ok: true, room };
        },
        { timeout: 10_000 },
      );
    } catch (err) {
      if (err instanceof WsForbiddenException || err instanceof WsAuthException) {
        return { ok: false, code: err.code };
      }
      this.logger.warn(
        JSON.stringify({
          event: 'join_admin_locations_coordination_failed',
          socketId: client.id,
          error: err instanceof Error ? err.message : 'Unknown',
        }),
      );
      return { ok: false, code: 'COORDINATION_UNAVAILABLE' };
    }
  }

  @SubscribeMessage('leave_admin_locations')
  async handleLeaveAdminLocations(@ConnectedSocket() client: Socket) {
    try {
      await this.revalidateOnEvent(client);
      this.registry.unsubscribeAdminLocationRoom(client.id, ADMIN_LOCATIONS_ROOM);
      await client.leave(ADMIN_LOCATIONS_ROOM);
      return { ok: true, room: ADMIN_LOCATIONS_ROOM };
    } catch (err) {
      const code = err instanceof WsAuthException ? err.code : 'UNAUTHORIZED';
      return { ok: false, code };
    }
  }

  evictOrderLocationRoom(orderType: OrderType, orderId: string): void {
    const room = formatLocationOrderRoom(orderType, orderId);
    this.registry.clearOrderLocationRoom(room);
    if (this.server) {
      this.server.in(room).socketsLeave(room);
    }
  }
}
