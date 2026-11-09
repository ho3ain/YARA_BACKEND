import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { CRON_SCHEDULES } from '../../../common/scheduler/cron-schedules';
import {
  SchedulerFailureReporter,
  runGuardedCron,
} from '../../../common/scheduler/scheduler-failure';

import { InjectRepository } from '@nestjs/typeorm';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Repository } from 'typeorm';
import { ConfigService } from '@nestjs/config';

import { Notification } from '../../../entities/notification/notification.entity';
import { NotificationAttempt } from '../../../entities/notification/notification-attempt.entity';
import {
  NOTIFICATION_QUEUE,
  NotificationJobs,
} from '../queues/notification.queue';
import { NotificationChannel } from '../enums/notification-channel.enum';

/**
 * Notification Cron Service (NOT-005, NEW-01).
 *
 * Recovery sweep for stuck notifications:
 *   - Notifications in PENDING for too long are re-enqueued. The
 *     Notification.idempotency_key and claims reduce ordinary duplicate
 *     processing, but do not prevent duplicate provider calls across crashes
 *     or lease expiry. The `in_app` channel is
 *     excluded: it has no provider and stays PENDING until it is read,
 *     so it is never "stuck".
 *   - Stale CLAIMED attempts (claim_expires_at < NOW) are released.
 *
 * The cron and Worker can race. An atomic claim permits one owner while the
 * lease remains valid, not a guarantee against overlapping provider calls
 * after expiry. This sweep re-enqueues old PENDING rows; it is not proof of
 * end-to-end recovery or exactly-once delivery.
 *
 * Redis is optional: if BullModule was not configured (no
 * REDIS_HOST), the cron logs and returns. The rest of the recovery
 * (stale-claim release) still runs.
 */
@Injectable()
export class NotificationCronService {
  private readonly cronFailures = new SchedulerFailureReporter(
    new Logger(NotificationCronService.name),
  );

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

  @Cron(CRON_SCHEDULES.notificationRecovery)
  async recoverStuckCron(): Promise<void> {
    return runGuardedCron<void>(
      this.cronFailures,
      'notification-recovery',
      undefined,
      () => this.recoverStuck(),
    );
  }

  async recoverStuck(): Promise<void> {
    const stuckBefore = new Date(Date.now() - this.STUCK_AFTER_MIN * 60 * 1000);

    // 1. Find stuck PENDING notifications.
    //
    // FIX: exclude the in_app channel. An in-app notification is PENDING BY
    // DESIGN — NotificationCreatorService persists it with status=PENDING and
    // deliberately does NOT enqueue it, because there is no provider to call;
    // it stays pending until the user reads it. Sweeping it as "stuck"
    // re-enqueued it every cycle, the worker then rejected it with
    // "IN_APP notifications do not require provider dispatch", the status never
    // changed, and the next sweep picked it up again — an endless loop that
    // produced permanent ERROR-level log noise and, because the recovery jobs
    // are added with attempts=5 and removeOnFail=false, an ever-growing pile of
    // failed jobs in Redis. Worse, it blinded the sweep itself: a control whose
    // purpose is to surface genuinely stuck SMS/EMAIL/PUSH deliveries cannot do
    // that while it is busy re-enqueueing rows that were never meant to move.
    const stuck = await this.notificationRepository
      .createQueryBuilder('n')
      .where('n.status = :status', { status: 'pending' })
      .andWhere('n.channel <> :inApp', {
        inApp: NotificationChannel.IN_APP,
      })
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
      this.logger.log(`Released ${released.affected} stale claim(s) for retry`);
    }
  }
}
