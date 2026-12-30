import { ServiceType } from './index';

export const REALTIME_EVENT_VERSION = '1.0' as const;

export type RealtimeEventName =
  | 'order.status_changed'
  | 'captain.offer_received'
  | 'captain.offer_expired'
  | 'order.cancelled'
  | 'order.completed'
  | 'order.reconciliation_required'
  | 'notification.created'
  | 'captain.location_updated'
  | 'captain.location_stale'
  | 'captain.location_recovered';

export interface RealtimeEventEnvelope<TPayload = unknown, TName extends RealtimeEventName = RealtimeEventName> {
  eventId: string;
  eventName: TName;
  version: typeof REALTIME_EVENT_VERSION;
  occurredAt: string;
  sequence?: number;
  payload: TPayload;
}

export interface OrderStatusChangedPayload {
  orderType: ServiceType;
  orderId: string;
  fromStatus: string | null;
  toStatus: string;
}

export interface CaptainOfferReceivedPayload {
  orderType: ServiceType;
  orderId: string;
  offerId: string;
  captainId: string;
}

export interface CaptainOfferExpiredPayload {
  orderType: ServiceType;
  orderId: string;
  offerId: string;
  captainId: string;
}

export interface OrderCancelledPayload {
  orderType: ServiceType;
  orderId: string;
  cancelledByRole: string;
}

export interface OrderCompletedPayload {
  orderType: ServiceType;
  orderId: string;
  completedAt: string;
}

export interface OrderReconciliationRequiredPayload {
  orderType: ServiceType;
  orderId: string;
  abandonedEventId: string;
  abandonedSequence: number | null;
  reason: string;
}

export interface NotificationCreatedPayload {
  notificationId: string;
  category: string;
  titleKey: string;
  bodyKey: string;
  unreadCount: number;
  orderType?: ServiceType;
  orderId?: string;
}

export type LocationFreshnessState = 'FRESH' | 'STALE' | 'UNAVAILABLE';

export interface CaptainLocationUpdatedPayload {
  orderType: ServiceType;
  orderId: string;
  trackingSessionId: string;
  locationSequence: number;
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  speedMps?: number | null;
  headingDegrees?: number | null;
  capturedAt: string;
  receivedAt: string;
  freshnessStatus: LocationFreshnessState;
}

export interface CaptainLocationStalePayload {
  orderType: ServiceType;
  orderId: string;
  freshnessStatus: 'STALE';
  staleSince: string;
  lastCapturedAt: string;
  lastReceivedAt: string;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FORBIDDEN_SENSITIVE_KEYS = new Set([
  'otp',
  'podotp',
  'jwt',
  'accesstoken',
  'refreshtoken',
  'password',
  'passwordhash',
  'secret',
  'otphmac',
  'phone',
  'captainphone',
  'customerphone',
]);

const SEQUENCE_REQUIRED_EVENTS = new Set<RealtimeEventName>([
  'order.status_changed',
  'order.cancelled',
  'order.completed',
  'captain.location_updated',
  'captain.location_recovered',
]);

const SUPPORTED_EVENTS = new Set<RealtimeEventName>([
  'order.status_changed',
  'captain.offer_received',
  'captain.offer_expired',
  'order.cancelled',
  'order.completed',
  'order.reconciliation_required',
  'notification.created',
  'captain.location_updated',
  'captain.location_stale',
  'captain.location_recovered',
]);

function containsForbiddenKeys(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((v) => containsForbiddenKeys(v));
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_SENSITIVE_KEYS.has(k.toLowerCase())) {
      return true;
    }
    if (containsForbiddenKeys(v)) return true;
  }
  return false;
}

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0;
}

export type EventValidationResult =
  | { valid: true; envelope: RealtimeEventEnvelope }
  | { valid: false; code: string; reason: string };

/**
 * Validates runtime RealtimeEventEnvelope against version 1.0 contracts.
 * Rejects unsupported versions, malformed required fields, and forbidden sensitive keys.
 * Tolerates unknown optional fields for forward compatibility.
 */
