import { describe, expect, it } from 'vitest';
import { ServiceType } from './index';
import {
  REALTIME_EVENT_VERSION,
  reconcileEventSequence,
  validateRealtimeEventEnvelope,
} from './realtime-events';

const SAMPLE_UUID = '11111111-1111-4111-8111-111111111111';
const ORDER_UUID = '22222222-2222-4222-8222-222222222222';

describe('Realtime Event Contracts & Reconciler', () => {
  it('accepts valid version 1.0 event and tolerates unknown optional fields', () => {
    const res = validateRealtimeEventEnvelope({
      eventId: SAMPLE_UUID,
      eventName: 'order.status_changed',
      version: REALTIME_EVENT_VERSION,
      occurredAt: '2026-12-23T09:00:00.000Z',
      sequence: 1,
      payload: {
        orderType: ServiceType.RIDE,
        orderId: ORDER_UUID,
        fromStatus: 'REQUESTED',
        toStatus: 'SEARCHING_FOR_CAPTAIN',
        futureOptionalField: 'ignored-safely',
      },
    });
    expect(res.valid).toBe(true);
  });

  it('rejects unsupported versions, invalid payloads, and forbidden sensitive keys', () => {
    const badVersion = validateRealtimeEventEnvelope({
      eventId: SAMPLE_UUID,
      eventName: 'order.status_changed',
      version: '2.0',
      occurredAt: '2026-12-23T09:00:00.000Z',
      sequence: 1,
      payload: { orderType: ServiceType.RIDE, orderId: ORDER_UUID, toStatus: 'ACCEPTED' },
    });
    expect(badVersion).toMatchObject({ valid: false, code: 'UNSUPPORTED_EVENT_VERSION' });

    const sensitive = validateRealtimeEventEnvelope({
      eventId: SAMPLE_UUID,
      eventName: 'order.status_changed',
      version: '1.0',
      occurredAt: '2026-12-23T09:00:00.000Z',
      sequence: 1,
      payload: { orderType: ServiceType.RIDE, orderId: ORDER_UUID, toStatus: 'ACCEPTED', otp: '1234' },
    });
    expect(sensitive).toMatchObject({ valid: false, code: 'FORBIDDEN_SENSITIVE_FIELD' });
  });

  it('reconciles duplicate, stale, and missing sequence gaps', () => {
    const seen = new Set<string>();
    expect(
      reconcileEventSequence({
        lastKnownSequence: 1,
        incomingSequence: 2,
        seenEventIds: seen,
        eventId: 'e-2',
      }),
    ).toEqual({ action: 'APPLY', nextSequence: 2 });

    expect(
      reconcileEventSequence({
        lastKnownSequence: 2,
        incomingSequence: 2,
        seenEventIds: seen,
        eventId: 'e-2',
      }),
    ).toEqual({ action: 'IGNORE_DUPLICATE' });

    expect(
      reconcileEventSequence({
        lastKnownSequence: 3,
        incomingSequence: 2,
        seenEventIds: seen,
        eventId: 'e-2-old',
      }),
    ).toEqual({ action: 'IGNORE_STALE' });

    expect(
      reconcileEventSequence({
        lastKnownSequence: 3,
        incomingSequence: 5,
        seenEventIds: seen,
        eventId: 'e-5',
      }),
    ).toEqual({ action: 'FETCH_REST_SNAPSHOT', expectedSequence: 4, receivedSequence: 5 });
  });

  it('validates order.reconciliation_required envelope', () => {
    const res = validateRealtimeEventEnvelope({
      eventId: SAMPLE_UUID,
      eventName: 'order.reconciliation_required',
      version: REALTIME_EVENT_VERSION,
      occurredAt: '2026-12-23T09:00:00.000Z',
      sequence: 4,
      payload: {
        orderType: ServiceType.RIDE,
        orderId: ORDER_UUID,
        abandonedEventId: SAMPLE_UUID,
        abandonedSequence: 3,
        reason: 'Reconcile via REST snapshot',
      },
    });
    expect(res.valid).toBe(true);
  });
});
