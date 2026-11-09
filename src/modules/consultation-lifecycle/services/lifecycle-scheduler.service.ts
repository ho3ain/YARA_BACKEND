import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { CRON_SCHEDULES } from '../../../common/scheduler/cron-schedules';
import {
  SchedulerFailureReporter,
  runGuardedCron,
} from '../../../common/scheduler/scheduler-failure';
import { ConsultationLifecycleService } from './lifecycle.service';

/**
 * ONE server-clock scheduler for the consultation lifecycle. The legacy
 * CaseSlaService cron is disabled; no duplicate SLA event can be emitted.
 * Subscription expiry and in-app notice dispatch are idempotent workers.
 *
 * BOOT-SCHED-001/002: the sweep starts on its own second (not the shared
 * HH:00:00 burst) and a missing owner policy / transient DB drop is reported
 * as ONE throttled WARN with zero work, never as an ERROR stack trace. State
 * is always left unchanged on failure; nothing is fabricated.
 */
@Injectable()
export class ConsultationLifecycleScheduler {
  private readonly logger = new Logger(ConsultationLifecycleScheduler.name);
  private readonly cronFailures = new SchedulerFailureReporter(this.logger);

  constructor(private readonly lifecycle: ConsultationLifecycleService) {}

  @Cron(CRON_SCHEDULES.consultationLifecycleSweep)
  async handle(): Promise<void> {
    await runGuardedCron<void>(
      this.cronFailures,
      'consultation-lifecycle-sweep',
      undefined,
      async () => {
        const now = new Date();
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
      },
    );
  }
}
