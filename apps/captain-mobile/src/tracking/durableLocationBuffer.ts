import {
  BatchLocationUploadRequest,
  LocationBatchPointInput,
  ServiceType,
  TRACKING_LIMITS,
} from '@basyta/shared-types';

export interface BufferedPointRecord extends LocationBatchPointInput {
  trackingSessionId: string;
  orderType: ServiceType;
  orderId: string;
  captainId: string;
  capturedAtMs: number;
  createdAtMs: number;
}

export interface BufferDiagnosticEntry {
  trackingSessionId: string | null;
  reason: string;
  count: number;
  recordedAtMs: number;
}

export interface BufferPersistenceAdapter {
  loadPoints(): Promise<BufferedPointRecord[]>;
  savePoints(points: BufferedPointRecord[]): Promise<void>;
}

export class InMemoryBufferPersistence implements BufferPersistenceAdapter {
  private rows: BufferedPointRecord[] = [];

  async loadPoints(): Promise<BufferedPointRecord[]> {
    return this.rows.map((r) => ({ ...r }));
  }

  async savePoints(points: BufferedPointRecord[]): Promise<void> {
    this.rows = points.map((r) => ({ ...r }));
  }
}

function utf8ByteLength(str: string): number {
  return new TextEncoder().encode(str).length;
}

export class DurableLocationBuffer {
  private points: BufferedPointRecord[] = [];
  private diagnostics: BufferDiagnosticEntry[] = [];
  private initialized = false;

  constructor(private readonly persistence: BufferPersistenceAdapter = new InMemoryBufferPersistence()) {}

  async restore(): Promise<void> {
    this.points = await this.persistence.loadPoints();
    this.points.sort((a, b) => a.createdAtMs - b.createdAtMs || a.locationSequence - b.locationSequence);
    this.initialized = true;
  }

  private async persist(): Promise<void> {
    await this.persistence.savePoints(this.points);
  }

  private recordDiagnostic(trackingSessionId: string | null, reason: string, count: number, nowMs: number): void {
    this.diagnostics.push({ trackingSessionId, reason, count, recordedAtMs: nowMs });
    if (this.diagnostics.length > 200) {
      this.diagnostics.splice(0, this.diagnostics.length - 200);
    }
  }

  getDiagnostics(): readonly BufferDiagnosticEntry[] {
    return this.diagnostics;
  }

  async enqueuePoint(
    point: Omit<BufferedPointRecord, 'createdAtMs'>,
    nowMs: number = Date.now(),
  ): Promise<{ inserted: boolean; evictedCount: number }> {
    if (!this.initialized) {
      await this.restore();
    }

    // Prevent duplicate (trackingSessionId, locationSequence) after process restart
    const exists = this.points.some(
      (p) =>
        p.trackingSessionId === point.trackingSessionId &&
        p.locationSequence === point.locationSequence,
    );
    if (exists) {
      return { inserted: false, evictedCount: 0 };
    }

    let evictedCount = 0;
    if (this.points.length >= TRACKING_LIMITS.MAX_BUFFER_POINTS) {
      const toRemove = this.points.length - TRACKING_LIMITS.MAX_BUFFER_POINTS + 1;
      this.points.splice(0, toRemove);
      evictedCount = toRemove;
      this.recordDiagnostic(point.trackingSessionId, 'CAPACITY_FIFO_EVICTION', toRemove, nowMs);
    }

    this.points.push({
      ...point,
      createdAtMs: nowMs,
    });
    await this.persist();
    return { inserted: true, evictedCount };
  }

  async purgeExpired(nowMs: number = Date.now()): Promise<number> {
    if (!this.initialized) {
      await this.restore();
    }
    const maxAgeMs = TRACKING_LIMITS.MAX_BUFFERED_AGE_SECONDS * 1000;
    const before = this.points.length;
    this.points = this.points.filter((p) => nowMs - p.capturedAtMs <= maxAgeMs);
    const removed = before - this.points.length;
    if (removed > 0) {
      this.recordDiagnostic(null, 'EXPIRED_MAX_AGE', removed, nowMs);
      await this.persist();
    }
    return removed;
  }