export function validateRealtimeEventEnvelope(raw: unknown): EventValidationResult {
  if (!raw || typeof raw !== 'object') {
    return { valid: false, code: 'INVALID_EVENT_ENVELOPE', reason: 'Envelope must be an object' };
  }

  const obj = raw as Record<string, unknown>;
  if (!isNonEmptyString(obj.eventId) || !UUID_REGEX.test(obj.eventId)) {
    return { valid: false, code: 'INVALID_EVENT_ID', reason: 'eventId must be a valid UUID' };
  }
  if (!isNonEmptyString(obj.eventName) || !SUPPORTED_EVENTS.has(obj.eventName as RealtimeEventName)) {
    return { valid: false, code: 'UNKNOWN_EVENT_NAME', reason: 'Unsupported eventName' };
  }
  if (obj.version !== REALTIME_EVENT_VERSION) {
    return { valid: false, code: 'UNSUPPORTED_EVENT_VERSION', reason: 'Only version 1.0 is supported' };
  }
  if (!isNonEmptyString(obj.occurredAt) || Number.isNaN(Date.parse(obj.occurredAt))) {
    return { valid: false, code: 'INVALID_OCCURRED_AT', reason: 'occurredAt must be valid ISO-8601 UTC' };
  }

  const eventName = obj.eventName as RealtimeEventName;
  if (SEQUENCE_REQUIRED_EVENTS.has(eventName)) {
    if (typeof obj.sequence !== 'number' || !Number.isInteger(obj.sequence) || obj.sequence < 1) {
      return { valid: false, code: 'MISSING_OR_INVALID_SEQUENCE', reason: 'Positive integer sequence required' };
    }
  } else if (obj.sequence !== undefined) {
    if (typeof obj.sequence !== 'number' || !Number.isInteger(obj.sequence) || obj.sequence < 1) {
      return { valid: false, code: 'INVALID_SEQUENCE', reason: 'sequence must be a positive integer' };
    }
  }

  if (!obj.payload || typeof obj.payload !== 'object' || Array.isArray(obj.payload)) {
    return { valid: false, code: 'INVALID_EVENT_PAYLOAD', reason: 'payload must be an object' };
  }
  if (containsForbiddenKeys(obj.payload)) {
    return { valid: false, code: 'FORBIDDEN_SENSITIVE_FIELD', reason: 'Payload contains forbidden sensitive key' };
  }

  const p = obj.payload as Record<string, unknown>;
  if (eventName !== 'notification.created') {
    if (p.orderType !== ServiceType.RIDE && p.orderType !== ServiceType.DELIVERY) {
      return { valid: false, code: 'INVALID_EVENT_PAYLOAD', reason: 'Invalid orderType' };
    }
    if (!isNonEmptyString(p.orderId) || !UUID_REGEX.test(p.orderId)) {
      return { valid: false, code: 'INVALID_EVENT_PAYLOAD', reason: 'Invalid orderId' };
    }
  }

  if (eventName === 'order.status_changed' && !isNonEmptyString(p.toStatus)) {
    return { valid: false, code: 'INVALID_EVENT_PAYLOAD', reason: 'toStatus is required' };
  }
  if (
    (eventName === 'captain.offer_received' || eventName === 'captain.offer_expired') &&
    (!isNonEmptyString(p.offerId) || !isNonEmptyString(p.captainId))
  ) {
    return { valid: false, code: 'INVALID_EVENT_PAYLOAD', reason: 'offerId and captainId are required' };
  }
  if (eventName === 'order.cancelled' && !isNonEmptyString(p.cancelledByRole)) {
    return { valid: false, code: 'INVALID_EVENT_PAYLOAD', reason: 'cancelledByRole is required' };
  }
  if (eventName === 'order.completed' && !isNonEmptyString(p.completedAt)) {
    return { valid: false, code: 'INVALID_EVENT_PAYLOAD', reason: 'completedAt is required' };
  }
  if (
    eventName === 'order.reconciliation_required' &&
    (!isNonEmptyString(p.abandonedEventId) ||
      !UUID_REGEX.test(p.abandonedEventId) ||
      !isNonEmptyString(p.reason) ||
      (p.abandonedSequence !== null &&
        (typeof p.abandonedSequence !== 'number' || !Number.isInteger(p.abandonedSequence) || p.abandonedSequence < 1)))
  ) {
    return {
      valid: false,
      code: 'INVALID_EVENT_PAYLOAD',
      reason: 'abandonedEventId (UUID), reason, and valid abandonedSequence (or null) are required',
    };
  }
  if (
    eventName === 'notification.created' &&
    (!isNonEmptyString(p.notificationId) || !isNonEmptyString(p.category) || typeof p.unreadCount !== 'number')
  ) {
    return { valid: false, code: 'INVALID_EVENT_PAYLOAD', reason: 'notificationId, category, unreadCount required' };
  }
  if (eventName === 'captain.location_updated' || eventName === 'captain.location_recovered') {
    if (
      !isNonEmptyString(p.trackingSessionId) ||
      !UUID_REGEX.test(p.trackingSessionId) ||
      typeof p.locationSequence !== 'number' ||
      !Number.isInteger(p.locationSequence) ||
      p.locationSequence < 1 ||
      typeof p.latitude !== 'number' ||
      !Number.isFinite(p.latitude) ||
      p.latitude < -90 ||
      p.latitude > 90 ||
      typeof p.longitude !== 'number' ||
      !Number.isFinite(p.longitude) ||
      p.longitude < -180 ||
      p.longitude > 180 ||
      typeof p.accuracyMeters !== 'number' ||
      !Number.isFinite(p.accuracyMeters) ||
      p.accuracyMeters <= 0 ||
      !isNonEmptyString(p.capturedAt) ||
      Number.isNaN(Date.parse(p.capturedAt)) ||
      !isNonEmptyString(p.receivedAt) ||
      Number.isNaN(Date.parse(p.receivedAt)) ||
      p.freshnessStatus !== 'FRESH'
    ) {
      return {
        valid: false,
        code: 'INVALID_EVENT_PAYLOAD',
        reason: 'Invalid live location event payload',
      };
    }
  }
  if (eventName === 'captain.location_stale') {
    if (
      p.freshnessStatus !== 'STALE' ||
      !isNonEmptyString(p.staleSince) ||
      Number.isNaN(Date.parse(p.staleSince)) ||
      !isNonEmptyString(p.lastCapturedAt) ||
      Number.isNaN(Date.parse(p.lastCapturedAt)) ||
      !isNonEmptyString(p.lastReceivedAt) ||
      Number.isNaN(Date.parse(p.lastReceivedAt))
    ) {
      return {
        valid: false,
        code: 'INVALID_EVENT_PAYLOAD',
        reason: 'Invalid stale location event payload',
      };
    }
  }

  return {
    valid: true,
    envelope: obj as unknown as RealtimeEventEnvelope,
  };
}

