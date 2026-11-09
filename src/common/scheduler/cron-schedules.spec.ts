import { CRON_SCHEDULES } from './cron-schedules';

const PER_MINUTE = [
  'assignmentRetryQueue',
  'outboxDelivery',
  'attachmentScan',
  'reminderDispatch',
  'consultationLifecycleSweep',
] as const;

const PER_FIVE_MINUTES = [
  'paymentExpiry',
  'notificationRecovery',
  'reminderRetry',
] as const;

const PER_TEN_MINUTES = [
  'medicationAdherence',
  'contentPublish',
  'contentCampaigns',
] as const;

function secondOf(expression: string): string {
  const parts = expression.trim().split(/\s+/);
  if (parts.length !== 6) {
    throw new Error(`expected a six-field cron expression, got ${expression}`);
  }
  return parts[0];
}

describe('BOOT-SCHED-001 — staggered DB worker schedules', () => {
  it('keeps every DB worker on its original frequency', () => {
    for (const key of PER_MINUTE) {
      expect(CRON_SCHEDULES[key]).toMatch(/^\d+ \* \* \* \* \*$/);
    }
    for (const key of PER_FIVE_MINUTES) {
      expect(CRON_SCHEDULES[key]).toMatch(/^\d+ \*\/5 \* \* \* \*$/);
    }
    for (const key of PER_TEN_MINUTES) {
      expect(CRON_SCHEDULES[key]).toMatch(/^\d+ \*\/10 \* \* \* \*$/);
    }
    expect(CRON_SCHEDULES.deadLetterQueue).toBe('50 * * * *');
  });

  it('gives every worker a distinct start second (no pooled-connection burst)', () => {
    const seconds = [
      ...PER_MINUTE,
      ...PER_FIVE_MINUTES,
      ...PER_TEN_MINUTES,
    ].map((key) => secondOf(CRON_SCHEDULES[key]));
    expect(new Set(seconds).size).toBe(seconds.length);
  });

  it('never reuses the old collision second (0) for a per-minute worker', () => {
    for (const key of PER_MINUTE) {
      expect(secondOf(CRON_SCHEDULES[key])).not.toBe('0');
    }
  });
});
