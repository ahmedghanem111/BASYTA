import { Injectable, Logger } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import {
  MAX_ADMIN_LOCATIONS_ROOMS_PER_SOCKET,
  MAX_ORDER_LOCATION_ROOMS_PER_SOCKET,
} from './realtime.types';

export const MAX_CONCURRENT_SOCKETS_PER_USER = 5;

export interface ManagedSocketHandle {
  id: string;
  connected: boolean;
  emit: (event: string, payload: unknown) => void;
  disconnect: (close?: boolean) => void;
  leave?: (room: string) => void | Promise<void>;
}

interface TrackedConnection {
  socketId: string;
  userId: string;
  sessionId?: string;
  role?: UserRole;
  socket: ManagedSocketHandle;
  connectedAt: number;
  adminLocationRooms: Set<string>;
  orderLocationRooms: Set<string>;
}

/**
 * Tracks active Socket.IO connections per authenticated userId and sessionId.
 *
 * Single-Process Limitation:
 * Uses in-memory Maps; enforces the 5-connection limit within a single API instance only.
 * Horizontal scaling across multiple API instances will require a shared store (e.g., Redis)
 * and @socket.io/redis-adapter.
 */
@Injectable()
export class ConnectionRegistryService {
  private readonly logger = new Logger(ConnectionRegistryService.name);
  private readonly bySocketId = new Map<string, TrackedConnection>();
  private readonly socketsByUser = new Map<string, Set<string>>();
  private readonly socketsBySession = new Map<string, Set<string>>();

  tryAcquireSlot(
    userId: string,
    socket: ManagedSocketHandle,
    sessionId?: string,
    role?: UserRole,
  ): { allowed: true; activeCount: number } | { allowed: false; code: 'CONNECTION_LIMIT_EXCEEDED' } {
    // Clean up any stale/disconnected sockets for this user before checking limit
    this.cleanupStaleForUser(userId);

    const existing = this.socketsByUser.get(userId);
    if (existing && existing.size >= MAX_CONCURRENT_SOCKETS_PER_USER) {
      return { allowed: false, code: 'CONNECTION_LIMIT_EXCEEDED' };
    }

    const record: TrackedConnection = {
      socketId: socket.id,
      userId,
      sessionId,
      role,
      socket,
      connectedAt: Date.now(),
      adminLocationRooms: new Set<string>(),
      orderLocationRooms: new Set<string>(),
    };

    this.bySocketId.set(socket.id, record);

    const userSet = existing ?? new Set<string>();
    userSet.add(socket.id);
    this.socketsByUser.set(userId, userSet);

    if (sessionId) {
      const sessSet = this.socketsBySession.get(sessionId) ?? new Set<string>();
      sessSet.add(socket.id);
      this.socketsBySession.set(sessionId, sessSet);
    }

    return { allowed: true, activeCount: userSet.size };
  }

  releaseSocket(socketId: string): void {
    const record = this.bySocketId.get(socketId);
    if (!record) return;

    this.bySocketId.delete(socketId);

    const userSet = this.socketsByUser.get(record.userId);
    if (userSet) {
      userSet.delete(socketId);
      if (userSet.size === 0) {
        this.socketsByUser.delete(record.userId);
      }
    }

    if (record.sessionId) {
      const sessSet = this.socketsBySession.get(record.sessionId);
      if (sessSet) {
        sessSet.delete(socketId);
        if (sessSet.size === 0) {
          this.socketsBySession.delete(record.sessionId);
        }
      }
    }

    record.adminLocationRooms.clear();
    record.orderLocationRooms.clear();
  }

  subscribeAdminLocationRoom(
    socketId: string,
    room: string,
  ): { allowed: true; alreadySubscribed: boolean } | { allowed: false; code: 'LOCATION_SUBSCRIPTION_LIMIT_EXCEEDED' | 'UNAUTHORIZED' } {
    const record = this.bySocketId.get(socketId);
    if (!record) {
      return { allowed: false, code: 'UNAUTHORIZED' };
    }
    if (record.adminLocationRooms.has(room)) {
      return { allowed: true, alreadySubscribed: true };
    }
    if (record.adminLocationRooms.size >= MAX_ADMIN_LOCATIONS_ROOMS_PER_SOCKET) {
      return { allowed: false, code: 'LOCATION_SUBSCRIPTION_LIMIT_EXCEEDED' };
    }
    record.adminLocationRooms.add(room);
    return { allowed: true, alreadySubscribed: false };
  }

  unsubscribeAdminLocationRoom(socketId: string, room: string): void {
    this.bySocketId.get(socketId)?.adminLocationRooms.delete(room);
  }

