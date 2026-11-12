/**
 * Which instant an intake counts against (SET-006 «مبنای زمان ثبت»).
 *
 * The account chooses the rule; this module is the only place that applies it, so
 * the streak, the adherence projection and the client's display cannot each
 * invent their own answer.
 *
 * `scheduled`   — the planned slot, so a dose swallowed at 00:10 for an 08:00
 *                 plan still belongs to the day it was prescribed for;
 * `actual`      — the moment it really happened;
 * a log with no planned slot (an ad-hoc dose) always falls back to the real
 * time, because inventing a plan would be a fabrication.
 */
export type RecordedTimePolicy = 'scheduled' | 'actual';

/** The three instants an intake log carries. Any of them can be absent. */
export interface IntakeTimestamps {
  taken_at?: Date | null;
  expected_at?: Date | null;
  scheduled_time?: Date | null;
}

export function resolveStreakAnchor(
  log: IntakeTimestamps,
  policy: RecordedTimePolicy,
  now: Date = new Date(),
): Date {
  const actual = log.taken_at ?? now;
  if (policy === 'actual') return actual;
  return log.expected_at ?? log.scheduled_time ?? actual;
}

/** Unknown or unlinked accounts read by the moment the dose was taken. */
export function policyFromAccount(
  value: string | null | undefined,
): RecordedTimePolicy {
  return value === 'scheduled' ? 'scheduled' : 'actual';
}
