export type MovementState = 'MOVING' | 'STATIONARY';

export interface MovementPointInput {
  latitude: number;
  longitude: number;
  accuracyMeters: number;
  speedMps?: number | null;
  capturedAt: Date;
}

export interface MovementClassifierState {
  classification: MovementState;
  intervalSeconds: 10 | 30;
  stateEnteredAt: Date | null;
  lastValidPoint: MovementPointInput | null;
  consecutiveStationaryFixes: number;
}

export const MOVEMENT_CONSTANTS = {
  MOVING_INTERVAL_SECONDS: 10 as const,
  STATIONARY_INTERVAL_SECONDS: 30 as const,
  STATIONARY_SPEED_MAX_MPS: 1.5,
  MOVING_SPEED_MIN_MPS: 2.0,
  MAX_PLAUSIBLE_SPEED_MPS: 45.0,
  MISSING_SPEED_STATIONARY_MAX_METERS: 5.0,
  MOVING_DISPLACEMENT_MIN_METERS: 15.0,
  MOVING_TO_STATIONARY_FIXES: 2,
  MOVING_TO_STATIONARY_DWELL_SECONDS: 20,
  STATIONARY_TO_MOVING_DWELL_SECONDS: 10,
};

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function createInitialMovementState(): MovementClassifierState {
  return {
    classification: 'MOVING',
    intervalSeconds: MOVEMENT_CONSTANTS.MOVING_INTERVAL_SECONDS,
    stateEnteredAt: null,
    lastValidPoint: null,
    consecutiveStationaryFixes: 0,
  };
}

/**
 * Pure Decision B movement classifier with dead-band hysteresis (1.5-2.0 m/s),
 * dwell times (20s MOVING->STATIONARY, 10s STATIONARY->MOVING), accuracy filtering,
 * missing-speed displacement fallback, and implausible jump rejection (>45 m/s).
 */
export function classifyMovementFix(
  prev: MovementClassifierState,
  point: MovementPointInput,
  maxAccuracyMeters: number,
): { state: MovementClassifierState; ignored: boolean; ignoreReason?: string } {
  if (!Number.isFinite(point.accuracyMeters) || point.accuracyMeters <= 0 || point.accuracyMeters > maxAccuracyMeters) {
    return { state: prev, ignored: true, ignoreReason: 'INVALID_ACCURACY' };
  }

  if (point.speedMps !== undefined && point.speedMps !== null) {
    if (!Number.isFinite(point.speedMps) || point.speedMps < 0 || point.speedMps > MOVEMENT_CONSTANTS.MAX_PLAUSIBLE_SPEED_MPS) {
      return { state: prev, ignored: true, ignoreReason: 'IMPLAUSIBLE_SPEED' };
    }
  }

  if (!prev.lastValidPoint || !prev.stateEnteredAt) {
    return {
      state: {
        classification: 'MOVING',
        intervalSeconds: MOVEMENT_CONSTANTS.MOVING_INTERVAL_SECONDS,
        stateEnteredAt: point.capturedAt,
        lastValidPoint: point,
        consecutiveStationaryFixes: 0,
      },
      ignored: false,
    };
  }

  const dtSeconds = (point.capturedAt.getTime() - prev.lastValidPoint.capturedAt.getTime()) / 1000;
  if (dtSeconds <= 0) {
    return { state: prev, ignored: true, ignoreReason: 'OUT_OF_ORDER_TIMESTAMP' };
  }

  const displacementMeters = haversineMeters(
    prev.lastValidPoint.latitude,
    prev.lastValidPoint.longitude,
    point.latitude,
    point.longitude,
  );
  const impliedSpeedMps = displacementMeters / dtSeconds;
  if (impliedSpeedMps > MOVEMENT_CONSTANTS.MAX_PLAUSIBLE_SPEED_MPS) {
    return { state: prev, ignored: true, ignoreReason: 'IMPLAUSIBLE_DISPLACEMENT' };
  }

  const hasSpeed = point.speedMps !== undefined && point.speedMps !== null;
  const speed = hasSpeed ? (point.speedMps as number) : null;
  const dwellSeconds = (point.capturedAt.getTime() - prev.stateEnteredAt.getTime()) / 1000;

  if (prev.classification === 'MOVING') {
    const isStationaryFix =
      speed !== null
        ? speed < MOVEMENT_CONSTANTS.STATIONARY_SPEED_MAX_MPS
        : displacementMeters <= MOVEMENT_CONSTANTS.MISSING_SPEED_STATIONARY_MAX_METERS;

    if (isStationaryFix) {
      const nextCount = prev.consecutiveStationaryFixes + 1;
      if (
        nextCount >= MOVEMENT_CONSTANTS.MOVING_TO_STATIONARY_FIXES &&
        dwellSeconds >= MOVEMENT_CONSTANTS.MOVING_TO_STATIONARY_DWELL_SECONDS
      ) {
        return {
          state: {
            classification: 'STATIONARY',
            intervalSeconds: MOVEMENT_CONSTANTS.STATIONARY_INTERVAL_SECONDS,
            stateEnteredAt: point.capturedAt,
            lastValidPoint: point,
            consecutiveStationaryFixes: 0,
          },
          ignored: false,
        };
      }
      return {
        state: {
          ...prev,
          lastValidPoint: point,
          consecutiveStationaryFixes: nextCount,
        },
        ignored: false,
      };
    }

    // Dead-band (1.5-2.0 m/s) or moving: preserve MOVING and reset stationary counter
    return {
      state: {
        ...prev,
        lastValidPoint: point,
        consecutiveStationaryFixes: 0,
      },
      ignored: false,
    };
  }

  // Current state === 'STATIONARY'
  const isMovingFix =
    (speed !== null && speed >= MOVEMENT_CONSTANTS.MOVING_SPEED_MIN_MPS) ||
    displacementMeters > MOVEMENT_CONSTANTS.MOVING_DISPLACEMENT_MIN_METERS;

  if (isMovingFix && dwellSeconds >= MOVEMENT_CONSTANTS.STATIONARY_TO_MOVING_DWELL_SECONDS) {
    return {
      state: {
        classification: 'MOVING',
        intervalSeconds: MOVEMENT_CONSTANTS.MOVING_INTERVAL_SECONDS,
        stateEnteredAt: point.capturedAt,
        lastValidPoint: point,
        consecutiveStationaryFixes: 0,
      },
      ignored: false,
    };
  }

  return {
    state: {
      ...prev,
      lastValidPoint: point,
      consecutiveStationaryFixes: 0,
    },
    ignored: false,
  };
}