export type SequenceReconciliationAction =
  | { action: 'APPLY'; nextSequence: number }
  | { action: 'IGNORE_DUPLICATE' }
  | { action: 'IGNORE_STALE' }
  | { action: 'FETCH_REST_SNAPSHOT'; expectedSequence: number; receivedSequence: number };

/**
 * Client-side deterministic sequence & eventId reconciler.
 * Detects duplicates, stale out-of-order events, and sequence gaps requiring REST snapshot recovery.
 */
export function reconcileEventSequence(params: {
  lastKnownSequence: number;
  incomingSequence: number;
  seenEventIds: Set<string>;
  eventId: string;
}): SequenceReconciliationAction {
  if (params.seenEventIds.has(params.eventId)) {
    return { action: 'IGNORE_DUPLICATE' };
  }
  if (params.incomingSequence === params.lastKnownSequence) {
    return { action: 'IGNORE_DUPLICATE' };
  }
  if (params.incomingSequence < params.lastKnownSequence) {
    return { action: 'IGNORE_STALE' };
  }
  if (params.incomingSequence > params.lastKnownSequence + 1) {
    return {
      action: 'FETCH_REST_SNAPSHOT',
      expectedSequence: params.lastKnownSequence + 1,
      receivedSequence: params.incomingSequence,
    };
  }
  params.seenEventIds.add(params.eventId);
  return { action: 'APPLY', nextSequence: params.incomingSequence };
}