  subscribeOrderLocationRoom(
    socketId: string,
    room: string,
  ): { allowed: true; alreadySubscribed: boolean; count: number } | { allowed: false; code: 'LOCATION_SUBSCRIPTION_LIMIT_EXCEEDED' | 'UNAUTHORIZED' } {
    const record = this.bySocketId.get(socketId);
    if (!record) {
      return { allowed: false, code: 'UNAUTHORIZED' };
    }
    if (record.orderLocationRooms.has(room)) {
      return { allowed: true, alreadySubscribed: true, count: record.orderLocationRooms.size };
    }
    if (record.orderLocationRooms.size >= MAX_ORDER_LOCATION_ROOMS_PER_SOCKET) {
      return { allowed: false, code: 'LOCATION_SUBSCRIPTION_LIMIT_EXCEEDED' };
    }
    record.orderLocationRooms.add(room);
    return { allowed: true, alreadySubscribed: false, count: record.orderLocationRooms.size };
  }

  unsubscribeOrderLocationRoom(socketId: string, room: string): void {
    this.bySocketId.get(socketId)?.orderLocationRooms.delete(room);
  }

  getSocketLocationSubscriptions(socketId: string): { adminRooms: string[]; orderRooms: string[] } {
    const record = this.bySocketId.get(socketId);
    if (!record) {
      return { adminRooms: [], orderRooms: [] };
    }
    return {
      adminRooms: [...record.adminLocationRooms],
      orderRooms: [...record.orderLocationRooms],
    };
  }

  getAllAdminLocationSubscriberUserIds(): string[] {
    const userIds = new Set<string>();
    for (const record of this.bySocketId.values()) {
      const isPotentialAdmin = record.role === UserRole.ADMIN || record.role === undefined;
      if (isPotentialAdmin && (record.adminLocationRooms.size > 0 || record.orderLocationRooms.size > 0)) {
        userIds.add(record.userId);
      }
    }
    return [...userIds];
  }

  clearOrderLocationRoom(room: string): void {
    for (const record of this.bySocketId.values()) {
      record.orderLocationRooms.delete(room);
    }
  }

  async revokeLocationSubscriptionsForUser(userId: string, reason = 'FORBIDDEN_LOCATION_PERMISSION'): Promise<number> {
    const userSet = this.socketsByUser.get(userId);
    if (!userSet) return 0;

    let affected = 0;
    const leavePromises: Promise<unknown>[] = [];

    for (const socketId of [...userSet]) {
      const record = this.bySocketId.get(socketId);
      if (!record) continue;
      if (record.adminLocationRooms.size === 0 && record.orderLocationRooms.size === 0) {
        continue;
      }

      const roomsToLeave = [...record.adminLocationRooms, ...record.orderLocationRooms];
      record.adminLocationRooms.clear();
      record.orderLocationRooms.clear();

      for (const room of roomsToLeave) {
        try {
          const res = record.socket.leave?.(room);
          if (res && typeof (res as Promise<unknown>).then === 'function') {
            leavePromises.push((res as Promise<unknown>).catch(() => undefined));
          }
        } catch {
          // ignore transport errors
        }
      }

      try {
        record.socket.emit('realtime:error', { code: reason });
      } catch {
        // ignore transport errors
      }
      affected += 1;
    }

    if (leavePromises.length > 0) {
      await Promise.all(leavePromises);
    }

    return affected;
  }

  cleanupStaleForUser(userId: string): number {
    const userSet = this.socketsByUser.get(userId);
    if (!userSet) return 0;

    let removed = 0;
    for (const socketId of [...userSet]) {
      const record = this.bySocketId.get(socketId);
      if (!record || !record.socket.connected) {
        this.releaseSocket(socketId);
        removed += 1;
      }
    }
    return removed;
  }

  disconnectSession(sessionId: string, reason = 'SESSION_REVOKED'): number {
    const sessSet = this.socketsBySession.get(sessionId);
    if (!sessSet) return 0;

    const socketIds = [...sessSet];
    for (const socketId of socketIds) {
      const record = this.bySocketId.get(socketId);
      this.releaseSocket(socketId);
      if (record) {
        try {
          record.socket.emit('realtime:error', { code: reason });
          record.socket.disconnect(true);
        } catch {
          // Ignore transport disconnect errors on stale sockets
        }
      }
    }

    this.logger.log(
      JSON.stringify({ event: 'realtime_session_disconnected', sessionId, count: socketIds.length, reason }),
    );
    return socketIds.length;
  }

  disconnectUser(userId: string, reason = 'ACCOUNT_INVALIDATED'): number {
    const userSet = this.socketsByUser.get(userId);
    if (!userSet) return 0;

    const socketIds = [...userSet];
    for (const socketId of socketIds) {
      const record = this.bySocketId.get(socketId);
      this.releaseSocket(socketId);
      if (record) {
        try {
          record.socket.emit('realtime:error', { code: reason });
          record.socket.disconnect(true);
        } catch {
          // Ignore transport disconnect errors on stale sockets
        }
      }
    }

    this.logger.log(
      JSON.stringify({ event: 'realtime_user_disconnected', userId, count: socketIds.length, reason }),
    );
    return socketIds.length;
  }

  getActiveCount(userId: string): number {
    this.cleanupStaleForUser(userId);
    return this.socketsByUser.get(userId)?.size ?? 0;
  }

  getTotalTrackedCount(): number {
    return this.bySocketId.size;
  }
}
