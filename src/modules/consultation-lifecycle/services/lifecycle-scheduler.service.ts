import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';

import { ConsultationLifecycleService } from './lifecycle.service';

/**
 * ONE server-clock scheduler for the consultation lifecycle. The legacy
 * CaseSlaService cron is disabled; no duplicate SLA event can be emitted.
 * Subscription expiry and in-app notice dispatch are idempotent workers.
 */
@Injectable()
export class ConsultationLifecycleScheduler {
  private readonly logger = new Logger(ConsultationLifecycleScheduler.name);

  constructor(private readonly lifecycle: ConsultationLifecycleService) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async handle(): Promise<void> {
    const now = new Date();
    try {
      const result = await this.lifecycle.sweep(now);
      const expired = await this.lifecycle.expireSubscriptions(now);
      const notices = await this.lifecycle.dispatchPendingNotices(now);
      if (
        result.acceptance_expired ||
        result.one_hour_warnings ||
        result.response_sla_breaches ||
        result.chats_auto_closed ||
        result.earnings_released ||
        expired.expired ||
        notices.dispatched ||
        notices.blocked
      ) {
        this.logger.log(
          `consultation lifecycle sweep: ${JSON.stringify({ ...result, expired, notices })}`,
        );
      }
    } catch {
      this.logger.error(
        'consultation lifecycle sweep failed; state left unchanged',
      );
    }
  }
}
