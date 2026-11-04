import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, Repository } from 'typeorm';

import { ApiIdempotencyKey } from '../../../entities/public/idempotency-key.entity';

/**
 * Q14 / DR-12 — idempotency key retention (90-day engineering default).
 *
 * Keys exist so a replayed mutation can be answered from the stored response
 * instead of executing twice. They must not live forever: the table grows
 * without bound and stored response snapshots age into a liability. The
 * default retention window is 90 days, configurable through
 * `IDEMPOTENCY_RETENTION_DAYS`.
 *
 * Safety properties:
 *   - The window must cover the longest supported offline replay / client
 *     retry window. Deleting a key that a still-supported client may replay
 *     would reopen exactly the double-execution window the key exists to
 *     close, so the purge refuses absurdly small windows (< 1 day) instead
 *     of honouring a misconfiguration.
 *   - After expiry a replayed key is simply unknown and the request executes
 *     as new — the documented behaviour; domain-level natural keys and
 *     uniqueness constraints remain the second line of defence, which is why
 *     the window can be finite at all.
 *   - Keys contain no PHI: the key itself is an opaque client token, the
 *     endpoint is a route template, and the stored response is the API
 *     response the caller already received.
 */
export const IDEMPOTENCY_RETENTION_DEFAULT_DAYS = 90;
export const IDEMPOTENCY_RETENTION_MIN_DAYS = 1;

export function resolveIdempotencyRetentionDays(
  raw: string | undefined,
): number {
  if (!raw) return IDEMPOTENCY_RETENTION_DEFAULT_DAYS;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < IDEMPOTENCY_RETENTION_MIN_DAYS) {
    return IDEMPOTENCY_RETENTION_DEFAULT_DAYS;
  }
  return parsed;
}

@Injectable()
export class IdempotencyRetentionService {
  private readonly logger = new Logger(IdempotencyRetentionService.name);
  private readonly retentionDays = resolveIdempotencyRetentionDays(
    process.env.IDEMPOTENCY_RETENTION_DAYS,
  );

  constructor(
    @InjectRepository(ApiIdempotencyKey)
    private readonly keys: Repository<ApiIdempotencyKey>,
  ) {}

  /** Deletes keys older than the retention window; returns how many. */
  async purgeExpired(now: Date = new Date()): Promise<number> {
    const cutoff = new Date(
      now.getTime() - this.retentionDays * 24 * 60 * 60 * 1000,
    );
    const result = await this.keys.delete({ created_at: LessThan(cutoff) });
    const removed = result.affected ?? 0;
    if (removed > 0) {
      this.logger.log(
        `idempotency retention: purged ${removed} key(s) older than ${this.retentionDays} day(s)`,
      );
    }
    return removed;
  }

  @Cron(CronExpression.EVERY_DAY_AT_3AM, { name: 'idempotency-retention' })
  async scheduledPurge(): Promise<void> {
    try {
      await this.purgeExpired();
    } catch (error) {
      // A failed purge must never take the API down with the scheduler; the
      // next run retries. The failure is logged, not swallowed silently.
      this.logger.error(`idempotency retention purge failed: ${String(error)}`);
    }
  }
}
