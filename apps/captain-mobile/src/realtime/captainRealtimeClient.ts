import {
  OrderCancelledPayload,
  OrderCompletedPayload,
  OrderStatusChangedPayload,
  ServiceType,
  validateRealtimeEventEnvelope,
} from '@basyta/shared-types';
import { io, Socket } from 'socket.io-client';

const TERMINAL_STATUSES = new Set(['COMPLETED', 'DELIVERED', 'CANCELLED', 'EXPIRED']);

export interface RealtimeTerminalEvent {
  eventId: string;
  eventName: 'order.status_changed' | 'order.completed' | 'order.cancelled';
  orderType: ServiceType;
  orderId: string;
  status: string;
}

export type SocketFactoryFn = (
  namespaceUrl: string,
  options: {
    auth: { token: string };
    transports: string[];
    autoConnect: boolean;
    reconnection: boolean;
  },
) => Socket;

function defaultSocketFactory(
  namespaceUrl: string,
  options: {
    auth: { token: string };
    transports: string[];
    autoConnect: boolean;
    reconnection: boolean;
  },
): Socket {
  return io(namespaceUrl, options);
}

export function deriveRealtimeNamespaceUrl(apiBaseUrl: string): string {
  const base = apiBaseUrl.replace(/\/api\/v1\/?$/, '').replace(/\/$/, '');
  return `${base}/realtime`;
}

export class CaptainRealtimeClient {
  private socket: Socket | null = null;
  private currentToken: string | null = null;
  private activeOrder: { orderType: ServiceType; orderId: string } | null = null;
  private readonly seenEventIds = new Set<string>();
  private readonly terminalOrdersHandled = new Set<string>();
  private hasConnectedOnce = false;
  private connectionGeneration = 0;
  private disposed = false;

  constructor(
    private readonly apiBaseUrl: string,
    private readonly onTerminalOrderEvent: (event: RealtimeTerminalEvent) => Promise<void> | void,
    private readonly onAuthError?: (code: string) => void,
    private readonly socketFactory: SocketFactoryFn = defaultSocketFactory,
    private readonly onReconnect?: () => Promise<void> | void,
  ) {}

  isConnected(): boolean {
    return Boolean(this.socket?.connected);
  }

  getActiveSubscribedOrder(): { orderType: ServiceType; orderId: string } | null {
    return this.activeOrder ? { ...this.activeOrder } : null;
  }

  connect(accessToken: string): void {
    if (this.disposed || !accessToken) return;
    if (this.socket && this.currentToken === accessToken) {
      if (!this.socket.connected) {
        this.socket.connect();
      }
      return;
    }

    this.disconnect();
    this.currentToken = accessToken;
    this.hasConnectedOnce = false;
    const gen = ++this.connectionGeneration;
    let lastConnectedSocketInstance = false;

    const namespaceUrl = deriveRealtimeNamespaceUrl(this.apiBaseUrl);
    const sock = this.socketFactory(namespaceUrl, {
      auth: { token: accessToken },
      transports: ['websocket', 'polling'],
      autoConnect: false,
      reconnection: true,
    });

    sock.on('connect', () => {
      if (this.disposed || this.socket !== sock || gen !== this.connectionGeneration) {
        return;
      }
      if (this.activeOrder) {
        this.emitJoinOrder(this.activeOrder.orderType, this.activeOrder.orderId);
      }
      if (this.hasConnectedOnce) {
        if (!lastConnectedSocketInstance) {
          lastConnectedSocketInstance = true;
          void Promise.resolve(this.onReconnect?.()).catch(() => undefined);
        }
      } else {
        this.hasConnectedOnce = true;
        lastConnectedSocketInstance = true;
      }
    });

    sock.on('disconnect', () => {
      lastConnectedSocketInstance = false;
    });

    sock.on('realtime:error', (err: unknown) => {
      const code =
        err && typeof err === 'object' && typeof (err as { code?: unknown }).code === 'string'
          ? (err as { code: string }).code
          : 'UNAUTHORIZED';
      if (code === 'UNAUTHORIZED' || code === 'TOKEN_EXPIRED' || code === 'SESSION_REVOKED') {
        this.onAuthError?.(code);
      }
    });

    sock.on('order.status_changed', (raw: unknown) => {
      this.handleIncomingEvent(raw);
    });
    sock.on('order.completed', (raw: unknown) => {
      this.handleIncomingEvent(raw);
    });
    sock.on('order.cancelled', (raw: unknown) => {
      this.handleIncomingEvent(raw);
    });

    this.socket = sock;
    sock.connect();
  }

