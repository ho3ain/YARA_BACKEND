import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import { NotificationAttempt } from '../../../entities/notification/notification-attempt.entity';

/**
 * Notification Claim Service (NOT-005).
 *
 * Implements atomic, race-safe claim semantics for NotificationAttempts.
 *
 * The atomic claim uses a single conditional UPDATE:
 *
 *   UPDATE notification_attempts
 *   SET status = 'CLAIMED', claim_token = $1, claimed_at = NOW(),
 *       claim_expires_at = NOW() + interval
 *   WHERE attempt_id = $2
 *     AND ((status = 'PROCESSING' AND claim_token IS NULL) OR
 *          (status IN ('CLAIMED','PROCESSING') AND claim_expires_at < NOW()))
 *
 * If the UPDATE affects 0 rows, another worker already holds the claim.
 *
 * The claim_expires_at guards against worker crashes. A stale claim is
 * recoverable by any worker that wins the next atomic update.
 */
@Injectable()
export class NotificationClaimService {
  private static readonly CLAIM_TTL_MS = 5 * 60 * 1000; // 5 minutes

  constructor(
    @InjectRepository(NotificationAttempt)
    private readonly attemptRepo: Repository<NotificationAttempt>,
  ) {}

  /**
   * Attempts to atomically claim the given attempt. Returns the new
   * claim token on success, or null if another worker already holds it.
   */
  async tryClaim(attemptId: string): Promise<string | null> {
    const token = randomUUID();
    const expiresAt = new Date(
      Date.now() + NotificationClaimService.CLAIM_TTL_MS,
    );

    const result = await this.attemptRepo
      .createQueryBuilder()
      .update(NotificationAttempt)
      .set({
        status: 'CLAIMED',
        claim_token: token,
        claimed_at: () => 'NOW()',
        claim_expires_at: expiresAt,
      })
      .where('attempt_id = :id', { id: attemptId })
      .andWhere(
        '((status = :ready AND claim_token IS NULL) OR (status IN (:...claimable) AND claim_expires_at IS NOT NULL AND claim_expires_at < NOW()))',
        { ready: 'PROCESSING', claimable: ['CLAIMED', 'PROCESSING'] },
      )
      .execute();

    if (!result.affected) {
      return null;
    }
    return token;
  }

  /**
   * Transitions the attempt from CLAIMED to PROCESSING. Returns true on
   * success, false if the claim is no longer valid.
   */
  async startProcessing(
    attemptId: string,
    claimToken: string,
  ): Promise<boolean> {
    const result = await this.attemptRepo
      .createQueryBuilder()
      .update(NotificationAttempt)
      .set({
        status: 'PROCESSING',
        started_at: () => 'NOW()',
      })
      .where('attempt_id = :id', { id: attemptId })
      .andWhere('claim_token = :token', { token: claimToken })
      .andWhere('claim_expires_at > NOW()')
      .execute();

    return Boolean(result.affected);
  }

  /**
   * Releases a claim without changing status (e.g. on transient error).
   * Returns true on success.
   */
  async releaseClaim(attemptId: string, claimToken: string): Promise<boolean> {
    const result = await this.attemptRepo
      .createQueryBuilder()
      .update(NotificationAttempt)
      .set({
        status: 'PROCESSING',
        claim_token: null,
        claimed_at: null,
        claim_expires_at: null,
      })
      .where('attempt_id = :id', { id: attemptId })
      .andWhere('claim_token = :token', { token: claimToken })
      .execute();
    return Boolean(result.affected);
  }

  /**
   * Finalises the attempt. `status` must be one of the canonical
   * terminal statuses. Returns true on success.
   */
  async finalise(
    attemptId: string,
    claimToken: string,
    nextStatus:
      | 'PROVIDER_ACCEPTED'
      | 'DELIVERED'
      | 'REJECTED'
      | 'FAILED'
      | 'DEAD_LETTERED',
    payload: {
      latency_ms: number;
      error_message?: string;
      error_code?: string;
      provider_response?: Record<string, unknown>;
    },
  ): Promise<boolean> {
    const result = await this.attemptRepo
      .createQueryBuilder()
      .update(NotificationAttempt)
      .set({
        status: nextStatus,
        finished_at: () => 'NOW()',
        latency_ms: payload.latency_ms,
        error_message: payload.error_message ?? null,
        error_code: payload.error_code ?? null,
        provider_response: payload.provider_response
          ? (payload.provider_response as never)
          : null,
        claim_token: null,
        claim_expires_at: null,
      })
      .where('attempt_id = :id', { id: attemptId })
      .andWhere('claim_token = :token', { token: claimToken })
      .execute();
    return Boolean(result.affected);
  }
}