  /**
   * Purges expired (>1800s) points before extracting FIFO batch for a single tracking session,
   * bounded by max 50 points and 64 KB serialized UTF-8 JSON. Drops oversized single points safely.
   */
  extractBatch(
    trackingSessionId: string,
    maxPoints: number = TRACKING_LIMITS.MAX_BATCH_POINTS,
    maxBytes: number = TRACKING_LIMITS.MAX_BATCH_BYTES,
    nowMs: number = Date.now(),
  ): BatchLocationUploadRequest | null {
    const maxAgeMs = TRACKING_LIMITS.MAX_BUFFERED_AGE_SECONDS * 1000;
    const before = this.points.length;
    this.points = this.points.filter((p) => nowMs - p.capturedAtMs <= maxAgeMs);
    if (this.points.length < before) {
      this.recordDiagnostic(trackingSessionId, 'EXPIRED_MAX_AGE', before - this.points.length, nowMs);
    }

    const sessionPoints = this.points
      .filter((p) => p.trackingSessionId === trackingSessionId)
      .sort((a, b) => a.locationSequence - b.locationSequence);

    if (sessionPoints.length === 0) return null;

    const first = sessionPoints[0]!;
    const selected: LocationBatchPointInput[] = [];
    const oversizedSequences = new Set<number>();

    for (const p of sessionPoints) {
      if (selected.length >= maxPoints) break;
      const candidate: LocationBatchPointInput = {
        locationSequence: p.locationSequence,
        latitude: p.latitude,
        longitude: p.longitude,
        accuracyMeters: p.accuracyMeters,
        ...(p.speedMps !== undefined && p.speedMps !== null ? { speedMps: p.speedMps } : {}),
        ...(p.headingDegrees !== undefined && p.headingDegrees !== null ? { headingDegrees: p.headingDegrees } : {}),
        isBuffered: p.isBuffered ?? false,
        capturedAt: p.capturedAt,
      };

      const singlePayload: BatchLocationUploadRequest = {
        orderType: first.orderType,
        orderId: first.orderId,
        trackingSessionId,
        points: [candidate],
      };
      if (utf8ByteLength(JSON.stringify(singlePayload)) > maxBytes) {
        oversizedSequences.add(p.locationSequence);
        continue;
      }

      const payload: BatchLocationUploadRequest = {
        orderType: first.orderType,
        orderId: first.orderId,
        trackingSessionId,
        points: [...selected, candidate],
      };
      if (utf8ByteLength(JSON.stringify(payload)) > maxBytes) {
        break;
      }
      selected.push(candidate);
    }

    if (oversizedSequences.size > 0) {
      this.points = this.points.filter(
        (p) => !(p.trackingSessionId === trackingSessionId && oversizedSequences.has(p.locationSequence)),
      );
      this.recordDiagnostic(trackingSessionId, 'OVERSIZED_POINT_DROPPED', oversizedSequences.size, nowMs);
    }

    if (selected.length === 0) return null;
    return {
      orderType: first.orderType,
      orderId: first.orderId,
      trackingSessionId,
      points: selected,
    };
  }

  async deleteSequences(trackingSessionId: string, sequences: number[]): Promise<number> {
    if (sequences.length === 0) return 0;
    const seqSet = new Set(sequences);
    const before = this.points.length;
    this.points = this.points.filter(
      (p) => !(p.trackingSessionId === trackingSessionId && seqSet.has(p.locationSequence)),
    );
    const removed = before - this.points.length;
    if (removed > 0) {
      await this.persist();
    }
    return removed;
  }

  async purgeSession(trackingSessionId: string, reason: string, nowMs: number = Date.now()): Promise<number> {
    const before = this.points.length;
    this.points = this.points.filter((p) => p.trackingSessionId !== trackingSessionId);
    const removed = before - this.points.length;
    if (removed > 0) {
      this.recordDiagnostic(trackingSessionId, reason, removed, nowMs);
      await this.persist();
    }
    return removed;
  }

  getPendingSessionIds(): string[] {
    return [...new Set(this.points.map((p) => p.trackingSessionId))];
  }

  count(trackingSessionId?: string): number {
    if (!trackingSessionId) return this.points.length;
    return this.points.filter((p) => p.trackingSessionId === trackingSessionId).length;
  }
}
