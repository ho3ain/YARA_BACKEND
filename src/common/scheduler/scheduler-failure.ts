import { Logger, ServiceUnavailableException } from '@nestjs/common';

/**
 * Expected, recoverable scheduler failures vs. real defects (BOOT-SCHED-002).
 *
 * A missing/inactive product policy is NOT a bug: PSP, scanner, notification
 * templates and payment reconciliation are still OPEN owner decisions. Until
 * the owner approves them the worker MUST fail closed (do nothing, change no
 * state). A transient PostgreSQL connection drop is likewise recoverable: the
 * next tick re-runs the same idempotent sweep.
 *
 * Previously both were thrown out of a `@Cron` method, so `@nestjs/schedule`
 * logged them as `ERROR [Scheduler] <exception + full stack>` every minute.
 * This module turns them into ONE throttled WARN per worker while keeping every
 * unexpected error loud (ERROR + stack). No policy, payment, notification or
 * delivery is fabricated; the fallback is always "zero work, state unchanged".
 */
export type SchedulerFailureKind =
  'policy_not_effective' | 'transient_database' | 'unexpected';

const TRANSIENT_SQLSTATES = new Set([
  '08000', // connection_exception
  '08001', // sqlclient_unable_to_establish_sqlconnection
  '08003', // connection_does_not_exist
  '08004', // sqlserver_rejected_establishment_of_sqlconnection
  '08006', // connection_failure
  '08007', // transaction_resolution_unknown
  '57P01', // admin_shutdown
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now
  '53300', // too_many_connections
  '40001', // serialization_failure
  '40P01', // deadlock_detected
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EPIPE',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
]);

const TRANSIENT_MESSAGE_PATTERNS: readonly RegExp[] = [
  /connection terminated/i,
  /connection timeout/i,
  /connection timed out/i,
  /connection reset/i,
  /connection refused/i,
  /connection unexpectedly/i,
  /server closed the connection/i,
  /terminating connection/i,
  /client has encountered a connection error/i,
  /timeout expired/i,
  /remaining connection slots are reserved/i,
  /too many clients already/i,
];

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function codeOf(error: unknown): string {
  if (typeof error !== 'object' || error === null) return '';
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code.toUpperCase() : '';
}

export function classifySchedulerFailure(error: unknown): SchedulerFailureKind {
  const message = messageOf(error);
  if (/^POLICY_NOT_EFFECTIVE\b/i.test(message)) return 'policy_not_effective';
  if (
    error instanceof ServiceUnavailableException &&
    /POLICY_NOT_EFFECTIVE|NOT_CONFIGURED|NOT_APPROVED/i.test(message)
  ) {
    return 'policy_not_effective';
  }
  if (TRANSIENT_SQLSTATES.has(codeOf(error))) return 'transient_database';
  if (TRANSIENT_MESSAGE_PATTERNS.some((pattern) => pattern.test(message))) {
    return 'transient_database';
  }
  return 'unexpected';
}

/** PHI/token/secret-free, single-line, bounded error summary for logs. */
export function summarizeSchedulerError(error: unknown): string {
  let text = messageOf(error)
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
  const redactions: ReadonlyArray<readonly [RegExp, string]> = [
    [/ghp_[A-Za-z0-9]+/g, '[REDACTED_TOKEN]'],
    [/github_pat_[A-Za-z0-9_]+/g, '[REDACTED_TOKEN]'],
    [/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]'],
    [/\b[0-9a-f]{40,}\b/gi, '[REDACTED_HEX]'],
  ];
  for (const [pattern, replacement] of redactions) {
    text = text.replace(pattern, replacement);
  }
  return text.slice(0, 300);
}

/**
 * Reports a scheduler failure once per throttle window for expected/recoverable
 * conditions, and always for unexpected ones. Nothing here swallows silently:
 * unexpected defects stay at ERROR level with the stack attached.
 */
export class SchedulerFailureReporter {
  private readonly lastReported = new Map<string, number>();

  constructor(
    private readonly logger: Logger,
    private readonly throttleMs = 5 * 60_000,
  ) {}

  report(key: string, error: unknown, now = Date.now()): void {
    const kind = classifySchedulerFailure(error);
    const summary = summarizeSchedulerError(error);
    if (kind === 'unexpected') {
      this.logger.error(
        `[${key}] failed; state left unchanged (${kind}): ${summary}`,
        error instanceof Error ? error.stack : undefined,
      );
      return;
    }
    const previous = this.lastReported.get(key) ?? 0;
    if (now - previous < this.throttleMs) return;
    this.lastReported.set(key, now);
    this.logger.warn(
      `[${key}] skipped; state left unchanged (${kind}): ${summary}`,
    );
  }

  /** A successful run clears the throttle so the next real incident is visible. */
  reset(key: string): void {
    this.lastReported.delete(key);
  }
}

/**
 * Cron entry-point wrapper. On failure it returns `fallback` (never a fake
 * success) and reports through `SchedulerFailureReporter`. Direct/service calls
 * keep their original throwing contract; only the `@Cron` wrapper is guarded.
 */
export async function runGuardedCron<T>(
  reporter: SchedulerFailureReporter,
  key: string,
  fallback: T,
  work: () => Promise<T>,
): Promise<T> {
  try {
    const result = await work();
    reporter.reset(key);
    return result;
  } catch (error) {
    reporter.report(key, error);
    return fallback;
  }
}
