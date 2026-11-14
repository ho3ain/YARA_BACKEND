import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';

import { BookingService } from './booking.service';
import { BookingPaymentService } from './payment.service';
import { FinanceService } from './finance.service';

/**
 * Booking workers (staggered, idempotent, SKIP LOCKED):
 *  - hold expiry (every 5 minutes)
 *  - stale payment intent expiry (every 10 minutes)
 *  - payout eligibility sweep (hourly)
 */
@Injectable()
export class BookingWorker {
  private readonly logger = new Logger(BookingWorker.name);

  constructor(
    private readonly bookings: BookingService,
    private readonly payments: BookingPaymentService,
    private readonly finance: FinanceService,
  ) {}

  @Cron('*/5 * * * *')
  async expireHolds(): Promise<void> {
    try {
      const result = await this.bookings.expireHolds(100);
      if (result.expired > 0) {
        this.logger.log(`Expired ${result.expired} booking holds`);
      }
    } catch (err) {
      this.logger.error(
        'expireHolds failed',
        err instanceof Error ? err.stack : String(err),
      );
    }
  }

  @Cron('*/10 * * * *')
  async expireStalePayments(): Promise<void> {
    try {
      const result = await this.payments.expireStaleIntents(100);
      if (result.expired > 0) {
        this.logger.log(`Expired ${result.expired} stale payment intents`);
      }
    } catch (err) {
      this.logger.error(
        'expireStalePayments failed',
        err instanceof Error ? err.stack : String(err),
      );
    }
  }

  @Cron('0 * * * *')
  async sweepPayouts(): Promise<void> {
    try {
      const result = await this.finance.sweepEligiblePayouts(100);
      if (result.eligible > 0) {
        this.logger.log(`Marked ${result.eligible} payouts eligible`);
      }
    } catch (err) {
      this.logger.error(
        'sweepPayouts failed',
        err instanceof Error ? err.stack : String(err),
      );
    }
  }
}
