import { getCairoParts, getLatestSettlementPeriodBounds } from './cairo-schedule.util';

describe('Cairo Settlement Schedule (Africa/Cairo Thursday 23:59)', () => {
  it('computes Thursday 23:59:59 Africa/Cairo period end deterministically across DST', () => {
    const sampleDate = new Date('2026-07-18T12:00:00Z'); // Saturday in July (Cairo DST UTC+3)
    const bounds = getLatestSettlementPeriodBounds(sampleDate);
    const endCairo = getCairoParts(bounds.periodEnd);
    expect(endCairo.weekday).toBe('Thu');
    expect(endCairo.hour).toBe(23);
    expect(endCairo.minute).toBe(59);
    expect(endCairo.second).toBe(59);
    expect(bounds.reviewDeadlineAt.getTime() - bounds.periodEnd.getTime()).toBe(24 * 60 * 60 * 1000);
  });
});
