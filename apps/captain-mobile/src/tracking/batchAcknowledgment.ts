import { BatchLocationUploadResponse, LocationRejectionCode } from '@basyta/shared-types';

export type PointAckClassification =
  | 'ACCEPTED'
  | 'DUPLICATE_CONFIRMED'
  | 'REJECTED_PERMANENT'
  | 'RETRYABLE_FAILURE'
  | 'UNKNOWN_RESULT';

export interface PerPointAckResult {
  locationSequence: number;
  classification: PointAckClassification;
  rejectionCode?: LocationRejectionCode;
}

export interface BatchAckDecision {
  outcome: 'PROCESSED' | 'RETRYABLE' | 'AUTH_PAUSED' | 'TERMINAL_ORDER' | 'MALFORMED_RESPONSE';
  perPoint: PerPointAckResult[];
  deleteConfirmedSequences: number[];
  deleteRejectedPermanentSequences: number[];
  preserveSequences: number[];
  recommendedIntervalSeconds?: 10 | 30;
}

const KNOWN_REJECTION_CODES = new Set<string>([
  'INVALID_SEQUENCE',
  'INVALID_TIMESTAMP',
  'POINT_TOO_OLD',
  'FUTURE_TIMESTAMP',
  'INVALID_COORDINATES',
  'ACCURACY_EXCEEDED',
  'INVALID_TELEMETRY',
]);

function malformedDecision(sentSequences: number[]): BatchAckDecision {
  return {
    outcome: 'MALFORMED_RESPONSE',
    perPoint: sentSequences.map((seq) => ({ locationSequence: seq, classification: 'UNKNOWN_RESULT' })),
    deleteConfirmedSequences: [],
    deleteRejectedPermanentSequences: [],
    preserveSequences: [...sentSequences],
  };
}

export function classifyBatchResponse(
  sentSequences: number[],
  status: number,
  body?: Partial<BatchLocationUploadResponse> | null,
  errorCode?: string,
  previouslySubmittedSequences?: ReadonlySet<number>,
): BatchAckDecision {
  if (status === 401 || status === 403) {
    return {
      outcome: 'AUTH_PAUSED',
      perPoint: sentSequences.map((seq) => ({ locationSequence: seq, classification: 'RETRYABLE_FAILURE' })),
      deleteConfirmedSequences: [],
      deleteRejectedPermanentSequences: [],
      preserveSequences: [...sentSequences],
    };
  }

  if (status === 409 || errorCode === 'ORDER_NOT_ACTIVE') {
    return {
      outcome: 'TERMINAL_ORDER',
      perPoint: sentSequences.map((seq) => ({ locationSequence: seq, classification: 'REJECTED_PERMANENT' })),
      deleteConfirmedSequences: [],
      deleteRejectedPermanentSequences: [],
      preserveSequences: [],
    };
  }

  if (status >= 500 || status === 429 || status === 0) {
    return {
      outcome: 'RETRYABLE',
      perPoint: sentSequences.map((seq) => ({ locationSequence: seq, classification: 'RETRYABLE_FAILURE' })),
      deleteConfirmedSequences: [],
      deleteRejectedPermanentSequences: [],
      preserveSequences: [...sentSequences],
    };
  }

  if (status !== 200 || !body || typeof body !== 'object') {
    return malformedDecision(sentSequences);
  }

  const acceptedCount = body.acceptedCount;
  const duplicateCount = body.duplicateCount;
  const rejectedCount = body.rejectedCount;
  const rejectedReasons = body.rejectedReasons;

  if (
    typeof acceptedCount !== 'number' ||
    typeof duplicateCount !== 'number' ||
    typeof rejectedCount !== 'number' ||
    acceptedCount < 0 ||
    duplicateCount < 0 ||
    rejectedCount < 0 ||
    !Array.isArray(rejectedReasons) ||
    acceptedCount + duplicateCount + rejectedCount !== sentSequences.length ||
    rejectedReasons.length !== rejectedCount
  ) {
    return malformedDecision(sentSequences);
  }

  const sentSet = new Set(sentSequences);
  const rejectedMap = new Map<number, LocationRejectionCode>();
  for (const r of rejectedReasons) {
    if (!r || typeof r !== 'object' || typeof r.locationSequence !== 'string' || !KNOWN_REJECTION_CODES.has(r.code)) {
      return malformedDecision(sentSequences);
    }
    const seqNum = Number(r.locationSequence);
    if (!Number.isSafeInteger(seqNum) || !sentSet.has(seqNum)) {
      return malformedDecision(sentSequences);
    }
    rejectedMap.set(seqNum, r.code);
  }

  if (rejectedMap.size !== rejectedCount) {
    return malformedDecision(sentSequences);
  }

  // When both acceptedCount > 0 and duplicateCount > 0, individual point identity between
  // ACCEPTED and DUPLICATE_CONFIRMED must be disambiguated via previouslySubmittedSequences.
  const nonRejectedSequences = sentSequences.filter((seq) => !rejectedMap.has(seq));
  if (acceptedCount > 0 && duplicateCount > 0) {
    if (!previouslySubmittedSequences) {
      return malformedDecision(sentSequences);
    }
    const knownDupNonRejected = nonRejectedSequences.filter((seq) => previouslySubmittedSequences.has(seq));
    if (knownDupNonRejected.length !== duplicateCount) {
      return malformedDecision(sentSequences);
    }
  }

  const perPoint: PerPointAckResult[] = [];
  const deleteConfirmedSequences: number[] = [];
  const deleteRejectedPermanentSequences: number[] = [];

  for (const seq of sentSequences) {
    const rejCode = rejectedMap.get(seq);
    if (rejCode) {
      perPoint.push({
        locationSequence: seq,
        classification: 'REJECTED_PERMANENT',
        rejectionCode: rejCode,
      });
      deleteRejectedPermanentSequences.push(seq);
    } else if (
      acceptedCount === 0 ||
      (duplicateCount > 0 && previouslySubmittedSequences?.has(seq))
    ) {
      perPoint.push({ locationSequence: seq, classification: 'DUPLICATE_CONFIRMED' });
      deleteConfirmedSequences.push(seq);
    } else {
      perPoint.push({ locationSequence: seq, classification: 'ACCEPTED' });
      deleteConfirmedSequences.push(seq);
    }
  }

  return {
    outcome: 'PROCESSED',
    perPoint,
    deleteConfirmedSequences,
    deleteRejectedPermanentSequences,
    preserveSequences: [],
    recommendedIntervalSeconds:
      body.recommendedIntervalSeconds === 10 || body.recommendedIntervalSeconds === 30
        ? body.recommendedIntervalSeconds
        : undefined,
  };
}
