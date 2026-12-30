import { ServiceType } from './index';

export const TRACKING_LIMITS = {
  MOVING_INTERVAL_MS: 10_000,
  STATIONARY_INTERVAL_MS: 30_000,
  MAX_ACCURACY_METERS: 75,
  MAX_BUFFER_POINTS: 500,
  MAX_BUFFERED_AGE_SECONDS: 1800,
  MAX_BATCH_POINTS: 50,
  MAX_BATCH_BYTES: 65_536,
  TERMINAL_FINAL_FLUSH_TIMEOUT_MS: 3000,
} as const;

export type LocationRejectionCode =
  | 'INVALID_SEQUENCE'
  | 'INVALID_TIMESTAMP'
  | 'POINT_TOO_OLD'
  | 'FUTURE_TIMESTAMP'
  | 'INVALID_COORDINATES'
  | 'ACCURACY_EXCEEDED'
  | 'INVALID_TELEMETRY';

export interface RejectedPointReason {
  locationSequence: string | null;
  code: LocationRejectionCode;
}

export interface LocationBatchPointInput {
  locationSequence: number;
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  speedMps?: number | null;
  headingDegrees?: number | null;
  isBuffered?: boolean;
  capturedAt: string;
}

export interface BatchLocationUploadRequest {
  orderType: ServiceType;
  orderId: string;
  trackingSessionId: string;
  batchId?: string;
  points: LocationBatchPointInput[];
}

export interface BatchLocationUploadResponse {
  acceptedCount: number;
  duplicateCount: number;
  rejectedCount: number;
  rejectedReasons: RejectedPointReason[];
  latestAcceptedSequence: string | null;
  projectionUpdated: boolean;
  movementClassification: 'MOVING' | 'STATIONARY';
  recommendedIntervalSeconds: 10 | 30;
}