  subscribeOrderRoom(orderType: ServiceType, orderId: string): void {
    if (this.disposed) return;
    const prev = this.activeOrder;
    if (prev && (prev.orderType !== orderType || prev.orderId !== orderId)) {
      this.emitLeaveOrder(prev.orderType, prev.orderId);
    }
    this.activeOrder = { orderType, orderId };
    if (this.socket?.connected) {
      this.emitJoinOrder(orderType, orderId);
    }
  }

  leaveOrderRoom(orderType: ServiceType, orderId: string): void {
    if (
      this.activeOrder &&
      this.activeOrder.orderType === orderType &&
      this.activeOrder.orderId === orderId
    ) {
      this.activeOrder = null;
    }
    if (this.socket?.connected) {
      this.emitLeaveOrder(orderType, orderId);
    }
  }

  private emitJoinOrder(orderType: ServiceType, orderId: string): void {
    this.socket?.emit('join_order', { orderType, orderId }, (_ack?: unknown) => undefined);
  }

  private emitLeaveOrder(orderType: ServiceType, orderId: string): void {
    this.socket?.emit('leave_order', { orderType, orderId }, (_ack?: unknown) => undefined);
  }

  handleIncomingEvent(raw: unknown): boolean {
    if (this.disposed) return false;
    const validation = validateRealtimeEventEnvelope(raw);
    if (!validation.valid) {
      return false;
    }

    const env = validation.envelope;
    if (
      env.eventName !== 'order.status_changed' &&
      env.eventName !== 'order.completed' &&
      env.eventName !== 'order.cancelled'
    ) {
      return false;
    }

    if (this.seenEventIds.has(env.eventId)) {
      return false;
    }

    let orderType: ServiceType;
    let orderId: string;
    let status: string;

    if (env.eventName === 'order.status_changed') {
      const p = env.payload as OrderStatusChangedPayload;
      orderType = p.orderType;
      orderId = p.orderId;
      status = p.toStatus;
    } else if (env.eventName === 'order.completed') {
      const p = env.payload as OrderCompletedPayload;
      orderType = p.orderType;
      orderId = p.orderId;
      status = orderType === ServiceType.DELIVERY ? 'DELIVERED' : 'COMPLETED';
    } else {
      const p = env.payload as OrderCancelledPayload;
      orderType = p.orderType;
      orderId = p.orderId;
      status = 'CANCELLED';
    }

    if (!TERMINAL_STATUSES.has(status)) {
      return false;
    }

    // Ignore events for unrelated orders
    if (
      !this.activeOrder ||
      this.activeOrder.orderType !== orderType ||
      this.activeOrder.orderId !== orderId
    ) {
      return false;
    }

    this.seenEventIds.add(env.eventId);
    if (this.seenEventIds.size > 500) {
      const first = this.seenEventIds.values().next().value;
      if (first) this.seenEventIds.delete(first);
    }

    const orderKey = `${orderType}:${orderId}`;
    if (this.terminalOrdersHandled.has(orderKey)) {
      return false;
    }
    this.terminalOrdersHandled.add(orderKey);

    void this.onTerminalOrderEvent({
      eventId: env.eventId,
      eventName: env.eventName,
      orderType,
      orderId,
      status,
    });
    return true;
  }

  disconnect(): void {
    if (this.socket) {
      if (this.activeOrder && this.socket.connected) {
        this.emitLeaveOrder(this.activeOrder.orderType, this.activeOrder.orderId);
      }
      this.socket.removeAllListeners();
      this.socket.disconnect();
      this.socket = null;
    }
    this.currentToken = null;
  }

  dispose(): void {
    this.disposed = true;
    this.connectionGeneration += 1;
    this.activeOrder = null;
    this.seenEventIds.clear();
    this.terminalOrdersHandled.clear();
    this.disconnect();
  }
}
