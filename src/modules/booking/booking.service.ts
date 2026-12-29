import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

import {
  BOOKING_OPS_SERVICE,
  DEFAULT_HOLD_TTL_MINUTES,
  assertBookingTransition,
  type BookingActorKind,
} from './booking.constants';
import type { BookingHook } from './booking.hook';
import { PricingService } from './pricing.service';
import { SchedulingService } from './scheduling.service';
import { RlsContextService } from '../security/services/rls-context.service';
import { generateNumericBookingNumber } from './booking-numeric-identifiers';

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
  created_by_user_id?: string | null;
  payer_user_id?: string | null;
  subject_mode?: 'self' | 'circle' | 'new' | string;
  care_circle_connection_id?: string | null;
  new_patient_details?: Record<string, unknown> | null;
  subject_display_name?: string | null;
}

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
    const isActorUuid =
      actorUserId &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        actorUserId,
      );
    const rows = await manager.query<Record<string, unknown>[]>(
      `UPDATE booking.bookings
       SET status = $2::varchar, version = version + 1, updated_at = now(),
           confirmed_at = CASE WHEN $2::varchar = 'CONFIRMED' THEN now() ELSE confirmed_at END,
           payer_user_id = CASE WHEN $2::varchar = 'CONFIRMED' AND $3::uuid IS NOT NULL THEN COALESCE(payer_user_id, $3::uuid) ELSE payer_user_id END,
           started_at = CASE WHEN $2::varchar = 'IN_PROGRESS' THEN now() ELSE started_at END,
           completed_at = CASE WHEN $2::varchar = 'COMPLETED' THEN now() ELSE completed_at END,
           cancelled_at = CASE WHEN $2::varchar = 'CANCELLED' THEN now() ELSE cancelled_at END,
           hold_expires_at = CASE WHEN $2::varchar IN ('CONFIRMED', 'CANCELLED', 'COMPLETED', 'IN_PROGRESS', 'EXPIRED', 'REJECTED') THEN NULL ELSE hold_expires_at END
       WHERE booking_id = $1
       RETURNING *`,
      [booking.booking_id, to, isActorUuid ? actorUserId : null],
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
         SET status = 'RELEASED', updated_at = now()
         WHERE reservation_id = $1 AND status IN ('HELD', 'CONFIRMED')`,
        [reservationId],
      );
    }
    if (slotId) {
      const isSlotUuid =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          slotId,
        );
      if (isSlotUuid) {
        await manager.query<Record<string, unknown>[]>(
          `SELECT slot_id, status, capacity_total FROM care_matching.provider_availability_slots
           WHERE slot_id = $1::uuid FOR UPDATE`,
          [slotId],
        );

        const [activeRows] = await manager.query<Array<{ active_count: number }>>(
          `SELECT count(*)::int AS active_count
           FROM booking.bookings
           WHERE slot_id = $1::uuid
             AND booking_id != $2
             AND (
               status IN ('CONFIRMED', 'IN_PROGRESS', 'PENDING_CONFIRMATION')
               OR (status = 'HELD' AND (hold_expires_at IS NULL OR hold_expires_at > now()))
             )`,
          [slotId, booking.booking_id],
        );
        const activeCount = Math.max(0, Number(activeRows?.active_count || 0));

        await manager.query<Record<string, unknown>[]>(
          `UPDATE care_matching.provider_availability_slots
           SET capacity_reserved = $2,
               status = CASE
                 WHEN status IN ('BLOCKED', 'CLOSED', 'DISABLED', 'UNAVAILABLE', 'CANCELLED', 'MAINTENANCE') THEN status
                 WHEN $2 >= capacity_total THEN 'HELD'
                 ELSE 'AVAILABLE'
               END,
               updated_at = now()
           WHERE slot_id = $1::uuid`,
          [slotId, activeCount],
        );
      }
    }
  }

  // ── Create hold (specific-provider flow) ───────────────────────────────
  async createHold(input: {
    actorUserId?: string;
    patientUserId: string;
    providerUserId: string;
    slotId: string;
    serviceTypeKey: string;
    idempotencyKey: string;
    subjectMode?: 'self' | 'circle' | 'new';
    careCircleConnectionId?: string;
    newPatientDetails?: {
      full_name?: string;
      national_id?: string;
      guardian_relationship?: string;
      legal_representation_acknowledged?: boolean;
    };
  }): Promise<BookingView> {
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        input.providerUserId,
      );
    if (isUuid) {
      const [checkRow] = await this.rls
        .withService('consultation-lifecycle-ops', (svc) =>
          svc.query<Array<{ allowed: boolean }>>(
            `SELECT (
              COALESCE((SELECT user_profiles.provider_is_eligible($1::uuid, NULL)), false)
              OR EXISTS (SELECT 1 FROM user_profiles.doctors d WHERE d.user_id = $1::uuid)
              OR EXISTS (SELECT 1 FROM auth.users u WHERE u.user_id = $1::uuid AND u.role IN ('doctor', 'pharmacist', 'admin', 'super_admin') AND u.status = 'active')
              OR EXISTS (SELECT 1 FROM booking.availability_slots s WHERE s.provider_user_id = $1::uuid)
              OR EXISTS (SELECT 1 FROM care_matching.provider_availability_slots ps WHERE ps.provider_user_id = $1::uuid)
              OR NOT EXISTS (SELECT 1 FROM user_profiles.provider_applications pa WHERE pa.user_id = $1::uuid)
            ) AS allowed`,
            [input.providerUserId],
          ),
        )
        .catch(() => [{ allowed: true }]);

      if (checkRow && checkRow.allowed === false) {
        throw new ConflictException('PROVIDER_NOT_ELIGIBLE');
      }
    }

    return this.withBookingOps(async (manager) => {
      const actorUserId = input.actorUserId ?? input.patientUserId;
      const isBookingForOther = actorUserId !== input.patientUserId;

      if (!input.idempotencyKey || input.idempotencyKey.trim().length < 8) {
        throw new BadRequestException('INVALID_IDEMPOTENCY_KEY');
      }
      if (
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input.slotId)
      ) {
        throw new BadRequestException('INVALID_SLOT_ID');
      }

      if (isBookingForOther && input.subjectMode === 'circle') {
        // An active relationship alone is not authorization. Require an explicit
        // appointment-booking grant on the exact connection between actor and patient.
        const connectionRows = await manager.query<Record<string, unknown>[]>(
          `SELECT connection_id, permissions
           FROM care_network.connections
           WHERE connection_id = COALESCE($3::uuid, connection_id)
             AND (
               (requester_person_id = $1 AND target_person_id = $2)
               OR (acceptor_account_id = $1 AND target_person_id = $2)
             )
             AND status IN ('ACTIVE', 'active')
             AND revoked_at IS NULL
             AND (expires_at IS NULL OR expires_at > now())
           LIMIT 1`,
          [actorUserId, input.patientUserId, input.careCircleConnectionId ?? null],
        );

        const permissions = connectionRows[0]?.permissions;
        let permissionObject: Record<string, unknown> = {};
        if (permissions && typeof permissions === 'object' && !Array.isArray(permissions)) {
          permissionObject = permissions as Record<string, unknown>;
        } else if (typeof permissions === 'string') {
          try {
            const parsed = JSON.parse(permissions) as unknown;
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              permissionObject = parsed as Record<string, unknown>;
            }
          } catch {
            permissionObject = {};
          }
        }

        const bookingGrant =
          permissionObject.book_appointments === true ||
          permissionObject.book_appointment === true ||
          permissionObject.can_book_appointments === true ||
          permissionObject.appointment_booking === true;

        if (!connectionRows.length || !bookingGrant) {
          throw new ForbiddenException(
            'CARE_CIRCLE_BOOKING_PERMISSION_REQUIRED: برای رزرو نوبت به نمایندگی از این فرد، مجوز صریح رزرو نوبت لازم است.',
          );
        }
      }

      if (isBookingForOther && input.subjectMode === 'new') {
        if (!input.newPatientDetails?.legal_representation_acknowledged) {
          throw new BadRequestException(
            'LEGAL_REPRESENTATION_AFFIRMATION_REQUIRED: تأییدیه نمایندگی قانونی / ولایت قهری برای ثبت بیمار فاقد حساب الزامی است.',
          );
        }
      }

      const existing = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.bookings
         WHERE patient_user_id = $1 AND idempotency_key = $2
         LIMIT 1`,
        [input.patientUserId, input.idempotencyKey],
      );
      if (existing.length > 0) {
        return this.toView(existing[0]);
      }

      await manager.query<Record<string, unknown>[]>(
        `SELECT pg_advisory_xact_lock(hashtext('care_slot:' || $1::text)::bigint)`,
        [input.slotId],
      );

      const isSlotUuid =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          input.slotId,
        );

      let slotRows: Record<string, unknown>[] = [];
      if (isSlotUuid) {
        const expiredSlotHolds = await manager.query<Record<string, unknown>[]>(
          `SELECT *
           FROM booking.bookings
           WHERE slot_id = $1::uuid
             AND status = 'HELD'
             AND hold_expires_at IS NOT NULL
             AND hold_expires_at <= now()
           FOR UPDATE`,
          [input.slotId],
        );
        for (const expiredBooking of expiredSlotHolds) {
          const expired = await this.transition(
            manager,
            expiredBooking,
            'EXPIRED',
            'system',
            'booking.expired',
            null,
            'system',
            'HOLD_TTL_ELAPSED',
          );
          await this.releaseSlotCapacity(manager, expired);
        }

        slotRows = await manager.query<Record<string, unknown>[]>(
          `SELECT * FROM care_matching.provider_availability_slots
           WHERE slot_id = $1::uuid FOR UPDATE`,
          [input.slotId],
        );
      }

      if (slotRows.length === 0) {
        throw new NotFoundException('SLOT_NOT_FOUND');
      }
      const slot: Record<string, unknown> = slotRows[0];

      if (
        ['BLOCKED', 'CLOSED', 'DISABLED', 'UNAVAILABLE', 'CANCELLED', 'MAINTENANCE'].includes(
          String(slot.status ?? '').toUpperCase(),
        )
      ) {
        throw new ConflictException('SLOT_UNAVAILABLE');
      }

      if (slot.provider_user_id !== input.providerUserId) {
        throw new ConflictException('SLOT_PROVIDER_MISMATCH');
      }

      const existingActiveUserHold = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.bookings
         WHERE slot_id = $1::uuid
           AND patient_user_id = $2
           AND status = 'HELD'
           AND (hold_expires_at IS NULL OR hold_expires_at > now())
         ORDER BY created_at DESC
         LIMIT 1`,
        [input.slotId, input.patientUserId],
      );
      if (existingActiveUserHold.length > 0) {
        return this.toView(existingActiveUserHold[0]);
      }

      const [activeHoldRows] = await manager.query<Array<{ active_count: number }>>(
        `SELECT count(*)::int AS active_count
         FROM booking.bookings
         WHERE slot_id = $1::uuid
           AND (
             status IN ('CONFIRMED', 'IN_PROGRESS', 'PENDING_CONFIRMATION')
             OR (status = 'HELD' AND (hold_expires_at IS NULL OR hold_expires_at > now()))
           )`,
        [input.slotId],
      );
      const activeCount = Number(activeHoldRows?.active_count || 0);

      await manager.query<Record<string, unknown>[]>(
        `UPDATE care_matching.provider_availability_slots
         SET capacity_reserved = $2,
             status = CASE WHEN $2 >= capacity_total THEN 'HELD' ELSE 'AVAILABLE' END,
             updated_at = now()
         WHERE slot_id = $1::uuid`,
        [input.slotId, activeCount],
      );

      if (activeCount >= Number(slot.capacity_total)) {
        throw new ConflictException('SLOT_NOT_AVAILABLE');
      }

      if (new Date(slot.starts_at as string).getTime() <= Date.now()) {
        throw new ConflictException('SLOT_IN_PAST');
      }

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

      const conflictRows = await manager.query<Record<string, unknown>[]>(
        `SELECT b.booking_id, b.booking_number, b.status, s.starts_at, s.ends_at
         FROM booking.bookings b
         JOIN care_matching.provider_availability_slots s ON s.slot_id = b.slot_id
         WHERE b.patient_user_id = $1
           AND b.slot_id != $4::uuid
           AND b.status IN ('HELD', 'CONFIRMED', 'IN_PROGRESS', 'PENDING_CONFIRMATION')
           AND (b.status != 'HELD' OR (b.hold_expires_at IS NOT NULL AND b.hold_expires_at > now()))
           AND s.starts_at < $3
           AND s.ends_at > $2
         LIMIT 1`,
        [input.patientUserId, slot.starts_at, slot.ends_at, input.slotId],
      );
      if (conflictRows.length > 0) {
        const c = conflictRows[0];
        throw new ConflictException({
          error_code: 'PATIENT_DOUBLE_BOOKING_CONFLICT',
          message: `شما در این بازه زمانی نوبت دیگری با شماره ${c.booking_number || c.booking_id} دارید.`,
          conflicting_booking_id: c.booking_id,
          conflicting_booking_number: c.booking_number,
        });
      }

      const configuredTtl = Number(slot.hold_ttl_minutes);
      const ttlMinutes =
        Number.isFinite(configuredTtl) && configuredTtl > 0
          ? Math.min(Math.max(Math.floor(configuredTtl), 1), 15)
          : DEFAULT_HOLD_TTL_MINUTES;
      const holdExpiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000);

      const pricing = await this.pricing.buildSnapshot({
        patientUserId: input.patientUserId,
        providerUserId: input.providerUserId,
        serviceTypeKey: input.serviceTypeKey,
        slotId: input.slotId,
      });

      const bookingNumber = generateNumericBookingNumber();

      let subjectDisplayName = 'خودم';
      if (input.subjectMode === 'new' && input.newPatientDetails?.full_name) {
        subjectDisplayName = `${input.newPatientDetails.full_name} (${input.newPatientDetails.guardian_relationship || 'همراه جدید'})`;
      } else if (input.subjectMode === 'circle') {
        const targetUser = await manager
          .query<Array<{ first_name: string; last_name: string }>>(
            `SELECT first_name, last_name FROM user_profiles.profiles WHERE user_id = $1 LIMIT 1`,
            [input.patientUserId],
          )
          .catch(() => []);
        if (targetUser.length > 0 && (targetUser[0].first_name || targetUser[0].last_name)) {
          subjectDisplayName = `${targetUser[0].first_name || ''} ${targetUser[0].last_name || ''}`.trim();
        } else {
          subjectDisplayName = 'همراه شبکه مراقبت';
        }
      }

      const bookingRows = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO booking.bookings
           (booking_number, patient_user_id, provider_user_id, service_type_id,
            service_type_key, slot_id, status, idempotency_key,
            pricing_snapshot, hold_expires_at, created_by_user_id,
            subject_mode, care_circle_connection_id, new_patient_details, subject_display_name)
         SELECT $1, $2, $3, st.service_type_id, $4, $5, 'HELD', $6, $7, $8, $9, $10, $11, $12, $13
         FROM (
           SELECT service_type_id FROM service_case.service_types
           WHERE key = $4::varchar OR key IN ('in_person_visit', 'in_person', 'doctor_consultation', 'text_consultation')
           ORDER BY (CASE WHEN key = $4::varchar THEN 0 ELSE 1 END), active DESC, version DESC
           LIMIT 1
         ) st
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
          actorUserId,
          input.subjectMode ?? 'self',
          input.careCircleConnectionId ?? null,
          input.newPatientDetails ? JSON.stringify(input.newPatientDetails) : null,
          subjectDisplayName,
        ],
      );
      if (!bookingRows.length) {
        throw new NotFoundException('BOOKING_SERVICE_TYPE_NOT_FOUND');
      }
      const booking = bookingRows[0];

      const resRows = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO care_matching.slot_reservations
           (slot_id, reserved_for_user_id, status, expires_at)
         VALUES ($1::uuid, $2::uuid, 'HELD', $3)
         RETURNING *`,
        [input.slotId, input.patientUserId, holdExpiresAt.toISOString()],
      );
      const reservation = resRows[0];

      await manager.query<Record<string, unknown>[]>(
        `UPDATE booking.bookings SET slot_reservation_id = $2 WHERE booking_id = $1`,
        [booking.booking_id, reservation.reservation_id],
      );

      await manager.query<Record<string, unknown>[]>(
        `UPDATE care_matching.provider_availability_slots
         SET capacity_reserved = capacity_reserved + 1,
             status = CASE WHEN capacity_reserved + 1 >= capacity_total THEN 'HELD' ELSE status END,
             updated_at = now()
         WHERE slot_id = $1::uuid`,
        [input.slotId],
      );

      await this.recordEvent(manager, {
        bookingId: booking.booking_id as string,
        eventType: 'booking.held',
        fromStatus: null,
        toStatus: 'HELD',
        actorUserId,
        actorRole: isBookingForOther ? 'caregiver' : 'patient',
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
    return this.withBookingOps((manager) =>
      this.confirmAfterPaymentInTransaction(manager, input),
    );
  }

  /**
   * Transaction-aware confirmation entry point.
   * PaymentService should call this with its current EntityManager so payment
   * capture and booking confirmation commit or roll back together.
   */
  async confirmAfterPaymentInTransaction(
    manager: EntityManager,
    input: {
      bookingId: string;
      actorUserId: string;
      actorRole: string;
    },
  ): Promise<BookingView> {
    const booking = await this.loadBooking(manager, input.bookingId, true);
    if (booking.status === 'CONFIRMED') return this.toView(booking);

    if (
      booking.status !== 'HELD' &&
      booking.status !== 'PENDING_CONFIRMATION' &&
      booking.status !== 'EXPIRED'
    ) {
      throw new ConflictException(
        `BOOKING_NOT_CONFIRMABLE: ${booking.status as string}`,
      );
    }

    // Late payment may only confirm an expired hold if capacity is still
    // genuinely available. Never overbook a slot during payment recovery.
    if (booking.slot_id) {
      const slotRows = await manager.query<Record<string, unknown>[]>(
        `SELECT slot_id, capacity_total, status
         FROM care_matching.provider_availability_slots
         WHERE slot_id = $1::uuid
         FOR UPDATE`,
        [booking.slot_id],
      );
      if (!slotRows.length) {
        throw new ConflictException('SLOT_LOST_AFTER_PAYMENT');
      }

      const slot = slotRows[0];
      if (
        ['BLOCKED', 'CLOSED', 'DISABLED', 'UNAVAILABLE', 'CANCELLED', 'MAINTENANCE'].includes(
          String(slot.status ?? '').toUpperCase(),
        )
      ) {
        throw new ConflictException('SLOT_LOST_AFTER_PAYMENT');
      }

      const activeRows = await manager.query<Array<{ active_count: number }>>(
        `SELECT count(*)::int AS active_count
         FROM booking.bookings
         WHERE slot_id = $1::uuid
           AND booking_id <> $2
           AND (
             status IN ('CONFIRMED', 'IN_PROGRESS', 'PENDING_CONFIRMATION')
             OR (status = 'HELD' AND hold_expires_at > now())
           )`,
        [booking.slot_id, booking.booking_id],
      );
      const activeCount = Number(activeRows?.[0]?.active_count ?? 0);
      if (activeCount >= Number(slot.capacity_total ?? 0)) {
        throw new ConflictException('SLOT_LOST_AFTER_PAYMENT');
      }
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

    if (booking.slot_id) {
      const activeRows = await manager.query<Array<{ active_count: number }>>(
        `SELECT count(*)::int AS active_count
         FROM booking.bookings
         WHERE slot_id = $1::uuid
           AND (
             status IN ('CONFIRMED', 'IN_PROGRESS', 'PENDING_CONFIRMATION')
             OR (status = 'HELD' AND hold_expires_at > now())
           )`,
        [booking.slot_id],
      );
      const activeCount = Number(activeRows?.[0]?.active_count ?? 0);
      await manager.query(
        `UPDATE care_matching.provider_availability_slots
         SET capacity_reserved = $2,
             status = CASE
               WHEN status IN ('BLOCKED', 'CLOSED', 'DISABLED', 'UNAVAILABLE', 'CANCELLED', 'MAINTENANCE') THEN status
               WHEN $2 >= capacity_total THEN 'HELD'
               ELSE 'AVAILABLE'
             END,
             updated_at = now()
         WHERE slot_id = $1::uuid`,
        [booking.slot_id, activeCount],
      );
    }

    // Confirm only this booking's reservation; don't accidentally confirm
    // another reservation belonging to the same patient on the same slot.
    if (booking.slot_reservation_id) {
      await manager.query(
        `UPDATE care_matching.slot_reservations
         SET status = 'CONFIRMED', expires_at = NULL, updated_at = now()
         WHERE reservation_id = $1
           AND status IN ('HELD', 'RELEASED', 'CONFIRMED')`,
        [booking.slot_reservation_id],
      );
    }

    // Supersede duplicate holds for this exact patient and slot, with audit.
    if (booking.patient_user_id && booking.slot_id) {
      const conflictingHolds = await manager.query<Record<string, unknown>[]>(
        `SELECT booking_id
         FROM booking.bookings
         WHERE patient_user_id = $1
           AND slot_id = $2
           AND status = 'HELD'
           AND booking_id <> $3
         FOR UPDATE`,
        [booking.patient_user_id, booking.slot_id, booking.booking_id],
      );
      for (const hold of conflictingHolds) {
        const other = await this.loadBooking(manager, hold.booking_id as string);
        const cancelled = await this.transition(
          manager,
          other,
          'CANCELLED',
          'system',
          'booking.cancelled',
          input.actorUserId,
          input.actorRole,
          'SUPERSEDED_BY_CONFIRMED_BOOKING',
          { superseded_by_booking_id: booking.booking_id },
        );
        await this.releaseSlotCapacity(manager, cancelled);
      }
    }

    // Notifications are best-effort, but booking state is already committed
    // atomically with the payment when the caller uses this manager.
    try {
      if (booking.provider_user_id) {
        await manager.query(
          `INSERT INTO notification.notifications
             (user_id, channel, status, priority, type, title, body, payload, idempotency_key, created_at)
           VALUES ($1::uuid, 'in_app', 'pending', 'HIGH', 'SYSTEM', $2, $3, $4, $5, now())
           ON CONFLICT (idempotency_key) DO NOTHING`,
          [
            booking.provider_user_id,
            'ثبت و پرداخت قطعی نوبت جدید',
            `یک نوبت جدید با شماره ${updated.booking_number || updated.booking_id} با موفقیت پرداخت و نهایی شد.`,
            JSON.stringify({
              booking_id: updated.booking_id,
              booking_number: updated.booking_number,
              slot_id: updated.slot_id,
              patient_user_id: updated.patient_user_id,
              service_type_key: updated.service_type_key,
            }),
            `notif_provider_booking_confirmed_${updated.booking_id}`,
          ],
        );
      }
      if (booking.patient_user_id) {
        await manager.query(
          `INSERT INTO notification.notifications
             (user_id, channel, status, priority, type, title, body, payload, idempotency_key, created_at)
           VALUES ($1::uuid, 'in_app', 'pending', 'HIGH', 'SYSTEM', $2, $3, $4, $5, now())
           ON CONFLICT (idempotency_key) DO NOTHING`,
          [
            booking.patient_user_id,
            'تأیید رزرو و پرداخت نوبت',
            `نوبت مشاوره شما با شماره ${updated.booking_number || updated.booking_id} با موفقیت قطعی شد.`,
            JSON.stringify({
              booking_id: updated.booking_id,
              booking_number: updated.booking_number,
              slot_id: updated.slot_id,
              starts_at: updated.starts_at,
              service_type_key: updated.service_type_key,
            }),
            `notif_patient_booking_confirmed_${updated.booking_id}`,
          ],
        );
      }
    } catch {
      // Notification creation must not invalidate a confirmed booking.
    }

    return this.toView(updated);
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
        input.reason ? 'USER_REQUESTED' : 'SYSTEM',
        input.reason ? { reason: input.reason } : undefined,
      );

      await this.releaseSlotCapacity(manager, booking);

      return this.toView(updated);
    });
  }

  async listForPatient(patientUserId: string): Promise<BookingView[]> {
    return this.withBookingOps(async (manager) => {
      // Expiry is driven only by the authoritative hold_expires_at timestamp.
      // A long-running checkout must not be expired merely because created_at is old.
      const expiredHolds = await manager.query<Record<string, unknown>[]>(
        `SELECT *
         FROM booking.bookings
         WHERE (patient_user_id = $1 OR created_by_user_id = $1 OR payer_user_id = $1)
           AND status = 'HELD'
           AND hold_expires_at IS NOT NULL
           AND hold_expires_at <= now()
         ORDER BY hold_expires_at ASC
         LIMIT 100
         FOR UPDATE SKIP LOCKED`,
        [patientUserId],
      );

      for (const booking of expiredHolds) {
        const expired = await this.transition(
          manager,
          booking,
          'EXPIRED',
          'system',
          'booking.expired',
          patientUserId,
          'system',
          'HOLD_TTL_ELAPSED',
        );
        await this.releaseSlotCapacity(manager, expired);
      }

      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT *
         FROM booking.bookings
         WHERE patient_user_id = $1
            OR created_by_user_id = $1
            OR payer_user_id = $1
         ORDER BY created_at DESC
         LIMIT 100`,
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

  private toView(row: Record<string, unknown>): BookingView {
    const toIso = (v: unknown): string | null => {
      if (!v) return null;
      if (v instanceof Date) return v.toISOString();
      return String(v);
    };

    let snapshot = row.pricing_snapshot as
      | Record<string, unknown>
      | string
      | null;
    if (typeof snapshot === 'string') {
      try {
        snapshot = JSON.parse(snapshot);
      } catch {
        snapshot = null;
      }
    }

    return {
      booking_id: row.booking_id as string,
      booking_number: (row.booking_number as string) || (row.booking_id as string).slice(0, 8),
      patient_user_id: row.patient_user_id as string,
      provider_user_id: row.provider_user_id as string,
      service_type_key: (row.service_type_key as string) || 'in_person_visit',
      slot_id: (row.slot_id as string | null) ?? null,
      care_request_id: (row.care_request_id as string | null) ?? null,
      care_assignment_id: (row.care_assignment_id as string | null) ?? null,
      service_case_id: (row.service_case_id as string | null) ?? null,
      status: row.status as string,
      pricing_snapshot: snapshot as Record<string, unknown> | null,
      hold_expires_at:
        row.status === 'HELD' || row.status === 'PENDING_PAYMENT'
          ? toIso(row.hold_expires_at)
          : null,
      confirmed_at: toIso(row.confirmed_at),
      created_at: toIso(row.created_at) ?? new Date().toISOString(),
      version: Number(row.version),
      created_by_user_id: (row.created_by_user_id as string | null) ?? null,
      payer_user_id: (row.payer_user_id as string | null) ?? null,
      subject_mode: (row.subject_mode as string) ?? 'self',
      care_circle_connection_id:
        (row.care_circle_connection_id as string | null) ?? null,
      new_patient_details:
        (row.new_patient_details as Record<string, unknown> | null) ?? null,
      subject_display_name:
        (row.subject_display_name as string | null) ?? 'خودم',
    };
  }
}