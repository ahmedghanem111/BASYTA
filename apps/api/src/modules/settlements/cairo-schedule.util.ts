const CAIRO_TZ = 'Africa/Cairo';

interface CairoParts {
  year: number;
  month: number;
  day: number;
  weekday: string;
  hour: number;
  minute: number;
  second: number;
}

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function getCairoParts(date: Date): CairoParts {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: CAIRO_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = fmt.formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return {
    year: Number(get('year')),
    month: Number(get('month')),
    day: Number(get('day')),
    weekday: get('weekday'),
    hour: Number(get('hour')) % 24,
    minute: Number(get('minute')),
    second: Number(get('second')),
  };
}

/**
 * Converts a Cairo wall-clock date/time to an exact UTC Date (DST-safe, no hardcoded offset).
 */
export function cairoWallClockToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
): Date {
  // Initial guess in UTC, then refine by comparing formatted Cairo parts
  let candidate = new Date(Date.UTC(year, month - 1, day, hour - 2, minute, second, 0));
  for (let i = 0; i < 3; i++) {
    const p = getCairoParts(candidate);
    const wantedUtcMs = Date.UTC(year, month - 1, day, hour, minute, second);
    const actualCairoAsUtcMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const diffMs = wantedUtcMs - actualCairoAsUtcMs;
    if (diffMs === 0) break;
    candidate = new Date(candidate.getTime() + diffMs);
  }
  return candidate;
}

export interface SettlementPeriodBounds {
  periodKey: string;
  periodStart: Date;
  periodEnd: Date;
  reviewDeadlineAt: Date;
}

/**
 * Computes the most recently completed (or current Thursday 23:59) weekly settlement period
 * in Africa/Cairo timezone: Friday 00:00:00 -> Thursday 23:59:59.
 */
export function getLatestSettlementPeriodBounds(now = new Date()): SettlementPeriodBounds {
  const cairo = getCairoParts(now);
  const dayIdx = WEEKDAY_INDEX[cairo.weekday] ?? 0;

  // Days since Thursday (4): if Thu and before 23:59, go back 7 days to previous Thursday
  let daysBack = (dayIdx - 4 + 7) % 7;
  if (daysBack === 0 && (cairo.hour < 23 || (cairo.hour === 23 && cairo.minute < 59))) {
    daysBack = 7;
  }

  const endWall = new Date(Date.UTC(cairo.year, cairo.month - 1, cairo.day - daysBack));
  const endY = endWall.getUTCFullYear();
  const endM = endWall.getUTCMonth() + 1;
  const endD = endWall.getUTCDate();

  const startWall = new Date(Date.UTC(endY, endM - 1, endD - 6));
  const startY = startWall.getUTCFullYear();
  const startM = startWall.getUTCMonth() + 1;
  const startD = startWall.getUTCDate();

  const periodStart = cairoWallClockToUtc(startY, startM, startD, 0, 0, 0);
  const periodEnd = cairoWallClockToUtc(endY, endM, endD, 23, 59, 59);
  const reviewDeadlineAt = new Date(periodEnd.getTime() + 24 * 60 * 60 * 1000);
  const periodKey = `CAIRO-${endY}-${String(endM).padStart(2, '0')}-${String(endD).padStart(2, '0')}`;

  return { periodKey, periodStart, periodEnd, reviewDeadlineAt };
}
