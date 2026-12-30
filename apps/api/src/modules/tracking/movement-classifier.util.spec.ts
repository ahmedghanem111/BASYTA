import {
  classifyMovementFix,
  createInitialMovementState,
} from './movement-classifier.util';

describe('MovementClassifier (Decision B)', () => {
  const t0 = new Date('2026-12-23T10:00:00.000Z');
  const at = (sec: number) => new Date(t0.getTime() + sec * 1000);

  it('starts in MOVING (10s) and ignores invalid accuracy or implausible jumps (>45 m/s)', () => {
    let state = createInitialMovementState();
    expect(state.classification).toBe('MOVING');
    expect(state.intervalSeconds).toBe(10);

    // First valid fix initializes anchor
    state = classifyMovementFix(state, { latitude: 30.65, longitude: 31.15, accuracyMeters: 15, speedMps: 5, capturedAt: at(0) }, 75).state;

    // Invalid accuracy (> 75m) must be ignored
    const badAcc = classifyMovementFix(state, { latitude: 30.65, longitude: 31.15, accuracyMeters: 80, speedMps: 0, capturedAt: at(10) }, 75);
    expect(badAcc.ignored).toBe(true);
    expect(badAcc.ignoreReason).toBe('INVALID_ACCURACY');

    // Implausible jump (~11km in 10s > 45 m/s) must be ignored
    const jump = classifyMovementFix(state, { latitude: 30.75, longitude: 31.15, accuracyMeters: 10, speedMps: 5, capturedAt: at(10) }, 75);
    expect(jump.ignored).toBe(true);
    expect(jump.ignoreReason).toBe('IMPLAUSIBLE_DISPLACEMENT');
  });

  it('enforces dead-band (1.5-2.0 m/s), 2 consecutive fixes, and 20s/10s dwell times', () => {
    let state = createInitialMovementState();
    state = classifyMovementFix(state, { latitude: 30.65, longitude: 31.15, accuracyMeters: 10, speedMps: 5, capturedAt: at(0) }, 75).state;

    // Dead-band (1.7 m/s) preserves MOVING
    state = classifyMovementFix(state, { latitude: 30.6501, longitude: 31.15, accuracyMeters: 10, speedMps: 1.7, capturedAt: at(10) }, 75).state;
    expect(state.classification).toBe('MOVING');

    // 1st stationary fix at t=15s -> still MOVING (needs 2 fixes & 20s dwell)
    state = classifyMovementFix(state, { latitude: 30.6501, longitude: 31.15, accuracyMeters: 10, speedMps: 0.5, capturedAt: at(15) }, 75).state;
    expect(state.classification).toBe('MOVING');

    // 2nd stationary fix at t=18s -> dwell 18s < 20s -> still MOVING
    state = classifyMovementFix(state, { latitude: 30.6501, longitude: 31.15, accuracyMeters: 10, speedMps: 0.5, capturedAt: at(18) }, 75).state;
    expect(state.classification).toBe('MOVING');

    // 3rd stationary fix at t=25s -> dwell 25s >= 20s -> transitions to STATIONARY (30s)
    state = classifyMovementFix(state, { latitude: 30.6501, longitude: 31.15, accuracyMeters: 10, speedMps: 0.5, capturedAt: at(25) }, 75).state;
    expect(state.classification).toBe('STATIONARY');
    expect(state.intervalSeconds).toBe(30);

    // Dead-band (1.8 m/s) preserves STATIONARY
    state = classifyMovementFix(state, { latitude: 30.65011, longitude: 31.15, accuracyMeters: 10, speedMps: 1.8, capturedAt: at(30) }, 75).state;
    expect(state.classification).toBe('STATIONARY');

    // Moving fix at t=32s (dwell 7s < 10s) -> stays STATIONARY
    state = classifyMovementFix(state, { latitude: 30.65012, longitude: 31.15, accuracyMeters: 10, speedMps: 3.0, capturedAt: at(32) }, 75).state;
    expect(state.classification).toBe('STATIONARY');

    // Moving fix at t=40s (dwell 15s >= 10s) -> transitions to MOVING (10s)
    state = classifyMovementFix(state, { latitude: 30.6503, longitude: 31.15, accuracyMeters: 10, speedMps: 3.0, capturedAt: at(40) }, 75).state;
    expect(state.classification).toBe('MOVING');
    expect(state.intervalSeconds).toBe(10);
  });

  it('handles missing speed via displacement (<=5m stationary, >15m moving)', () => {
    let state = createInitialMovementState();
    state = classifyMovementFix(state, { latitude: 30.65, longitude: 31.15, accuracyMeters: 10, speedMps: null, capturedAt: at(0) }, 75).state;
    state = classifyMovementFix(state, { latitude: 30.65001, longitude: 31.15, accuracyMeters: 10, speedMps: null, capturedAt: at(10) }, 75).state;
    state = classifyMovementFix(state, { latitude: 30.65002, longitude: 31.15, accuracyMeters: 10, speedMps: null, capturedAt: at(25) }, 75).state;
    expect(state.classification).toBe('STATIONARY');

    // Displacement > 15m (~55m) with missing speed after 10s dwell -> MOVING
    state = classifyMovementFix(state, { latitude: 30.6505, longitude: 31.15, accuracyMeters: 10, speedMps: null, capturedAt: at(40) }, 75).state;
    expect(state.classification).toBe('MOVING');
  });
});
