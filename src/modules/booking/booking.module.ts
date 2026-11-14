import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AuthModule } from '../auth/auth.module';
import { SecurityModule } from '../security/security.module';
import { BOOKING_ENTITIES } from './entities/booking.entities';
import { BOOKING_HOOK } from './booking.hook';
import { BookingService } from './booking.service';
import { BookingPaymentService } from './payment.service';
import { FinanceService } from './finance.service';
import { PricingService } from './pricing.service';
import { SchedulingService } from './scheduling.service';
import { PolicyService } from './policy.service';
import { BookingWorker } from './booking.worker';
import { BookingController, BookingOpsController } from './booking.controller';

/**
 * Phase 4 — Scheduling, Booking & Finance.
 *
 * `@Global()` so the `BOOKING_HOOK` provider is available to CareMatchingModule
 * without a circular import (mirrors the CASE_COMPLETION_HOOK pattern).
 * BookingService implements the hook and is called inside matching-engine
 * transactions; when the hook is absent the matching engine is unchanged.
 */
@Global()
@Module({
  imports: [
    AuthModule,
    SecurityModule,
    TypeOrmModule.forFeature(BOOKING_ENTITIES),
  ],
  controllers: [BookingController, BookingOpsController],
  providers: [
    BookingService,
    BookingPaymentService,
    FinanceService,
    PricingService,
    SchedulingService,
    PolicyService,
    BookingWorker,
    { provide: BOOKING_HOOK, useExisting: BookingService },
  ],
  exports: [
    BookingService,
    BookingPaymentService,
    FinanceService,
    PricingService,
    SchedulingService,
    PolicyService,
    BOOKING_HOOK,
  ],
})
export class BookingModule {}
