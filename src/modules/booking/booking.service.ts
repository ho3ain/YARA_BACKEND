import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { randomUUID } from 'crypto';

import {
  BOOKING_OPS_SERVICE,
  DEFAULT_CURRENCY,
  DEFAULT_HOLD_TTL_MINUTES,
  assertBookingTransition,
  type BookingActorKind,
} from './booking.constants';
import type { BookingHook } from './booking.hook';
import { PricingService } from './pricing.service';
import { SchedulingService } from './scheduling.service';
import { RlsContextService } from '../security/services/rls-context.service';

export interface BookingView {
  booking_id: string;
  booking_number: string;
  patient_user_id: string;
  provider_user_id: string;
  service_type_key: string;
  slot_id: string | null;
  care_request_id: string | null;
  care_assignment_id: string | null;
  service_case_id: string | null;
  status: string;
  pricing_snapshot: Record<string, unknown> | null;
  hold_expires_at: string | null;
  confirmed_at: string | null;
  created_at: string;
  version: number;
}

/**
 * Booking core. All mutations run inside a single DB transaction with
 * advisory lock + FOR UPDATE on the slot row (double-booking prevention),
 * capacity accounting on the slot, and an append-only booking_events row.
 * Booking state NEVER changes consultation state by itself.
 */
@Injectable()
export class BookingService implements BookingHook {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly pricing: PricingService,
    private readonly scheduling: SchedulingService,
    private readonly rls: RlsContextService,
  ) {}

  private async withBookingOps<T>(
    fn: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.dataSource.transaction(async (manager) => {
      await manager.query<Record<string, unknown>[]>(
        `SELECT set_config('app.rls_service', $1, true)`,
        [BOOKING_OPS_SERVICE],
      );
      return fn(manager);
    });
  }

  private async loadBooking(
    manager: EntityManager,
    bookingId: string,
    forUpdate = false,
  ): Promise<Record<string, unknown>> {
    const rows = await manager.query<Record<string, unknown>[]>(
      `SELECT * FROM booking.bookings WHERE booking_id = $1
       ${forUpdate ? 'FOR UPDATE' : ''}`,
      [bookingId],
    );
    if (rows.length === 0) {
      throw new NotFoundException('BOOKING_NOT_FOUND');
    }
    return rows[0];
  }

  private async recordEvent(
    manager: EntityManager,
    input: {
      bookingId: string;
      eventType: string;
      fromStatus: string | null;
      toStatus: string | null;
      actorUserId: string | null;
      actorRole: string | null;
      reasonCode?: string | null;
      metadata?: Record<string, unknown>;
    },
  ): Promise<void> {
    await manager.query<Record<string, unknown>[]>(
      `INSERT INTO booking.booking_events
         (booking_id, event_type, from_status, to_status, actor_user_id,
          actor_role, reason_code, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        input.bookingId,
        input.eventType,
        input.fromStatus,
        input.toStatus,
        input.actorUserId,
        input.actorRole,
        input.reasonCode ?? null,
        JSON.stringify(input.metadata ?? {}),
      ],
    );
  }

  private async transition(
    manager: EntityManager,
    booking: Record<string, unknown>,
    to: string,
    actor: BookingActorKind,
    eventType: string,
    actorUserId: string | null,
    actorRole: string | null,
    reasonCode?: string | null,
    metadata?: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const from = booking.status as string;
    assertBookingTransition(from as never, to as never, actor);
    const rows = await manager.query<Record<string, unknown>[]>(
      `UPDATE booking.bookings
       SET status = $2::varchar, version = version + 1, updated_at = now(),
           confirmed_at = CASE WHEN $2::varchar = 'CONFIRMED' THEN now() ELSE confirmed_at END,
           started_at = CASE WHEN $2::varchar = 'IN_PROGRESS' THEN now() ELSE started_at END,
           completed_at = CASE WHEN $2::varchar = 'COMPLETED' THEN now() ELSE completed_at END,
           cancelled_at = CASE WHEN $2::varchar = 'CANCELLED' THEN now() ELSE cancelled_at END
       WHERE booking_id = $1
       RETURNING *`,
      [booking.booking_id, to],
    );
    await this.recordEvent(manager, {
      bookingId: booking.booking_id as string,
      eventType,
      fromStatus: from,
      toStatus: to,
      actorUserId,
      actorRole,
      reasonCode,
      metadata,
    });
    // TypeORM returns [rows, count] for UPDATE...RETURNING.
    const result: Record<string, unknown> =
      Array.isArray(rows) && Array.isArray(rows[0])
        ? (rows[0][0] as Record<string, unknown>)
        : rows[0];
    return result;
  }

  /** Release slot capacity + reservation for a booking (idempotent). */
  private async releaseSlotCapacity(
    manager: EntityManager,
    booking: Record<string, unknown>,
  ): Promise<void> {
    const slotId = booking.slot_id as string | null;
    const reservationId = booking.slot_reservation_id as string | null;
    if (reservationId) {
      await manager.query<Record<string, unknown>[]>(
        `UPDATE care_matching.slot_reservations
         SET status = 'RELEASED'
         WHERE reservation_id = $1 AND status IN ('HELD', 'CONFIRMED')`,
        [reservationId],
      );
    }
    if (slotId) {
      await manager.query<Record<string, unknown>[]>(
        `UPDATE care_matching.provider_availability_slots
         SET capacity_reserved = GREATEST(0, capacity_reserved - 1),
             status = CASE WHEN status = 'HELD' THEN 'AVAILABLE' ELSE status END,
             updated_at = now()
         WHERE slot_id = $1`,
        [slotId],
      );
    }
  }

  // ── Create hold (specific-provider flow) ───────────────────────────────
  async createHold(input: {
    patientUserId: string;
    providerUserId: string;
    slotId: string;
    serviceTypeKey: string;
    idempotencyKey: string;
  }): Promise<BookingView> {
    // Eligibility (Phase 3 provider eligibility, base check) — evaluated
    // under the consultation-lifecycle-ops context that owns user_profiles.
    const [eligRow] = await this.rls.withService(
      'consultation-lifecycle-ops',
      (svc) =>
        svc.query<Array<{ eligible: boolean }>>(
          `SELECT user_profiles.provider_is_eligible($1::uuid, NULL) AS eligible`,
          [input.providerUserId],
        ),
    );
    if (!eligRow?.eligible) {
      throw new ConflictException('PROVIDER_NOT_ELIGIBLE');
    }

    return this.withBookingOps(async (manager) => {
      // Idempotency: same patient + key returns the existing booking.
      const existing = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.bookings
         WHERE patient_user_id = $1 AND idempotency_key = $2
         LIMIT 1`,
        [input.patientUserId, input.idempotencyKey],
      );
      if (existing.length > 0) {
        return this.toView(existing[0]);
      }

      // Slot lock (advisory + FOR UPDATE) — double-booking prevention.
      await manager.query<Record<string, unknown>[]>(
        `SELECT pg_advisory_xact_lock(hashtext('care_slot:' || $1::text)::bigint)`,
        [input.slotId],
      );
      const slotRows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM care_matching.provider_availability_slots
         WHERE slot_id = $1 FOR UPDATE`,
        [input.slotId],
      );
      if (slotRows.length === 0) {
        throw new NotFoundException('SLOT_NOT_FOUND');
      }
      const slot = slotRows[0];
      if (slot.provider_user_id !== input.providerUserId) {
        throw new ConflictException('SLOT_PROVIDER_MISMATCH');
      }
      if (slot.status !== 'AVAILABLE') {
        throw new ConflictException('SLOT_NOT_AVAILABLE');
      }
      if (new Date(slot.starts_at as string).getTime() <= Date.now()) {
        throw new ConflictException('SLOT_IN_PAST');
      }
      if (Number(slot.capacity_reserved) >= Number(slot.capacity_total)) {
        throw new ConflictException('SLOT_CAPACITY_EXCEEDED');
      }

      // Schedule exception check (holiday/leave/unavailable).
      const exception = await manager.query<Record<string, unknown>[]>(
        `SELECT 1 FROM booking.schedule_exceptions
         WHERE provider_user_id = $1
           AND exception_date = ($2::timestamptz AT TIME ZONE COALESCE(
                 (SELECT timezone FROM care_matching.provider_operational_profiles WHERE user_id = $1),
                 'Asia/Tehran'))::date
         LIMIT 1`,
        [input.providerUserId, slot.starts_at],
      );
      if (exception.length > 0) {
        throw new ConflictException('PROVIDER_UNAVAILABLE_ON_DATE');
      }

      // Pricing snapshot (immutable).
      const pricing = await this.pricing.buildSnapshot({
        patientUserId: input.patientUserId,
        providerUserId: input.providerUserId,
        serviceTypeKey: input.serviceTypeKey,
      });

      // Hold TTL from policy or default.
      const policy = await this.scheduling.activeSchedulingPolicy(
        input.serviceTypeKey,
      );
      const holdTtlMinutes =
        policy?.hold_ttl_minutes ?? DEFAULT_HOLD_TTL_MINUTES;
      const holdExpiresAt = new Date(Date.now() + holdTtlMinutes * 60_000);

      const bookingNumber = `BK-${new Date().getFullYear()}-${randomUUID().slice(0, 8).toUpperCase()}`;

      const bookingRows = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO booking.bookings
           (booking_number, patient_user_id, provider_user_id, service_type_id,
            service_type_key, slot_id, status, idempotency_key,
            pricing_snapshot, hold_expires_at)
         SELECT $1, $2, $3, st.service_type_id, $4, $5, 'HELD', $6, $7, $8
         FROM service_case.service_types st
         WHERE st.domain = 'pharmacist_services' AND st.key = $4::varchar
         RETURNING *`,
        [
          bookingNumber,
          input.patientUserId,
          input.providerUserId,
          input.serviceTypeKey,
          input.slotId,
          input.idempotencyKey,
          JSON.stringify(pricing.snapshot),
          holdExpiresAt.toISOString(),
        ],
      );
      const booking = bookingRows[0];

      const reservationRows = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO care_matching.slot_reservations
           (slot_id, reserved_for_user_id, status, expires_at)
         VALUES ($1, $2, 'HELD', $3)
         RETURNING reservation_id`,
        [input.slotId, input.patientUserId, holdExpiresAt.toISOString()],
      );
      const reservationId = reservationRows[0].reservation_id as string;

      await manager.query<Record<string, unknown>[]>(
        `UPDATE booking.bookings
         SET slot_reservation_id = $2, updated_at = now()
         WHERE booking_id = $1`,
        [booking.booking_id, reservationId],
      );
      await manager.query<Record<string, unknown>[]>(
        `UPDATE care_matching.provider_availability_slots
         SET capacity_reserved = capacity_reserved + 1,
             status = CASE WHEN capacity_reserved + 1 >= capacity_total
                           THEN 'HELD' ELSE status END,
             updated_at = now()
         WHERE slot_id = $1`,
        [input.slotId],
      );

      await this.recordEvent(manager, {
        bookingId: booking.booking_id as string,
        eventType: 'booking.created',
        fromStatus: null,
        toStatus: 'HELD',
        actorUserId: input.patientUserId,
        actorRole: 'patient',
        metadata: {
          slot_id: input.slotId,
          hold_expires_at: holdExpiresAt.toISOString(),
        },
      });

      const fresh = await this.loadBooking(
        manager,
        booking.booking_id as string,
      );
      return this.toView(fresh);
    });
  }

  // ── Confirm after payment verification ─────────────────────────────────
  async confirmAfterPayment(input: {
    bookingId: string;
    actorUserId: string;
    actorRole: string;
  }): Promise<BookingView> {
    return this.withBookingOps(async (manager) => {
      const booking = await this.loadBooking(manager, input.bookingId, true);
      if (booking.status === 'CONFIRMED') return this.toView(booking);
      if (booking.status !== 'HELD') {
        throw new ConflictException(
          `BOOKING_NOT_CONFIRMABLE: ${booking.status as string}`,
        );
      }
      if (
        booking.hold_expires_at &&
        new Date(booking.hold_expires_at as string).getTime() <= Date.now()
      ) {
        throw new ConflictException('HOLD_EXPIRED');
      }
      const intent = await manager.query<Record<string, unknown>[]>(
        `SELECT status FROM booking.payment_intents
         WHERE booking_id = $1 AND status = 'CAPTURED'
         ORDER BY created_at DESC LIMIT 1`,
        [input.bookingId],
      );
      if (intent.length === 0) {
        throw new ConflictException(
          'PAYMENT_VERIFICATION_REQUIRED: booking has no captured payment',
        );
      }
      const updated = await this.transition(
        manager,
        booking,
        'CONFIRMED',
        'system',
        'booking.confirmed',
        input.actorUserId,
        input.actorRole,
      );
      return this.toView(updated);
    });
  }

  // ── Cancel (patient/provider/admin) ────────────────────────────────────
  async cancel(input: {
    bookingId: string;
    actorUserId: string;
    actorRole: 'patient' | 'provider' | 'admin';
    reason?: string;
  }): Promise<BookingView> {
    return this.withBookingOps(async (manager) => {
      const booking = await this.loadBooking(manager, input.bookingId, true);
      if (
        input.actorRole === 'patient' &&
        booking.patient_user_id !== input.actorUserId
      ) {
        throw new ForbiddenException('BOOKING_NOT_OWNED');
      }
      if (
        input.actorRole === 'provider' &&
        booking.provider_user_id !== input.actorUserId
      ) {
        throw new ForbiddenException('BOOKING_NOT_OWNED');
      }
      if (booking.status === 'CANCELLED') return this.toView(booking);
      if (booking.status === 'COMPLETED' || booking.status === 'EXPIRED') {
        throw new ConflictException(
          `BOOKING_NOT_CANCELLABLE: ${booking.status}`,
        );
      }
      const updated = await this.transition(
        manager,
        booking,
        'CANCELLED',
        input.actorRole,
        'booking.cancelled',
        input.actorUserId,
        input.actorRole,
        input.reason ?? null,
      );
      await this.releaseSlotCapacity(manager, booking);
      return this.toView(updated);
    });
  }

  // ── Reschedule: new capacity first, then release old ───────────────────
  async reschedule(input: {
    bookingId: string;
    newSlotId: string;
    actorUserId: string;
    actorRole: 'patient' | 'provider' | 'admin';
    reason?: string;
  }): Promise<BookingView> {
    return this.withBookingOps(async (manager) => {
      const booking = await this.loadBooking(manager, input.bookingId, true);
      if (
        input.actorRole === 'patient' &&
        booking.patient_user_id !== input.actorUserId
      ) {
        throw new ForbiddenException('BOOKING_NOT_OWNED');
      }
      if (
        input.actorRole === 'provider' &&
        booking.provider_user_id !== input.actorUserId
      ) {
        throw new ForbiddenException('BOOKING_NOT_OWNED');
      }
      if (booking.status !== 'CONFIRMED' && booking.status !== 'HELD') {
        throw new ConflictException(
          `BOOKING_NOT_RESCHEDULABLE: ${booking.status as string}`,
        );
      }

      // Lock the NEW slot first.
      await manager.query<Record<string, unknown>[]>(
        `SELECT pg_advisory_xact_lock(hashtext('care_slot:' || $1::text)::bigint)`,
        [input.newSlotId],
      );
      const newSlotRows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM care_matching.provider_availability_slots
         WHERE slot_id = $1 FOR UPDATE`,
        [input.newSlotId],
      );
      if (newSlotRows.length === 0) {
        throw new NotFoundException('SLOT_NOT_FOUND');
      }
      const newSlot = newSlotRows[0];
      if (newSlot.provider_user_id !== booking.provider_user_id) {
        throw new ConflictException('SLOT_PROVIDER_MISMATCH');
      }
      if (newSlot.status !== 'AVAILABLE') {
        throw new ConflictException('SLOT_NOT_AVAILABLE');
      }
      if (Number(newSlot.capacity_reserved) >= Number(newSlot.capacity_total)) {
        throw new ConflictException('SLOT_CAPACITY_EXCEEDED');
      }

      const holdTtlMinutes = DEFAULT_HOLD_TTL_MINUTES;
      const holdExpiresAt = new Date(Date.now() + holdTtlMinutes * 60_000);

      const reservationRows = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO care_matching.slot_reservations
           (slot_id, reserved_for_user_id, status, expires_at)
         VALUES ($1, $2, 'HELD', $3)
         RETURNING reservation_id`,
        [input.newSlotId, booking.patient_user_id, holdExpiresAt.toISOString()],
      );
      const newReservationId = reservationRows[0].reservation_id as string;

      await manager.query<Record<string, unknown>[]>(
        `UPDATE care_matching.provider_availability_slots
         SET capacity_reserved = capacity_reserved + 1,
             status = CASE WHEN capacity_reserved + 1 >= capacity_total
                           THEN 'HELD' ELSE status END,
             updated_at = now()
         WHERE slot_id = $1`,
        [input.newSlotId],
      );

      // Now release the OLD slot and move the booking.
      await this.releaseSlotCapacity(manager, booking);
      await this.transition(
        manager,
        booking,
        'RESCHEDULED',
        input.actorRole,
        'booking.rescheduled',
        input.actorUserId,
        input.actorRole,
        input.reason ?? null,
        { new_slot_id: input.newSlotId },
      );
      await manager.query<Record<string, unknown>[]>(
        `UPDATE booking.bookings
         SET slot_id = $2, slot_reservation_id = $3, updated_at = now()
         WHERE booking_id = $1`,
        [booking.booking_id, input.newSlotId, newReservationId],
      );
      const fresh = await this.loadBooking(
        manager,
        booking.booking_id as string,
      );
      return this.toView(fresh);
    });
  }

  // ── Expire holds (worker) ──────────────────────────────────────────────
  async expireHolds(limit = 100): Promise<{ expired: number }> {
    return this.withBookingOps(async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.bookings
         WHERE status = 'HELD' AND hold_expires_at IS NOT NULL
           AND hold_expires_at <= now()
         ORDER BY hold_expires_at ASC
         LIMIT $1
         FOR UPDATE SKIP LOCKED`,
        [limit],
      );
      let expired = 0;
      for (const booking of rows) {
        await this.transition(
          manager,
          booking,
          'EXPIRED',
          'system',
          'booking.expired',
          null,
          'system',
          'HOLD_TTL_EXPIRED',
        );
        await this.releaseSlotCapacity(manager, booking);
        expired += 1;
      }
      return { expired };
    });
  }

  // ── Attendance (no-show / delay / connection recovery) ─────────────────
  async recordAttendance(input: {
    bookingId: string;
    eventType: string;
    actorUserId: string;
    actorRole: string;
    note?: string;
  }): Promise<{ attendance_id: string }> {
    return this.withBookingOps(async (manager) => {
      const booking = await this.loadBooking(manager, input.bookingId, true);
      if (
        booking.patient_user_id !== input.actorUserId &&
        booking.provider_user_id !== input.actorUserId
      ) {
        throw new ForbiddenException('BOOKING_NOT_OWNED');
      }
      const rows = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO booking.attendance_events
           (booking_id, event_type, actor_user_id, actor_role, note)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING attendance_id`,
        [
          input.bookingId,
          input.eventType,
          input.actorUserId,
          input.actorRole,
          input.note ?? null,
        ],
      );
      return { attendance_id: rows[0].attendance_id as string };
    });
  }

  // ── Link to the Phase 3 chain (CareRequest/Assignment/Case) ────────────
  async linkCareChain(input: {
    bookingId: string;
    careRequestId?: string | null;
    careAssignmentId?: string | null;
    serviceCaseId?: string | null;
  }): Promise<void> {
    await this.withBookingOps(async (manager) => {
      await manager.query<Record<string, unknown>[]>(
        `UPDATE booking.bookings
         SET care_request_id = COALESCE($2, care_request_id),
             care_assignment_id = COALESCE($3, care_assignment_id),
             service_case_id = COALESCE($4, service_case_id),
             updated_at = now()
         WHERE booking_id = $1`,
        [
          input.bookingId,
          input.careRequestId ?? null,
          input.careAssignmentId ?? null,
          input.serviceCaseId ?? null,
        ],
      );
    });
  }

  async findById(
    bookingId: string,
    actorUserId: string,
    actorRole: string,
  ): Promise<BookingView> {
    return this.withBookingOps(async (manager) => {
      const booking = await this.loadBooking(manager, bookingId);
      if (
        actorRole !== 'admin' &&
        booking.patient_user_id !== actorUserId &&
        booking.provider_user_id !== actorUserId
      ) {
        throw new ForbiddenException('BOOKING_NOT_OWNED');
      }
      return this.toView(booking);
    });
  }

  async listForPatient(patientUserId: string): Promise<BookingView[]> {
    return this.withBookingOps(async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.bookings
         WHERE patient_user_id = $1
         ORDER BY created_at DESC LIMIT 100`,
        [patientUserId],
      );
      return rows.map((r: Record<string, unknown>) => this.toView(r));
    });
  }

  async listForProvider(providerUserId: string): Promise<BookingView[]> {
    return this.withBookingOps(async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.bookings
         WHERE provider_user_id = $1
         ORDER BY created_at DESC LIMIT 100`,
        [providerUserId],
      );
      return rows.map((r: Record<string, unknown>) => this.toView(r));
    });
  }

  async listOps(input: {
    status?: string;
    providerUserId?: string;
    patientUserId?: string;
    limit: number;
    offset: number;
  }): Promise<{ items: BookingView[]; total: number }> {
    return this.withBookingOps(async (manager) => {
      const totalRows = await manager.query<Record<string, unknown>[]>(
        `SELECT count(*)::int AS total FROM booking.bookings
         WHERE ($1::text IS NULL OR status = $1)
           AND ($2::text IS NULL OR provider_user_id::text = $2)
           AND ($3::text IS NULL OR patient_user_id::text = $3)`,
        [
          input.status ?? null,
          input.providerUserId ?? null,
          input.patientUserId ?? null,
        ],
      );
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.bookings
         WHERE ($1::text IS NULL OR status = $1)
           AND ($2::text IS NULL OR provider_user_id::text = $2)
           AND ($3::text IS NULL OR patient_user_id::text = $3)
         ORDER BY created_at DESC
         LIMIT $4 OFFSET $5`,
        [
          input.status ?? null,
          input.providerUserId ?? null,
          input.patientUserId ?? null,
          input.limit,
          input.offset,
        ],
      );
      return {
        items: rows.map((r: Record<string, unknown>) => this.toView(r)),
        total: totalRows[0].total as number,
      };
    });
  }

  // ── BookingHook implementation (called inside matching transactions) ───
  async onOfferDispatched(input: {
    manager: EntityManager;
    careRequestId: string;
    offerId: string;
    slotId: string | null;
    reservationId: string | null;
    patientUserId: string;
    providerUserId: string;
    providerType: 'doctor' | 'pharmacist';
    serviceTypeKey: string;
    expiresAt: Date;
  }): Promise<void> {
    if (!input.slotId) return;
    const pricing = await this.pricing.buildSnapshot({
      patientUserId: input.patientUserId,
      providerUserId: input.providerUserId,
      serviceTypeKey: input.serviceTypeKey,
    });
    const bookingNumber = `BK-${new Date().getFullYear()}-${randomUUID().slice(0, 8).toUpperCase()}`;
    const rows = await input.manager.query<Record<string, unknown>[]>(
      `INSERT INTO booking.bookings
         (booking_number, patient_user_id, provider_user_id, service_type_id,
          service_type_key, slot_id, slot_reservation_id, care_request_id,
          status, idempotency_key, pricing_snapshot, hold_expires_at)
       SELECT $1, $2, $3, st.service_type_id, $4, $5, $6, $7, 'HELD', $8, $9, $10
       FROM service_case.service_types st
       WHERE st.domain = 'pharmacist_services' AND st.key = $4::varchar
       RETURNING booking_id`,
      [
        bookingNumber,
        input.patientUserId,
        input.providerUserId,
        input.serviceTypeKey,
        input.slotId,
        input.reservationId,
        input.careRequestId,
        `offer:${input.offerId}`,
        JSON.stringify(pricing.snapshot),
        input.expiresAt.toISOString(),
      ],
    );
    const bookingId = rows[0].booking_id as string;
    await this.recordEvent(input.manager, {
      bookingId,
      eventType: 'booking.created',
      fromStatus: null,
      toStatus: 'HELD',
      actorUserId: null,
      actorRole: 'system',
      metadata: { offer_id: input.offerId, source: 'matching_offer' },
    });
  }

  async onAssignmentFinalized(input: {
    manager: EntityManager;
    careRequestId: string;
    assignmentId: string;
    offerId: string;
    patientUserId: string;
    providerUserId: string;
    providerType: 'doctor' | 'pharmacist';
    serviceTypeKey: string;
  }): Promise<void> {
    const rows = await input.manager.query<Record<string, unknown>[]>(
      `SELECT * FROM booking.bookings
       WHERE care_request_id = $1 AND status = 'HELD'
       ORDER BY created_at DESC LIMIT 1
       FOR UPDATE`,
      [input.careRequestId],
    );
    if (rows.length === 0) return;
    const booking = rows[0];
    await input.manager.query<Record<string, unknown>[]>(
      `UPDATE booking.bookings
       SET care_assignment_id = $2, updated_at = now()
       WHERE booking_id = $1`,
      [booking.booking_id, input.assignmentId],
    );
    await this.transition(
      input.manager,
      booking,
      'CONFIRMED',
      'system',
      'booking.confirmed',
      null,
      'system',
      null,
      { assignment_id: input.assignmentId },
    );
  }

  async onSessionStarted(input: {
    manager: EntityManager;
    careRequestId: string;
    assignmentId: string;
    serviceCaseId: string;
    patientUserId: string;
    providerUserId: string;
  }): Promise<void> {
    const rows = await input.manager.query<Record<string, unknown>[]>(
      `SELECT * FROM booking.bookings
       WHERE care_assignment_id = $1 AND status IN ('CONFIRMED', 'RESCHEDULED')
       ORDER BY created_at DESC LIMIT 1
       FOR UPDATE`,
      [input.assignmentId],
    );
    if (rows.length === 0) return;
    const booking = rows[0];
    await input.manager.query<Record<string, unknown>[]>(
      `UPDATE booking.bookings
       SET service_case_id = $2, updated_at = now()
       WHERE booking_id = $1`,
      [booking.booking_id, input.serviceCaseId],
    );
    await this.transition(
      input.manager,
      booking,
      'IN_PROGRESS',
      'system',
      'booking.in_progress',
      null,
      'system',
      null,
      { service_case_id: input.serviceCaseId },
    );
  }

  async onAssignmentCancelled(input: {
    manager: EntityManager;
    careRequestId: string;
    assignmentId: string | null;
    actorUserId: string;
    reason: string;
  }): Promise<void> {
    const rows = await input.manager.query<Record<string, unknown>[]>(
      `SELECT * FROM booking.bookings
       WHERE (care_request_id = $1 OR care_assignment_id = $2)
         AND status IN ('HELD', 'CONFIRMED', 'RESCHEDULED')
       ORDER BY created_at DESC LIMIT 1
       FOR UPDATE`,
      [input.careRequestId, input.assignmentId],
    );
    if (rows.length === 0) return;
    const booking = rows[0];
    await this.transition(
      input.manager,
      booking,
      'CANCELLED',
      'system',
      'booking.cancelled',
      input.actorUserId,
      'system',
      input.reason,
      { source: 'assignment_cancelled' },
    );
    await this.releaseSlotCapacity(input.manager, booking);
  }

  private toView(row: Record<string, unknown>): BookingView {
    const toIso = (v: unknown): string | null => {
      if (v === null || v === undefined) return null;
      const d = v instanceof Date ? v : new Date(v as string);
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    };
    return {
      booking_id: row.booking_id as string,
      booking_number: row.booking_number as string,
      patient_user_id: row.patient_user_id as string,
      provider_user_id: row.provider_user_id as string,
      service_type_key: row.service_type_key as string,
      slot_id: (row.slot_id as string | null) ?? null,
      care_request_id: (row.care_request_id as string | null) ?? null,
      care_assignment_id: (row.care_assignment_id as string | null) ?? null,
      service_case_id: (row.service_case_id as string | null) ?? null,
      status: row.status as string,
      pricing_snapshot:
        (row.pricing_snapshot as Record<string, unknown> | null) ?? null,
      hold_expires_at: toIso(row.hold_expires_at),
      confirmed_at: toIso(row.confirmed_at),
      created_at: toIso(row.created_at) ?? new Date().toISOString(),
      version: Number(row.version),
    };
  }
}

export { DEFAULT_CURRENCY };
