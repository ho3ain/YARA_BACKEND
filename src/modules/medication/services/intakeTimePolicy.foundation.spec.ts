import {
  policyFromAccount,
  resolveStreakAnchor,
} from './intakeTimePolicy';

const taken = new Date('2026-09-05T00:10:00.000Z');
const planned = new Date('2026-09-04T04:30:00.000Z');

describe('recorded time policy (SET-006)', () => {
  it('counts a dose against the day it was planned for', () => {
    expect(
      resolveStreakAnchor(
        { taken_at: taken, expected_at: planned, scheduled_time: null },
        'scheduled',
      ),
    ).toBe(planned);
  });

  it('counts a dose against the moment it happened', () => {
    expect(
      resolveStreakAnchor(
        { taken_at: taken, expected_at: planned, scheduled_time: null },
        'actual',
      ),
    ).toBe(taken);
  });

  it('never invents a plan for an ad-hoc dose', () => {
    expect(
      resolveStreakAnchor(
        { taken_at: taken, expected_at: null, scheduled_time: null },
        'scheduled',
      ),
    ).toBe(taken);
  });

  it('reads an unknown preference as the real time, not as a guess', () => {
    expect(policyFromAccount(null)).toBe('actual');
    expect(policyFromAccount(undefined)).toBe('actual');
    expect(policyFromAccount('scheduled')).toBe('scheduled');
  });
});
