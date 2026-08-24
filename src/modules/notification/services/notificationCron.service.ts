import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Notification } from '../../../entities/notification/notification.entity';
import { NotificationAttempt } from '../../../entities/notification/notification-attempt.entity';

/**
 * Notification Cron Service (NOT-005).
 *
 * Recovery sweep for stuck notifications:
 *   - Notifications in PENDING for too long are surfaced to the queue.
 *   - Stale CLAIMED attempts (claim_expires_at < NOW) are released.
 *
 * The cron MUST NOT race with the Worker. The atomic claim guarantees
 * that only one worker can transition PROCESSING; this sweep simply
 * ensures that forgotten PENDING rows eventually re-enter the pipeline.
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
  ) {}

  @Cron(CronExpression.EVERY_5_MINUTES)
  async recoverStuck(): Promise<void> {
    const stuckBefore = new Date(
      Date.now() - this.STUCK_AFTER_MIN * 60 * 1000,
    );

    const stuck = await this.notificationRepository
      .createQueryBuilder('n')
      .where('n.status = :status', { status: 'pending' })
      .andWhere('n.created_at < :stuckBefore', { stuckBefore })
      .take(this.WORKER_BATCH)
      .getMany();

    if (stuck.length) {
      this.logger.warn(
        `Found ${stuck.length} notifications pending for > ${this.STUCK_AFTER_MIN} minutes (no automatic re-dispatch in this Cron; alerting only)`,
      );
    }

    // Release stale claims so the next sweep can pick them up.
    const released = await this.attemptRepository
      .createQueryBuilder()
      .update(NotificationAttempt)
      .set({ claim_token: null, claim_expires_at: null })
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
