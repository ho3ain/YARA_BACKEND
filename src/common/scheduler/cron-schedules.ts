/**
 * Staggered cron schedules for every DB-backed background worker.
 *
 * Reproduced defect (BOOT-SCHED-001)
 * ----------------------------------
 * Before this change all DB-touching workers used CronExpression.EVERY_MINUTE
 * (second zero of every minute) or EVERY_5_MINUTES (second zero of every fifth
 * minute). Up to nine schedulers therefore opened a pooled transaction on the
 * SAME second (observed at HH:00:00 and HH:00:05). On a developer laptop or a
 * small PostgreSQL instance
 * that exceeded the 5s `connectionTimeoutMillis` and produced a burst of
 * `Connection terminated due to connection timeout` errors, followed by
 * `consultation lifecycle sweep failed; state left unchanged`.
 *
 * Fix: keep EXACTLY the same frequency for every worker, but spread the start
 * second. No worker is slowed down, no work is skipped, and at most one
 * DB-heavy sweep starts in any given second. Combined with the pool keep-alive
 * and the guarded cron runner, a transient connection failure becomes one
 * throttled WARN instead of seven ERROR stack traces.
 *
 * All expressions are literal strings so `@nestjs/schedule` can read them as
 * decorator metadata at bootstrap time.
 */
export const CRON_SCHEDULES = Object.freeze({
  // ── every minute, distinct seconds ───────────────────────────────────────
  assignmentRetryQueue: '5 * * * * *',
  outboxDelivery: '10 * * * * *',
  attachmentScan: '15 * * * * *',
  reminderDispatch: '20 * * * * *',
  consultationLifecycleSweep: '25 * * * * *',
  offerTimeoutSweep: '32 * * * * *',
  // ── every five minutes, distinct seconds ─────────────────────────────────
  paymentExpiry: '30 */5 * * * *',
  notificationRecovery: '35 */5 * * * *',
  reminderRetry: '40 */5 * * * *',
  // ── every ten minutes, distinct seconds ──────────────────────────────────
  medicationAdherence: '45 */10 * * * *',
  contentPublish: '50 */10 * * * *',
  contentCampaigns: '55 */10 * * * *',
  // ── hourly (five-field expression: minute hour dom mon dow) ───────────────
  deadLetterQueue: '50 * * * *',
} as const);

export type CronScheduleKey = keyof typeof CRON_SCHEDULES;
