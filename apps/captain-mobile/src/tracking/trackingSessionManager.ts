import { ServiceType } from '@basyta/shared-types';

export type TrackingSessionStatus = 'ACTIVE' | 'STOPPED' | 'TERMINAL';

export interface TrackingSessionState {
  trackingSessionId: string;
  orderType: ServiceType;
  orderId: string;
  captainId: string;
  nextSequence: number;
  status: TrackingSessionStatus;
  createdAtMs: number;
}

export interface SessionPersistenceAdapter {
  loadSessions(): Promise<{
    sessions: TrackingSessionState[];
    terminalOrderKeys: string[];
  }>;
  saveSessions(state: {
    sessions: TrackingSessionState[];
    terminalOrderKeys: string[];
  }): Promise<void>;
}

export class InMemorySessionPersistence implements SessionPersistenceAdapter {
  private sessions: TrackingSessionState[] = [];
  private terminalOrderKeys: string[] = [];

  async loadSessions() {
    return {
      sessions: this.sessions.map((s) => ({ ...s })),
      terminalOrderKeys: [...this.terminalOrderKeys],
    };
  }

  async saveSessions(state: { sessions: TrackingSessionState[]; terminalOrderKeys: string[] }) {
    this.sessions = state.sessions.map((s) => ({ ...s }));
    this.terminalOrderKeys = [...state.terminalOrderKeys];
  }
}

function generateUuidV4(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export class TrackingSessionManager {
  private sessions = new Map<string, TrackingSessionState>();
  private terminalOrderKeys = new Set<string>();
  private initialized = false;

  constructor(private readonly persistence: SessionPersistenceAdapter = new InMemorySessionPersistence()) {}

  private orderKey(orderType: ServiceType, orderId: string): string {
    return `${orderType}:${orderId}`;
  }

  async restore(): Promise<void> {
    const loaded = await this.persistence.loadSessions();
    this.sessions = new Map(loaded.sessions.map((s) => [s.trackingSessionId, { ...s }]));
    this.terminalOrderKeys = new Set(loaded.terminalOrderKeys);
    this.initialized = true;
  }

  private async persist(): Promise<void> {
    await this.persistence.saveSessions({
      sessions: [...this.sessions.values()],
      terminalOrderKeys: [...this.terminalOrderKeys],
    });
  }

  async startSession(
    orderType: ServiceType,
    orderId: string,
    captainId: string,
    nowMs: number = Date.now(),
  ): Promise<TrackingSessionState> {
    if (!this.initialized) {
      await this.restore();
    }
    const key = this.orderKey(orderType, orderId);
    if (this.terminalOrderKeys.has(key)) {
      throw new Error('TERMINAL_ORDER_SESSION_FORBIDDEN');
    }

    // If an active session already exists for this exact order+captain, resume it
    for (const s of this.sessions.values()) {
      if (s.status === 'ACTIVE' && s.orderType === orderType && s.orderId === orderId && s.captainId === captainId) {
        return { ...s };
      }
    }

    // Stop any previous active session while preserving its unsent buffered points
    for (const s of this.sessions.values()) {
      if (s.status === 'ACTIVE') {
        s.status = 'STOPPED';
      }
    }

    const created: TrackingSessionState = {
      trackingSessionId: generateUuidV4(),
      orderType,
      orderId,
      captainId,
      nextSequence: 1,
      status: 'ACTIVE',
      createdAtMs: nowMs,
    };
    this.sessions.set(created.trackingSessionId, created);
    await this.persist();
    return { ...created };
  }

  getActiveSession(): TrackingSessionState | null {
    for (const s of this.sessions.values()) {
      if (s.status === 'ACTIVE') return { ...s };
    }
    return null;
  }

  getSession(trackingSessionId: string): TrackingSessionState | null {
    const s = this.sessions.get(trackingSessionId);
    return s ? { ...s } : null;
  }

  async allocateNextSequence(trackingSessionId: string): Promise<number | null> {
    const s = this.sessions.get(trackingSessionId);
    if (!s || s.status !== 'ACTIVE') return null;
    const seq = s.nextSequence;
    s.nextSequence += 1;
    await this.persist();
    return seq;
  }

  async markTerminal(orderType: ServiceType, orderId: string): Promise<string[]> {
    const key = this.orderKey(orderType, orderId);
    this.terminalOrderKeys.add(key);
    const affectedSessionIds: string[] = [];
    for (const s of this.sessions.values()) {
      if (s.orderType === orderType && s.orderId === orderId && s.status !== 'TERMINAL') {
        s.status = 'TERMINAL';
        affectedSessionIds.push(s.trackingSessionId);
      }
    }
    await this.persist();
    return affectedSessionIds;
  }

  isOrderTerminal(orderType: ServiceType, orderId: string): boolean {
    return this.terminalOrderKeys.has(this.orderKey(orderType, orderId));
  }
}
