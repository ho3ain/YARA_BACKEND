import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';

import { Notification } from '../../../entities/notification/notification.entity';
import { NotificationAttempt } from '../../../entities/notification/notification-attempt.entity';
import { NOTIFICATION_QUEUE, NotificationJobs } from '../queues/notification.queue';

/**
 * Notification Cron Service (NOT-005, NEW-01).
 *
 * Recovery sweep for stuck notifications:
 *   - Notifications in PENDING for too long are re-enqueued. The
 *     Notification.idempotency_key (set by the Creator) prevents
 *     duplicate processing on the worker side.
 *   - Stale CLAIMED attempts (claim_expires_at < NOW) are released.
 *
 * The cron MUST NOT race with the Worker. The atomic claim
 * guarantees that only one worker can transition PROCESSING; this
 * sweep simply ensures that forgotten PENDING rows eventually
 * re-enter the pipeline.
 *
 * Redis is optional: if BullModule was not configured (no
 * REDIS_HOST), the cron logs and returns. The rest of the recovery
 * (stale-claim release) still runs.
 */
@Injectable()
export class NotificationCronService {
  private readonly logger = new Logger(NotificationCronService.name);

  private readonly STUCK_AFTER_MIN = 15;
  private readonly WORKER_BATCH = 100;

  constructor(
    @InjectRepository(Notification)
    private notificationRepository: Repository<Notification>,
    @InjectRepository(NotificationAttempt)
    private attemptRepository: Repository<NotificationAttempt>,
    private config: ConfigService,
    @InjectQueue(NOTIFICATION_QUEUE)
    private notificationQueue: Queue | undefined,
  ) {}

  @Cron(CronExpression.EVERY_5_MINUTES)
  async recoverStuck(): Promise<void> {
    const stuckBefore = new Date(
      Date.now() - this.STUCK_AFTER_MIN * 60 * 1000,
    );

    // 1. Find stuck PENDING notifications.
    const stuck = await this.notificationRepository
      .createQueryBuilder('n')
      .where('n.status = :status', { status: 'pending' })
      .andWhere('n.created_at < :stuckBefore', { stuckBefore })
      .take(this.WORKER_BATCH)
      .getMany();

    // 2. Re-dispatch via the canonical queue. The worker is
    // race-safe via NotificationClaimService.
    if (stuck.length) {
      if (!this.notificationQueue) {
        this.logger.warn(
          `Found ${stuck.length} PENDING notifications but Redis is not configured (REDIS_HOST unset); skipping re-dispatch. Stale-claim release still runs.`,
        );
      } else {
        let enqueued = 0;
        for (const n of stuck) {
          // Idempotency: the notification has its own idempotency_key
          // (set by the Creator). The Bull job itself is given a
          // unique jobId derived from notification_id so BullMQ
          // also dedupes at the queue layer.
          try {
            await this.notificationQueue.add(
              NotificationJobs.SEND_NOTIFICATION,
              { notificationId: n.notification_id },
              {
                jobId: `recover-${n.notification_id}`,
                removeOnComplete: true,
                removeOnFail: false,
                attempts: 5,
                backoff: { type: 'exponential', delay: 5000 },
              },
            );
            enqueued++;
          } catch (err) {
            this.logger.warn(
              `Failed to re-dispatch notification ${n.notification_id}: ${(err as Error).message}`,
            );
          }
        }
        this.logger.log(
          `Re-dispatched ${enqueued} stuck notification(s) (Redis available)`,
        );
      }
    }

    // 3. Release stale claims so the next sweep can pick them up.
    //    PH1-CONC-005: We also reset `status` to 'PROCESSING' (or
    //    back to 'CLAIMED' — we use 'PROCESSING' which is the
    //    canonical "ready to be re-claimed" status per
    //    NotificationClaimService.tryClaim). This ensures the
    //    tryClaim WHERE clause matches on the next attempt.
    const released = await this.attemptRepository
      .createQueryBuilder()
      .update(NotificationAttempt)
      .set({
        status: 'PROCESSING',
        claim_token: null,
        claim_expires_at: null,
      })
      .where('claim_expires_at IS NOT NULL')
      .andWhere('claim_expires_at < NOW()')
      .execute();

    if (released.affected) {
      this.logger.log(
        `Released ${released.affected} stale claim(s) for retry`,
      );
    }
  }
}
