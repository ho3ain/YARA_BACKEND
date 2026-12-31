import { randomUUID } from 'crypto';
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
  activePaymentIntentSql,
  isBookingParticipant,
  slotOccupancySql,
  successfulPaymentExistsSql,
  type BookingActorKind,
} from './booking.constants';
import type { BookingHook } from './booking.hook';
import { PricingService } from './pricing.service';
import { SchedulingService } from './scheduling.service';
import { RlsContextService } from '../security/services/rls-context.service';
import { generateNumericBookingNumber } from './booking-numeric-identifiers';

/**
 * Booking reads include the current slot and professional/profile display
 * fields. Keep these in the DTO rather than writing presentation data into the
 * pricing snapshot: a reschedule must not leave stale receipt metadata behind.
 * A location is exposed only when the slot explicitly identifies an active
 * provider-owned location, or when exactly one active provider location can
 * safely be inferred for a slot with no location or a booking without a slot.
 * A missing linked slot row never guesses a clinic.
 */
const BOOKING_VIEW_SELECT = `
  SELECT b.*,
    s.starts_at AS starts_at,
    s.ends_at AS ends_at,
    s.starts_at AS slot_starts_at,
    s.ends_at AS slot_ends_at,
    s.modality AS slot_modality,
    s.service_type_key AS slot_service_type_key,
    s.location_id AS slot_location_id,
    s.slot_id AS resolved_slot_id,
    op.timezone AS provider_timezone,
    COALESCE(
      NULLIF(BTRIM(COALESCE(d.first_name, '') || ' ' || COALESCE(d.last_name, '')), ''),
      NULLIF(BTRIM(COALESCE(ph.first_name, '') || ' ' || COALESCE(ph.last_name, '')), '')
    ) AS doctor_name,
    COALESCE(d.profile_picture_url, ph.profile_picture_url) AS doctor_avatar_url,
    COALESCE(
      st.name_fa,
      (SELECT st_fallback.name_fa
       FROM service_case.service_types st_fallback
       WHERE st_fallback.key = b.service_type_key
         AND st_fallback.active = true
         AND st_fallback.approval_status = 'product_approved'
         AND (st_fallback.effective_from IS NULL OR st_fallback.effective_from <= now())
       ORDER BY st_fallback.version DESC LIMIT 1)
    ) AS service_title,
    COALESCE(
      NULLIF(BTRIM(COALESCE(patient.first_name, '') || ' ' || COALESCE(patient.last_name, '')), ''),
      NULLIF(b.new_patient_details->>'full_name', ''),
      b.subject_display_name
    ) AS patient_name,
    COALESCE(
      (SELECT loc.location_id FROM booking.provider_locations loc
       WHERE loc.location_id = s.location_id
         AND loc.provider_user_id = b.provider_user_id AND loc.active = true),
      CASE WHEN (b.slot_id IS NULL OR (s.slot_id IS NOT NULL AND s.location_id IS NULL)) AND (
        SELECT count(*) FROM booking.provider_locations loc_count
        WHERE loc_count.provider_user_id = b.provider_user_id AND loc_count.active = true
      ) = 1 THEN (
        SELECT loc.location_id FROM booking.provider_locations loc
        WHERE loc.provider_user_id = b.provider_user_id AND loc.active = true
        ORDER BY loc.created_at ASC LIMIT 1
      ) END
    ) AS location_id,
    COALESCE(
      (SELECT loc.title FROM booking.provider_locations loc
       WHERE loc.location_id = s.location_id
         AND loc.provider_user_id = b.provider_user_id AND loc.active = true),
      CASE WHEN (b.slot_id IS NULL OR (s.slot_id IS NOT NULL AND s.location_id IS NULL)) AND (
        SELECT count(*) FROM booking.provider_locations loc_count
        WHERE loc_count.provider_user_id = b.provider_user_id AND loc_count.active = true
      ) = 1 THEN (
        SELECT loc.title FROM booking.provider_locations loc
        WHERE loc.provider_user_id = b.provider_user_id AND loc.active = true
        ORDER BY loc.created_at ASC LIMIT 1
      ) END
    ) AS clinic_name,
    COALESCE(
      (SELECT loc.address FROM booking.provider_locations loc
       WHERE loc.location_id = s.location_id
         AND loc.provider_user_id = b.provider_user_id AND loc.active = true),
      CASE WHEN (b.slot_id IS NULL OR (s.slot_id IS NOT NULL AND s.location_id IS NULL)) AND (
        SELECT count(*) FROM booking.provider_locations loc_count
        WHERE loc_count.provider_user_id = b.provider_user_id AND loc_count.active = true
      ) = 1 THEN (
        SELECT loc.address FROM booking.provider_locations loc
        WHERE loc.provider_user_id = b.provider_user_id AND loc.active = true
        ORDER BY loc.created_at ASC LIMIT 1
      ) END
    ) AS location_address,
    CASE WHEN s.starts_at IS NOT NULL AND s.ends_at IS NOT NULL THEN
      GREATEST(0, EXTRACT(EPOCH FROM (s.ends_at - s.starts_at)) / 60)::int
    END AS duration_minutes
  FROM booking.bookings b
  LEFT JOIN care_matching.provider_availability_slots s ON s.slot_id = b.slot_id
  LEFT JOIN care_matching.provider_operational_profiles op ON op.user_id = b.provider_user_id
  LEFT JOIN user_profiles.doctors d ON d.user_id = b.provider_user_id
  LEFT JOIN user_profiles.pharmacists ph ON ph.user_id = b.provider_user_id
  LEFT JOIN user_profiles.patients patient ON patient.user_id = b.patient_user_id
  LEFT JOIN service_case.service_types st ON st.service_type_id = b.service_type_id
`;

/**
 * Read the explicit appointment-booking grant from every wire form used by
 * the connection API. New grants use `book_appointments`; the other names are
 * accepted only for legacy rows, never as a substitute for a general manage
 * permission. In particular, an array of view/edit permissions is not a grant.
 */
export function hasBookingAppointmentGrant(raw: unknown): boolean {
  let values: unknown[] = [];
  if (Array.isArray(raw)) {
    values = raw;
  } else if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return false;
    try {
      const parsed = JSON.parse(text) as unknown;
      if (parsed !== raw) return hasBookingAppointmentGrant(parsed);
    } catch {
      // simple-array / comma-separated legacy representation
    }
    values = text.split(',');
  } else if (raw && typeof raw === 'object') {
    const record = raw as Record<string, unknown>;
    if (
      ['book_appointments', 'book_appointment', 'can_book_appointments', 'appointment_booking']
        .some((key) => record[key] === false)
    ) {
      return false;
    }
    if ('permissions' in record) {
      return (
        hasBookingAppointmentGrant(record.permissions) ||
        hasBookingAppointmentGrant(
          Object.entries(record)
            .filter(([, enabled]) => enabled === true)
            .map(([permission]) => permission),
        )
      );
    }
    values = Object.entries(record)
      .filter(([, enabled]) => enabled === true)
      .map(([permission]) => permission);
  }

  const legacyNames = new Set([
    'book_appointments',
    'book_appointment',
    'can_book_appointments',
    'appointment_booking',
  ]);
  return values.some((value) =>
    legacyNames.has(String(value).trim().toLowerCase()),
  );
}

export interface BookingView {
  booking_id: string;
  booking_number: string;
  patient_user_id: string;
  provider_user_id: string;
  service_type_key: string | null;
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
  /** Current slot and server-owned display metadata for appointment screens. */
  starts_at?: string | null;
  ends_at?: string | null;
  slot_starts_at?: string | null;
  slot_ends_at?: string | null;
  slot_modality?: string | null;
  slot_service_type_key?: string | null;
  slot_location_id?: string | null;
  provider_timezone?: string | null;
  duration_minutes?: number | null;
  doctor_name?: string | null;
  doctor_avatar_url?: string | null;
  service_title?: string | null;
  patient_name?: string | null;
  clinic_name?: string | null;
  location_id?: string | null;
  location_address?: string | null;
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

  /**
   * Resolve the exact service authorization in the provider trust context.
   * The modality is needed later to validate the selected slot; it is not a
   * client-supplied value and is never inferred from the service key.
   */
  private async authorizeProviderService(
    providerUserId: string,
    serviceTypeKey: string,
    notAuthorizedCode = 'PROVIDER_SERVICE_NOT_AUTHORIZED',
  ): Promise<string | null> {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      providerUserId,
    );
    if (!isUuid) return null;

    const [row] = await this.rls
      .withService('consultation-lifecycle-ops', (svc) =>
        svc.query<Array<Record<string, unknown>>>(
          `SELECT st.service_type_id,
                  req.consultation_mode AS modality,
                  COALESCE(
                    user_profiles.provider_is_eligible($1::uuid, st.service_type_id),
                    false
                  ) AS allowed
           FROM service_case.service_types st
           JOIN user_profiles.provider_service_requirements req
             ON req.service_type_id = st.service_type_id
            AND req.status = 'active'
           JOIN user_profiles.provider_service_authorizations sa
             ON sa.service_type_id = st.service_type_id
            AND sa.requirement_version = req.version
            AND sa.user_id = $1
            AND sa.status = 'authorized'
            AND sa.expires_at > now()
           JOIN user_profiles.provider_applications a
             ON a.application_id = sa.application_id
            AND a.user_id = sa.user_id
            AND a.eligibility_status = 'active'
           WHERE st.key = $2
             AND st.active = true
             AND st.approval_status = 'product_approved'
             AND req.provider_type = a.provider_type
           ORDER BY req.version DESC
           LIMIT 1`,
          [providerUserId, serviceTypeKey],
        ),
      )
      .catch(() => [] as Array<Record<string, unknown>>);

    if (!row || row.allowed !== true) {
      throw new ConflictException(notAuthorizedCode);
    }
    const modality = typeof row.modality === 'string'
      ? row.modality.trim().toLowerCase()
      : '';
    if (!modality) {
      throw new ConflictException('SERVICE_MODALITY_NOT_CONFIGURED');
    }
    return modality;
  }

  /**
   * A slot is not bookable merely because its modality matches. New booking
   * slots carry their exact service key; explicit locations must belong to the
   * same provider and still be active. The location check is deliberately
   * skipped only for old row shapes without a location column, which are
   * handled by the migration rather than by inventing a clinic at runtime.
   */
  private async assertSlotServiceAndLocation(
    manager: EntityManager,
    slot: Record<string, unknown>,
    serviceTypeKey: string,
    serviceModality: string | null,
  ): Promise<void> {
    const slotServiceKey = String(slot.service_type_key ?? '').trim();
    if (!slotServiceKey || slotServiceKey !== serviceTypeKey) {
      throw new ConflictException('SLOT_SERVICE_TYPE_MISMATCH');
    }
    if (!('location_id' in slot)) return;

    const slotModality = String(slot.modality ?? '').trim().toLowerCase();
    const requiresLocation =
      serviceModality === 'in_person' || slotModality === 'in_person';
    const locationId =
      typeof slot.location_id === 'string' && slot.location_id.trim()
        ? slot.location_id.trim()
        : null;
    if (locationId) {
      const locations = await manager.query<Record<string, unknown>[]>(
        `SELECT location_id FROM booking.provider_locations
         WHERE location_id = $1::uuid
           AND provider_user_id = $2::uuid
           AND active = true`,
        [locationId, String(slot.provider_user_id)],
      );
      if (locations.length === 0) {
        throw new ConflictException('SLOT_LOCATION_NOT_ACTIVE');
      }
      return;
    }
    if (requiresLocation) {
      const [locationCount] = await manager.query<Array<{ count: number }>>(
        `SELECT count(*)::int AS count FROM booking.provider_locations
         WHERE provider_user_id = $1::uuid AND active = true`,
        [String(slot.provider_user_id)],
      );
      if (Number(locationCount?.count || 0) > 1) {
        throw new ConflictException('PROVIDER_LOCATION_REQUIRED');
      }
    }
  }

  /** Resolve the approved service policy used by both new and moved holds. */
  private async resolveHoldTtlMinutes(
    manager: EntityManager,
    serviceTypeKey: string,
  ): Promise<number> {
    // The canonical slot table has no hold_ttl_minutes column; reading a
    // client/fixture-only slot column would silently discard that policy.
    const ttlRows = await manager.query<Record<string, unknown>[]>(
      `SELECT sp.hold_ttl_minutes
       FROM booking.service_scheduling_policies sp
       JOIN service_case.service_types st
         ON st.service_type_id = sp.service_type_id
       WHERE st.key = $1
         AND st.active = true
         AND st.approval_status = 'product_approved'
         AND sp.active = true
         AND sp.validation_status = 'validated'
         AND sp.approval_status IN ('product_approved', 'owner_frozen', 'reconfirmed')
         AND (sp.effective_from IS NULL OR sp.effective_from <= now())
       ORDER BY sp.version DESC
       LIMIT 1`,
      [serviceTypeKey],
    );
    const configuredTtl = Number(ttlRows[0]?.hold_ttl_minutes);
    return Number.isFinite(configuredTtl) && configuredTtl > 0
      ? Math.min(Math.max(Math.floor(configuredTtl), 1), 15)
      : DEFAULT_HOLD_TTL_MINUTES;
  }

  private async loadBookingView(
    manager: EntityManager,
    bookingId: string,
  ): Promise<Record<string, unknown>> {
    const rows = await manager.query<Record<string, unknown>[]>(
      `${BOOKING_VIEW_SELECT}
       WHERE b.booking_id = $1`,
      [bookingId],
    );
    if (rows.length === 0) {
      throw new NotFoundException('BOOKING_NOT_FOUND');
    }
    return rows[0];
  }

  private assertBookingActor(
    booking: Record<string, unknown>,
    actorUserId: string,
    actorRole: 'patient' | 'provider' | 'admin' | 'system',
  ): void {
    if (actorRole === 'system' || actorRole === 'admin') return;
    if (actorRole === 'provider') {
      if (booking.provider_user_id !== actorUserId) {
        throw new ForbiddenException('BOOKING_NOT_OWNED');
      }
      return;
    }
    if (!isBookingParticipant(booking, actorUserId)) {
      throw new ForbiddenException('BOOKING_NOT_OWNED');
    }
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
    payerUserId?: string | null,
  ): Promise<Record<string, unknown>> {
    const from = booking.status as string;
    assertBookingTransition(from as never, to as never, actor);
    const isPayerUuid =
      payerUserId &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        payerUserId,
      );
    const rows = await manager.query<Record<string, unknown>[]>(
      `UPDATE booking.bookings
       SET status = $2::varchar, version = version + 1, updated_at = now(),
           confirmed_at = CASE WHEN $2::varchar = 'CONFIRMED' THEN now() ELSE confirmed_at END,
           payer_user_id = CASE WHEN $3::uuid IS NOT NULL THEN COALESCE(payer_user_id, $3::uuid) ELSE payer_user_id END,
           started_at = CASE WHEN $2::varchar = 'IN_PROGRESS' THEN now() ELSE started_at END,
           completed_at = CASE WHEN $2::varchar = 'COMPLETED' THEN now() ELSE completed_at END,
           cancelled_at = CASE WHEN $2::varchar = 'CANCELLED' THEN now() ELSE cancelled_at END,
           hold_expires_at = CASE WHEN $2::varchar IN ('CONFIRMED', 'CANCELLED', 'COMPLETED', 'IN_PROGRESS', 'EXPIRED', 'REJECTED') THEN NULL ELSE hold_expires_at END
       WHERE booking_id = $1
       RETURNING *`,
      [booking.booking_id, to, isPayerUuid ? payerUserId : null],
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
         SET status = 'RELEASED', released_at = COALESCE(released_at, now())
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
           FROM booking.bookings b
           WHERE b.slot_id = $1::uuid
             AND b.booking_id != $2
             AND ${slotOccupancySql('b')}`,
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
      client_recipient_ref?: string;
    };
    /** Internal transaction boundary used by waitlist claiming. */
    manager?: EntityManager;
  }): Promise<BookingView> {
    if (!input.serviceTypeKey?.trim()) {
      throw new BadRequestException('SERVICE_TYPE_REQUIRED');
    }
    const serviceModality = await this.authorizeProviderService(
      input.providerUserId,
      input.serviceTypeKey.trim(),
      'PROVIDER_NOT_ELIGIBLE',
    );
    input = { ...input, serviceTypeKey: input.serviceTypeKey.trim() };
    const isUuid =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        input.providerUserId,
      );

    const execute = async (manager: EntityManager) => {
      const actorUserId = input.actorUserId ?? input.patientUserId;

      if (!input.idempotencyKey || input.idempotencyKey.trim().length < 8) {
        throw new BadRequestException('INVALID_IDEMPOTENCY_KEY');
      }
      if (
        !input.slotId ||
        typeof input.slotId !== 'string' ||
        input.slotId.trim().length === 0
      ) {
        throw new BadRequestException('INVALID_SLOT_ID');
      }

      let circleSubjectDisplayName: string | null = null;
      if (input.subjectMode === 'circle') {
        if (!input.careCircleConnectionId) {
          throw new BadRequestException('CARE_CIRCLE_CONNECTION_REQUIRED');
        }
        // The wire patient_user_id is auth.users.user_id. Resolve the subject
        // through the exact canonical connection instead of trusting either
        // patients.patient_id or a client-supplied payer/booker identity.
        const connectionRows = await manager.query<Record<string, unknown>[]>(
          `SELECT c.id AS connection_id, c.permissions,
                  p.user_id AS patient_user_id,
                  p.first_name AS patient_first_name,
                  p.last_name AS patient_last_name
           FROM public.connections c
           JOIN user_profiles.patients p
             ON p.patient_id = c.target_person_id
           LEFT JOIN user_profiles.patients actor_p
             ON actor_p.user_id = $1
           WHERE c.id = $3::uuid
             AND p.user_id = $2
             AND (
               c.acceptor_account_id = $1
               OR actor_p.patient_id = c.target_person_id
             )
             AND c.status IN ('ACTIVE', 'active')
             AND c.revoked_at IS NULL
             AND (c.expires_at IS NULL OR c.expires_at > now())
           LIMIT 1`,
          [actorUserId, input.patientUserId, input.careCircleConnectionId],
        );
        const connection = connectionRows[0];
        if (
          !connection ||
          !hasBookingAppointmentGrant(connection.permissions)
        ) {
          throw new ForbiddenException(
            'CARE_CIRCLE_BOOKING_PERMISSION_REQUIRED: برای رزرو نوبت به نمایندگی از این فرد، مجوز صریح رزرو نوبت لازم است.',
          );
        }
        const firstName = String(connection.patient_first_name ?? '').trim();
        const lastName = String(connection.patient_last_name ?? '').trim();
        circleSubjectDisplayName =
          `${firstName} ${lastName}`.trim() || 'همراه شبکه مراقبت';
        input = {
          ...input,
          patientUserId: String(connection.patient_user_id),
        };
      }

      const isBookingForOther = actorUserId !== input.patientUserId;
      if (isBookingForOther && input.subjectMode !== 'circle') {
        throw new ForbiddenException('BOOKING_SUBJECT_NOT_AUTHORIZED');
      }

      if (input.subjectMode === 'new') {
        if (!input.newPatientDetails?.legal_representation_acknowledged) {
          throw new BadRequestException(
            'LEGAL_REPRESENTATION_AFFIRMATION_REQUIRED: تأییدیه نمایندگی قانونی / ولایت قهری برای ثبت بیمار فاقد حساب الزامی است.',
          );
        }
        if (
          !input.newPatientDetails.full_name?.trim() ||
          !input.newPatientDetails.guardian_relationship?.trim()
        ) {
          throw new BadRequestException(
            'NEW_PATIENT_DETAILS_REQUIRED: نام بیمار و نسبت قانونی سرپرست الزامی است.',
          );
        }
        input = {
          ...input,
          newPatientDetails: {
            ...input.newPatientDetails,
            full_name: input.newPatientDetails.full_name!.trim(),
            national_id: input.newPatientDetails.national_id?.trim() || undefined,
            guardian_relationship:
              input.newPatientDetails.guardian_relationship!.trim(),
            client_recipient_ref:
              input.newPatientDetails.client_recipient_ref?.trim() || undefined,
          },
        };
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
          `SELECT b.*
           FROM booking.bookings b
           WHERE b.slot_id = $1::uuid
             AND b.status = 'HELD'
             AND b.hold_expires_at IS NOT NULL
             AND b.hold_expires_at <= now()
             AND NOT ${successfulPaymentExistsSql('b')}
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
      } else {
        slotRows = await manager.query<Record<string, unknown>[]>(
          `SELECT * FROM care_matching.provider_availability_slots
           WHERE slot_id::text = $1::text FOR UPDATE`,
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
      await this.assertSlotServiceAndLocation(
        manager,
        slot,
        input.serviceTypeKey,
        serviceModality,
      );
      const slotModality = String(slot.modality ?? '').trim().toLowerCase();
      if (
        serviceModality &&
        slotModality &&
        slotModality !== 'any' &&
        slotModality !== serviceModality
      ) {
        throw new ConflictException('SLOT_SERVICE_MODALITY_MISMATCH');
      }

      const existingActiveUserHold = await manager.query<Record<string, unknown>[]>(
        `SELECT b.* FROM booking.bookings b
         WHERE ${isSlotUuid ? 'b.slot_id = $1::uuid' : 'b.slot_id::text = $1::text'}
           AND b.patient_user_id = $2
           AND ${slotOccupancySql('b')}
         ORDER BY b.created_at DESC
         LIMIT 1`,
        [input.slotId, input.patientUserId],
      );
      if (existingActiveUserHold.length > 0) {
        return this.toView(existingActiveUserHold[0]);
      }

      const [activeHoldRows] = await manager.query<Array<{ active_count: number }>>(
        `SELECT count(*)::int AS active_count
         FROM booking.bookings b
         WHERE ${isSlotUuid ? 'b.slot_id = $1::uuid' : 'b.slot_id::text = $1::text'}
           AND ${slotOccupancySql('b')}`,
        [input.slotId],
      );
      const activeCount = Number(activeHoldRows?.active_count || 0);

      await manager.query<Record<string, unknown>[]>(
        `UPDATE care_matching.provider_availability_slots
         SET capacity_reserved = $2,
             status = CASE WHEN $2 >= capacity_total THEN 'HELD' ELSE 'AVAILABLE' END,
             updated_at = now()
         WHERE ${isSlotUuid ? 'slot_id = $1::uuid' : 'slot_id::text = $1::text'}`,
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
           AND ${isSlotUuid ? 'b.slot_id != $4::uuid' : 'b.slot_id::text != $4::text'}
           AND ${slotOccupancySql('b')}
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

      // Hold TTL belongs to the approved service scheduling policy (never the
      // client). The canonical slot table has no hold_ttl_minutes column.
      const ttlMinutes = await this.resolveHoldTtlMinutes(manager, input.serviceTypeKey);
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
        subjectDisplayName =
          circleSubjectDisplayName ?? 'همراه شبکه مراقبت';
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
           WHERE key = $4::varchar AND active = true
             AND approval_status = 'product_approved'
           ORDER BY version DESC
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

      const isPatientUuid =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          input.patientUserId,
        );
      const resRows = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO care_matching.slot_reservations
           (slot_id, reserved_for_user_id, status, expires_at)
         VALUES (${isSlotUuid ? '$1::uuid' : '$1'}, ${isPatientUuid ? '$2::uuid' : '$2'}, 'HELD', $3)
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
         WHERE ${isSlotUuid ? 'slot_id = $1::uuid' : 'slot_id::text = $1::text'}`,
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
    };

    return input.manager
      ? execute(input.manager)
      : this.withBookingOps(execute);
  }

  // ── Confirm (patient / provider / admin) ──────────────────────────────
  async confirm(input: {
    bookingId: string;
    actorUserId: string;
    actorRole: 'patient' | 'provider' | 'admin' | 'system';
  }): Promise<BookingView> {
    return this.withBookingOps(async (manager) => {
      const booking = await this.loadBooking(manager, input.bookingId, true);
      this.assertBookingActor(booking, input.actorUserId, input.actorRole);
      if (booking.status === 'CONFIRMED') return this.toView(booking);
      if (
        booking.status !== 'HELD' &&
        booking.status !== 'PENDING_CONFIRMATION' &&
        booking.status !== 'RESCHEDULED'
      ) {
        throw new ConflictException(
          `BOOKING_NOT_CONFIRMABLE: current status is ${booking.status as string}`,
        );
      }
      const updated = await this.transition(
        manager,
        booking,
        'CONFIRMED',
        input.actorRole,
        'booking.confirmed',
        input.actorUserId,
        input.actorRole,
      );
      return this.toView(updated);
    });
  }

  // ── Reject pending booking (provider / admin) ──────────────────────────
  async reject(input: {
    bookingId: string;
    actorUserId: string;
    actorRole: 'provider' | 'admin';
    reason?: string;
  }): Promise<BookingView> {
    return this.withBookingOps(async (manager) => {
      const booking = await this.loadBooking(manager, input.bookingId, true);
      this.assertBookingActor(booking, input.actorUserId, input.actorRole);
      if (booking.status !== 'PENDING_CONFIRMATION') {
        throw new ConflictException(
          `BOOKING_NOT_REJECTABLE: status must be PENDING_CONFIRMATION, got ${booking.status}`,
        );
      }
      const updated = await this.transition(
        manager,
        booking,
        'REJECTED',
        input.actorRole,
        'booking.rejected',
        input.actorUserId,
        input.actorRole,
        input.reason ?? null,
      );
      await this.releaseSlotCapacity(manager, booking);
      return this.toView(updated);
    });
  }

  // ── Direct booking & Overbooking (secretary / provider / admin) ────────
  async createDirectBooking(input: {
    patientUserId: string;
    providerUserId: string;
    slotId?: string;
    serviceTypeKey?: string;
    overbooking?: boolean;
    overbookingReason?: string;
    idempotencyKey?: string;
    actorUserId: string;
    actorRole: 'provider' | 'admin';
  }): Promise<BookingView> {
    const serviceTypeKey = input.serviceTypeKey?.trim();
    if (!serviceTypeKey) {
      throw new BadRequestException('SERVICE_TYPE_REQUIRED');
    }

    // The Panel catalog is only a UI projection; the mutation must enforce the
    // same exact-service authorization boundary for direct API callers.
    const serviceModality = await this.authorizeProviderService(
      input.providerUserId,
      serviceTypeKey,
    );

    return this.withBookingOps(async (manager) => {
      if (input.actorRole !== 'admin' && input.actorUserId !== input.providerUserId) {
        const requiredPermission = input.overbooking
          ? 'overbooking'
          : 'manage_appointments';
        const delegationRows = await manager.query<Record<string, unknown>[]>(
          `SELECT delegation_id
           FROM booking.staff_delegations
           WHERE provider_user_id = $1
             AND staff_user_id = $2
             AND active = true
             AND $3 = ANY(permissions)
           LIMIT 1`,
          [input.providerUserId, input.actorUserId, requiredPermission],
        );
        if (delegationRows.length === 0) {
          throw new ForbiddenException('DIRECT_BOOKING_PERMISSION_REQUIRED');
        }
      }

      const idemKey = input.idempotencyKey ?? `direct:${randomUUID()}`;
      const existing = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.bookings
         WHERE patient_user_id = $1 AND idempotency_key = $2
         LIMIT 1`,
        [input.patientUserId, idemKey],
      );
      if (existing.length > 0) {
        return this.toView(existing[0]);
      }

      // A manual direct booking has no slot location to resolve. It is safe
      // only when the provider has at most one active clinic; with several
      // active clinics, require a slot that explicitly identifies the location.
      if (!input.slotId && serviceModality === 'in_person') {
        const [locationCount] = await manager.query<Array<{ count: number }>>(
          `SELECT count(*)::int AS count FROM booking.provider_locations
           WHERE provider_user_id = $1::uuid AND active = true`,
          [input.providerUserId],
        );
        if (Number(locationCount?.count || 0) > 1) {
          throw new ConflictException('PROVIDER_LOCATION_REQUIRED');
        }
      }

      const pricing = await this.pricing.buildSnapshot({
        patientUserId: input.patientUserId,
        providerUserId: input.providerUserId,
        serviceTypeKey,
        slotId: input.slotId ?? null,
      });

      let slotId = input.slotId ?? null;
      if (slotId) {
        await manager.query<Record<string, unknown>[]>(
          `SELECT pg_advisory_xact_lock(hashtext('care_slot:' || $1::text)::bigint)`,
          [slotId],
        );
        const slotRows = await manager.query<Record<string, unknown>[]>(
          `SELECT * FROM care_matching.provider_availability_slots
           WHERE slot_id = $1 FOR UPDATE`,
          [slotId],
        );
        if (slotRows.length === 0) {
          throw new NotFoundException('SLOT_NOT_FOUND');
        }
        if (slotRows.length > 0) {
          const slot = slotRows[0];
          if (
            ['BLOCKED', 'CLOSED', 'DISABLED', 'UNAVAILABLE', 'CANCELLED', 'MAINTENANCE', 'EXPIRED'].includes(
              String(slot.status ?? '').toUpperCase(),
            )
          ) {
            throw new ConflictException('SLOT_UNAVAILABLE');
          }
          if (slot.provider_user_id !== input.providerUserId) {
            throw new ConflictException('SLOT_PROVIDER_MISMATCH');
          }
          await this.assertSlotServiceAndLocation(
            manager,
            slot,
            serviceTypeKey,
            serviceModality,
          );
          const slotModality = String(slot.modality ?? '').trim().toLowerCase();
          if (
            serviceModality &&
            slotModality &&
            slotModality !== 'any' &&
            slotModality !== serviceModality
          ) {
            throw new ConflictException('SLOT_SERVICE_MODALITY_MISMATCH');
          }
          if (new Date(slot.starts_at as string).getTime() <= Date.now()) {
            throw new ConflictException('SLOT_IN_PAST');
          }
          if (!input.overbooking) {
            const conflictRows = await manager.query<Record<string, unknown>[]>(
              `SELECT b.booking_id, b.booking_number
               FROM booking.bookings b
               JOIN care_matching.provider_availability_slots s ON s.slot_id = b.slot_id
               WHERE b.patient_user_id = $1
                 AND ${slotOccupancySql('b')}
                 AND s.starts_at < $3
                 AND s.ends_at > $2
               LIMIT 1`,
              [input.patientUserId, slot.starts_at, slot.ends_at],
            );
            if (conflictRows.length > 0) {
              throw new ConflictException({
                error_code: 'PATIENT_SCHEDULE_CONFLICT',
                message: 'بیمار انتخابی در این بازه زمانی دارای یک نوبت فعال دیگر است.',
              });
            }
            const [activeRows] = await manager.query<Array<{ active_count: number }>>(
              `SELECT count(*)::int AS active_count
               FROM booking.bookings b
               WHERE b.slot_id = $1
                 AND ${slotOccupancySql('b')}`,
              [slotId],
            );
            const activeCount = Number(activeRows?.active_count ?? 0);
            if (activeCount >= Number(slot.capacity_total)) {
              throw new ConflictException('SLOT_NOT_AVAILABLE');
            }
            await manager.query<Record<string, unknown>[]>(
              `UPDATE care_matching.provider_availability_slots
               SET capacity_reserved = $2, updated_at = now()
               WHERE slot_id = $1`,
              [slotId, activeCount + 1],
            );
          }
        }
      }

      const bookingNumber = generateNumericBookingNumber();
      const bookingRows = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO booking.bookings
           (booking_number, patient_user_id, provider_user_id, service_type_id,
            service_type_key, slot_id, status, idempotency_key, pricing_snapshot,
            confirmed_at, created_by_user_id, subject_mode)
         SELECT $1, $2, $3, st.service_type_id, $4, $5, 'CONFIRMED', $6, $7,
                now(), $8, 'self'
         FROM (
           SELECT service_type_id FROM service_case.service_types
           WHERE key = $4 AND active = true
             AND approval_status = 'product_approved'
           ORDER BY version DESC LIMIT 1
         ) st
         RETURNING *`,
        [
          bookingNumber,
          input.patientUserId,
          input.providerUserId,
          serviceTypeKey,
          slotId,
          idemKey,
          JSON.stringify({
            ...pricing.snapshot,
            overbooking: Boolean(input.overbooking),
            overbooking_reason: input.overbookingReason ?? null,
            booked_by_staff: input.actorUserId,
          }),
          input.actorUserId,
        ],
      );
      if (!bookingRows.length) {
        throw new NotFoundException('BOOKING_SERVICE_TYPE_NOT_FOUND');
      }
      const booking = bookingRows[0];

      await this.recordEvent(manager, {
        bookingId: booking.booking_id as string,
        eventType: 'booking.created',
        fromStatus: null,
        toStatus: 'CONFIRMED',
        actorUserId: input.actorUserId,
        actorRole: input.actorRole,
        metadata: {
          direct_booking: true,
          overbooking: Boolean(input.overbooking),
          overbooking_reason: input.overbookingReason ?? null,
        },
      });

      return this.toView(booking);
    });
  }

  // ── Waitlist Subsystem ────────────────────────────────────────────────
  async joinWaitlist(input: {
    patientUserId: string;
    providerUserId: string;
    serviceTypeKey?: string;
    locationId?: string;
    preferredDateFrom: string;
    preferredDateTo: string;
    preferredTimeOfDay?: 'morning' | 'afternoon' | 'evening' | 'any';
    notes?: string;
  }): Promise<{ waitlist_id: string; status: string }> {
    return this.withBookingOps(async (manager) => {
      try {
        await manager.query<Record<string, unknown>[]>(
          `CREATE TABLE IF NOT EXISTS booking.waitlist_entries (
             waitlist_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
             patient_user_id uuid NOT NULL,
             provider_user_id uuid NOT NULL,
             service_type_key varchar(80) NOT NULL DEFAULT 'text_consultation',
             location_id uuid,
             preferred_date_from date NOT NULL,
             preferred_date_to date NOT NULL,
             preferred_time_of_day varchar(24) NOT NULL DEFAULT 'any',
             status varchar(24) NOT NULL DEFAULT 'ACTIVE',
             offered_slot_id uuid,
             offer_expires_at timestamptz,
             notes text,
             created_at timestamptz NOT NULL DEFAULT now(),
             updated_at timestamptz NOT NULL DEFAULT now()
           )`,
        );
      } catch {
        // created
      }

      const rows = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO booking.waitlist_entries
           (patient_user_id, provider_user_id, service_type_key, location_id,
            preferred_date_from, preferred_date_to, preferred_time_of_day, status, notes)
         VALUES ($1, $2, $3, $4, $5::date, $6::date, $7, 'ACTIVE', $8)
         RETURNING waitlist_id, status`,
        [
          input.patientUserId,
          input.providerUserId,
          input.serviceTypeKey ?? 'text_consultation',
          input.locationId ?? null,
          input.preferredDateFrom,
          input.preferredDateTo,
          input.preferredTimeOfDay ?? 'any',
          input.notes ?? null,
        ],
      );

      return {
        waitlist_id: rows[0].waitlist_id as string,
        status: rows[0].status as string,
      };
    });
  }

  async leaveWaitlist(waitlistId: string, patientUserId: string): Promise<{ status: string }> {
    return this.withBookingOps(async (manager) => {
      await manager.query<Record<string, unknown>[]>(
        `UPDATE booking.waitlist_entries
         SET status = 'CANCELLED', updated_at = now()
         WHERE waitlist_id = $1 AND patient_user_id = $2`,
        [waitlistId, patientUserId],
      );
      return { status: 'CANCELLED' };
    });
  }

  /**
   * Claim a slot for the authenticated patient's own waitlist entry.
   *
   * The waitlist row is locked in the same transaction as the hold. Provider
   * and service identity always come from that row; the client only supplies
   * the slot id. A deterministic key keeps retries idempotent when the App
   * does not provide its own idempotency key.
   */
  async claimWaitlistSlot(input: {
    waitlistId: string;
    patientUserId: string;
    slotId: string;
    idempotencyKey?: string;
  }): Promise<BookingView> {
    const idempotencyKey =
      input.idempotencyKey?.trim() ||
      `waitlist-claim:${input.waitlistId}:${input.slotId}`;

    return this.withBookingOps(async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM booking.waitlist_entries
         WHERE waitlist_id = $1::uuid
         FOR UPDATE`,
        [input.waitlistId],
      );
      if (rows.length === 0) {
        throw new NotFoundException('WAITLIST_ENTRY_NOT_FOUND');
      }

      const entry = rows[0];
      if (entry.patient_user_id !== input.patientUserId) {
        throw new ForbiddenException('WAITLIST_NOT_OWNED');
      }

      const status = String(entry.status ?? '').toUpperCase();
      if (status === 'CLAIMED') {
        const existing = await manager.query<Record<string, unknown>[]>(
          `SELECT * FROM booking.bookings
           WHERE patient_user_id = $1 AND idempotency_key = $2
           LIMIT 1`,
          [input.patientUserId, idempotencyKey],
        );
        if (existing.length > 0) {
          return this.toView(existing[0]);
        }
        throw new ConflictException('WAITLIST_ALREADY_CLAIMED');
      }
      if (status !== 'ACTIVE' && status !== 'OFFERED') {
        throw new ConflictException('WAITLIST_ENTRY_NOT_CLAIMABLE');
      }

      if (status === 'OFFERED') {
        if (String(entry.offered_slot_id ?? '') !== input.slotId) {
          throw new ConflictException('WAITLIST_SLOT_MISMATCH');
        }
        const offerExpiresAt = entry.offer_expires_at
          ? new Date(entry.offer_expires_at as string).getTime()
          : null;
        if (
          offerExpiresAt !== null &&
          (!Number.isFinite(offerExpiresAt) || offerExpiresAt <= Date.now())
        ) {
          throw new ConflictException('WAITLIST_OFFER_EXPIRED');
        }
      }

      const booking = await this.createHold({
        actorUserId: input.patientUserId,
        patientUserId: input.patientUserId,
        providerUserId: String(entry.provider_user_id),
        slotId: input.slotId,
        serviceTypeKey: String(entry.service_type_key ?? 'text_consultation'),
        idempotencyKey,
        subjectMode: 'self',
        manager,
      });

      await manager.query<Record<string, unknown>[]>(
        `UPDATE booking.waitlist_entries
         SET status = 'CLAIMED', offered_slot_id = $2,
             offer_expires_at = NULL, updated_at = now()
         WHERE waitlist_id = $1 AND patient_user_id = $3`,
        [input.waitlistId, input.slotId, input.patientUserId],
      );
      return booking;
    });
  }

  async listWaitlistForPatient(patientUserId: string): Promise<Record<string, unknown>[]> {
    return this.withBookingOps(async (manager) => {
      try {
        const rows = await manager.query<Record<string, unknown>[]>(
          `SELECT * FROM booking.waitlist_entries
           WHERE patient_user_id = $1 AND status IN ('ACTIVE', 'OFFERED')
           ORDER BY created_at DESC LIMIT 50`,
          [patientUserId],
        );
        return rows;
      } catch {
        return [];
      }
    });
  }

  async listWaitlistForProvider(providerUserId: string): Promise<Record<string, unknown>[]> {
    return this.withBookingOps(async (manager) => {
      try {
        const rows = await manager.query<Record<string, unknown>[]>(
          `SELECT * FROM booking.waitlist_entries
           WHERE provider_user_id = $1 AND status IN ('ACTIVE', 'OFFERED')
           ORDER BY created_at ASC LIMIT 100`,
          [providerUserId],
        );
        return rows;
      } catch {
        return [];
      }
    });
  }

  async processWaitlistRelease(providerUserId: string, slotId: string): Promise<{ matched: boolean; offered_waitlist_id?: string }> {
    return this.withBookingOps(async (manager) => {
      try {
        const slotRows = await manager.query<Record<string, unknown>[]>(
          `SELECT starts_at FROM care_matching.provider_availability_slots WHERE slot_id = $1`,
          [slotId],
        );
        if (slotRows.length === 0) return { matched: false };
        const slotDate = new Date(slotRows[0].starts_at as string).toISOString().slice(0, 10);

        const candidates = await manager.query<Record<string, unknown>[]>(
          `SELECT waitlist_id FROM booking.waitlist_entries
           WHERE provider_user_id = $1
             AND status = 'ACTIVE'
             AND preferred_date_from <= $2::date
             AND preferred_date_to >= $2::date
           ORDER BY created_at ASC
           LIMIT 1
           FOR UPDATE`,
          [providerUserId, slotDate],
        );

        if (candidates.length === 0) return { matched: false };
        const waitlistId = candidates[0].waitlist_id as string;
        const offerExpiresAt = new Date(Date.now() + 2 * 3600 * 1000);

        await manager.query<Record<string, unknown>[]>(
          `UPDATE booking.waitlist_entries
           SET status = 'OFFERED', offered_slot_id = $2, offer_expires_at = $3, updated_at = now()
           WHERE waitlist_id = $1`,
          [waitlistId, slotId, offerExpiresAt.toISOString()],
        );

        return { matched: true, offered_waitlist_id: waitlistId };
      } catch {
        return { matched: false };
      }
    });
  }

  // ── Staff Delegation Management ───────────────────────────────────────
  async delegateStaff(input: {
    providerUserId: string;
    staffUserId: string;
    role?: 'secretary' | 'assistant' | 'clinic_manager';
    permissions: string[];
    actorUserId: string;
  }): Promise<{ delegation_id: string; status: string }> {
    return this.withBookingOps(async (manager) => {
      try {
        await manager.query<Record<string, unknown>[]>(
          `CREATE TABLE IF NOT EXISTS booking.staff_delegations (
             delegation_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
             provider_user_id uuid NOT NULL,
             staff_user_id uuid NOT NULL,
             role varchar(24) NOT NULL DEFAULT 'secretary',
             permissions text[] NOT NULL DEFAULT '{view_calendar,manage_appointments}',
             active boolean NOT NULL DEFAULT true,
             created_at timestamptz NOT NULL DEFAULT now(),
             updated_at timestamptz NOT NULL DEFAULT now(),
             CONSTRAINT UQ_staff_delegations_provider_staff UNIQUE (provider_user_id, staff_user_id)
           )`,
        );
      } catch {
        // created
      }

      const rows = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO booking.staff_delegations
           (provider_user_id, staff_user_id, role, permissions, active)
         VALUES ($1, $2, $3, $4, true)
         ON CONFLICT (provider_user_id, staff_user_id)
         DO UPDATE SET role = EXCLUDED.role,
                       permissions = EXCLUDED.permissions,
                       active = true,
                       updated_at = now()
         RETURNING delegation_id`,
        [
          input.providerUserId,
          input.staffUserId,
          input.role ?? 'secretary',
          input.permissions,
        ],
      );

      return {
        delegation_id: rows[0].delegation_id as string,
        status: 'ACTIVE',
      };
    });
  }

  async listDelegatedStaff(providerUserId: string): Promise<Record<string, unknown>[]> {
    return this.withBookingOps(async (manager) => {
      try {
        const rows = await manager.query<Record<string, unknown>[]>(
          `SELECT d.*, u.email, u.phone
           FROM booking.staff_delegations d
           JOIN auth.users u ON d.staff_user_id = u.user_id
           WHERE d.provider_user_id = $1 AND d.active = true`,
          [providerUserId],
        );
        return rows;
      } catch {
        return [];
      }
    });
  }

  async listAccessibleProviders(staffUserId: string): Promise<Record<string, unknown>[]> {
    return this.withBookingOps(async (manager) => {
      try {
        const rows = await manager.query<Record<string, unknown>[]>(
          `SELECT d.permissions, d.role, u.user_id AS provider_user_id, u.email, u.first_name, u.last_name
           FROM booking.staff_delegations d
           JOIN auth.users u ON d.provider_user_id = u.user_id
           WHERE d.staff_user_id = $1 AND d.active = true`,
          [staffUserId],
        );
        return rows;
      } catch {
        return [];
      }
    });
  }

  // ── Operational Analytics ─────────────────────────────────────────────
  async getAnalytics(input: {
    providerUserId?: string;
    fromDate?: string;
    toDate?: string;
  }): Promise<{
    today_count: number;
    upcoming_count: number;
    completed_count: number;
    cancelled_count: number;
    no_show_count: number;
    no_show_rate_pct: number;
    cancellation_rate_pct: number;
    slot_utilization_pct: number;
    revenue_minor: number;
  }> {
    return this.withBookingOps(async (manager) => {
      const pId = input.providerUserId ?? null;
      const counts = await manager.query<Record<string, unknown>[]>(
        `SELECT
           COUNT(*) FILTER (WHERE created_at::date = CURRENT_DATE)::int AS today_count,
           COUNT(*) FILTER (WHERE status IN ('CONFIRMED', 'HELD', 'RESCHEDULED'))::int AS upcoming_count,
           COUNT(*) FILTER (WHERE status = 'COMPLETED')::int AS completed_count,
           COUNT(*) FILTER (WHERE status = 'CANCELLED')::int AS cancelled_count,
           COUNT(*) FILTER (WHERE status = 'NO_SHOW')::int AS no_show_count,
           COUNT(*)::int AS total_bookings
         FROM booking.bookings
         WHERE ($1::uuid IS NULL OR provider_user_id = $1::uuid)`,
        [pId],
      );

      const slotStats = await manager.query<Record<string, unknown>[]>(
        `SELECT
           COALESCE(SUM(capacity_total), 0)::int AS total_capacity,
           COALESCE(SUM(capacity_reserved), 0)::int AS reserved_capacity
         FROM care_matching.provider_availability_slots
         WHERE ($1::uuid IS NULL OR provider_user_id = $1::uuid)`,
        [pId],
      );

      const r = counts[0];
      const s = slotStats[0];
      const totalBookings = Number(r.total_bookings) || 1;
      const totalFinished = (Number(r.completed_count) + Number(r.no_show_count)) || 1;
      const totalCap = Number(s.total_capacity) || 1;

      return {
        today_count: Number(r.today_count) || 0,
        upcoming_count: Number(r.upcoming_count) || 0,
        completed_count: Number(r.completed_count) || 0,
        cancelled_count: Number(r.cancelled_count) || 0,
        no_show_count: Number(r.no_show_count) || 0,
        no_show_rate_pct: Math.round(((Number(r.no_show_count) || 0) / totalFinished) * 100),
        cancellation_rate_pct: Math.round(((Number(r.cancelled_count) || 0) / totalBookings) * 100),
        slot_utilization_pct: Math.round(((Number(s.reserved_capacity) || 0) / totalCap) * 100),
        revenue_minor: 0,
      };
    });
  }

  // ── Confirm after payment verification ─────────────────────────────────
  async confirmAfterPayment(input: {
    bookingId: string;
    actorUserId: string;
    actorRole: string;
    payerUserId?: string;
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
      payerUserId?: string;
    },
  ): Promise<BookingView> {
    const booking = await this.loadBooking(manager, input.bookingId, true);
    const capturedRows = await manager.query<Record<string, unknown>[]>(
      `SELECT pi.patient_user_id
       FROM booking.payment_intents pi
       WHERE pi.booking_id = $1
         AND ${activePaymentIntentSql('pi')}
       ORDER BY COALESCE(pi.verified_at, pi.updated_at, pi.created_at) DESC
       LIMIT 1`,
      [input.bookingId],
    );
    const capturedPayerId = capturedRows[0]?.patient_user_id as
      | string
      | undefined;
    if (
      capturedPayerId &&
      input.actorRole !== 'system' &&
      input.actorRole !== 'admin' &&
      input.actorUserId !== capturedPayerId
    ) {
      throw new ForbiddenException('PAYMENT_PAYER_MISMATCH');
    }

    if (booking.status === 'CONFIRMED' || booking.status === 'RESCHEDULED') {
      // CONFIRMED and RESCHEDULED both represent an already-paid, active
      // appointment. A reschedule must not be treated as an unpaid hold or
      // forced back through another payment checkout. Repair the payer only
      // from the captured intent, never from a client-supplied identity or
      // from the booking subject.
      if (!booking.payer_user_id && capturedPayerId) {
        await manager.query(
          `UPDATE booking.bookings
           SET payer_user_id = $2, updated_at = now()
           WHERE booking_id = $1 AND payer_user_id IS NULL`,
          [input.bookingId, capturedPayerId],
        );
      }

      // Repair legacy confirmed rows whose active timer was never cleared.
      await manager.query(
        `UPDATE booking.bookings SET hold_expires_at = NULL
         WHERE booking_id = $1`,
        [input.bookingId],
      );
      if (booking.slot_reservation_id) {
        await manager.query(
          `UPDATE care_matching.slot_reservations
           SET status = 'CONFIRMED',
               confirmed_at = COALESCE(confirmed_at, now())
           WHERE reservation_id = $1`,
          [booking.slot_reservation_id],
        );
      }
      return this.toView(await this.loadBooking(manager, input.bookingId));
    }

    // This entry point is exclusively for payment recovery. Never let a
    // manual call confirm an unpaid HELD/EXPIRED row or assign a different
    // payer from the one who actually paid.
    if (!capturedPayerId) {
      throw new ConflictException('PAYMENT_NOT_CAPTURED');
    }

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
         FROM booking.bookings b
         WHERE b.slot_id = $1::uuid
           AND b.booking_id <> $2
           AND ${slotOccupancySql('b')}`,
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
      undefined,
      undefined,
      capturedPayerId,
    );

    if (booking.slot_id) {
      const activeRows = await manager.query<Array<{ active_count: number }>>(
        `SELECT count(*)::int AS active_count
         FROM booking.bookings b
         WHERE b.slot_id = $1::uuid
           AND ${slotOccupancySql('b')}`,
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
         SET status = 'CONFIRMED',
             confirmed_at = COALESCE(confirmed_at, now())
         WHERE reservation_id = $1
          AND status IN ('HELD', 'EXPIRED', 'RELEASED', 'CONFIRMED')`,
        [booking.slot_reservation_id],
      );
      // expires_at is NOT NULL in the production schema.  Once the reservation
      // is CONFIRMED it is historical metadata, not an active client timer;
      // booking.hold_expires_at above is the value cleared for the UI.
    }

    // Supersede duplicate holds for this exact patient and slot, with audit.
    if (booking.patient_user_id && booking.slot_id) {
      const conflictingHolds = await manager.query<Record<string, unknown>[]>(
        `SELECT b.booking_id
         FROM booking.bookings b
         WHERE b.patient_user_id = $1
           AND b.slot_id = $2
           AND b.status = 'HELD'
           AND b.booking_id <> $3
           AND NOT ${successfulPaymentExistsSql('b')}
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

  /**
   * Release only an unpaid HELD booking after a definitive payment failure.
   * A captured intent always wins over this cleanup, including legacy rows.
   */
  async releaseUnpaidHoldInTransaction(
    manager: EntityManager,
    input: { bookingId: string },
  ): Promise<BookingView> {
    const booking = await this.loadBooking(manager, input.bookingId, true);
    const paidRows = await manager.query<Record<string, unknown>[]>(
      `SELECT 1 FROM booking.payment_intents pi
       WHERE pi.booking_id = $1
         AND ${activePaymentIntentSql('pi')}
       LIMIT 1`,
      [input.bookingId],
    );
    if (paidRows.length || booking.status !== 'HELD') {
      return this.toView(booking);
    }

    const expired = await this.transition(
      manager,
      booking,
      'EXPIRED',
      'system',
      'booking.expired',
      null,
      'system',
      'PAYMENT_FAILED',
    );
    await this.releaseSlotCapacity(manager, expired);
    return this.toView(expired);
  }

  async releaseUnpaidHoldAfterPaymentFailure(input: {
    bookingId: string;
  }): Promise<BookingView> {
    return this.withBookingOps((manager) =>
      this.releaseUnpaidHoldInTransaction(manager, input),
    );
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
        !isBookingParticipant(booking, input.actorUserId)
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

      // Cancellation is a financial workflow, not a way to discard a captured
      // payment and release its slot for free. A fully refunded intent may be
      // cancelled; any remaining captured value must be refunded first.
      const paymentRows = await manager.query<Record<string, unknown>[]>(
        `SELECT 1 FROM booking.payment_intents pi
         WHERE pi.booking_id = $1
           AND ${activePaymentIntentSql('pi')}
         LIMIT 1`,
        [input.bookingId],
      );
      if (paymentRows.length > 0) {
        throw new ConflictException('BOOKING_PAYMENT_REQUIRES_REFUND');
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
        !isBookingParticipant(booking, input.actorUserId)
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
      const serviceTypeKey = String(
        booking.service_type_key ??
          (booking.pricing_snapshot as Record<string, unknown> | null)
            ?.service_type_key ??
          '',
      ).trim();
      if (!serviceTypeKey) {
        throw new ConflictException('BOOKING_SERVICE_TYPE_REQUIRED');
      }
      const serviceModality = await this.authorizeProviderService(
        String(booking.provider_user_id),
        serviceTypeKey,
      );
      await this.assertSlotServiceAndLocation(
        manager,
        newSlot,
        serviceTypeKey,
        serviceModality,
      );
      const slotModality = String(newSlot.modality ?? '').trim().toLowerCase();
      if (
        serviceModality &&
        slotModality &&
        slotModality !== 'any' &&
        slotModality !== serviceModality
      ) {
        throw new ConflictException('SLOT_SERVICE_MODALITY_MISMATCH');
      }
      if (newSlot.status !== 'AVAILABLE') {
        throw new ConflictException('SLOT_NOT_AVAILABLE');
      }
      if (Number(newSlot.capacity_reserved) >= Number(newSlot.capacity_total)) {
        throw new ConflictException('SLOT_CAPACITY_EXCEEDED');
      }

      // Check if patient has another active booking overlapping with the new slot
      const rescheduleConflicts = await manager.query<Record<string, unknown>[]>(
        `SELECT b.booking_id, b.booking_number
         FROM booking.bookings b
         JOIN care_matching.provider_availability_slots s ON s.slot_id = b.slot_id
         WHERE b.patient_user_id = $1
           AND b.booking_id != $4
           AND ${slotOccupancySql('b')}
           AND s.starts_at < $3
           AND s.ends_at > $2
         LIMIT 1`,
        [booking.patient_user_id, newSlot.starts_at, newSlot.ends_at, booking.booking_id],
      );
      if (rescheduleConflicts.length > 0) {
        throw new ConflictException({
          error_code: 'PATIENT_SCHEDULE_CONFLICT',
          message:
            'امکان جابجایی نوبت به این ساعت وجود ندارد زیرا بیمار دارای نوبت فعال دیگری در این بازه زمانی است.',
        });
      }

      const holdTtlMinutes = await this.resolveHoldTtlMinutes(manager, serviceTypeKey);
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
      if (booking.status === 'HELD') {
        await manager.query<Record<string, unknown>[]>(
          `UPDATE booking.bookings
           SET slot_id = $2, slot_reservation_id = $3, hold_expires_at = $4, updated_at = now()
           WHERE booking_id = $1`,
          [booking.booking_id, input.newSlotId, newReservationId, holdExpiresAt.toISOString()],
        );
      } else {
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
      }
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
        `SELECT b.* FROM booking.bookings b
         WHERE b.status = 'HELD' AND b.hold_expires_at IS NOT NULL
           AND b.hold_expires_at <= now()
           AND NOT ${successfulPaymentExistsSql('b')}
         ORDER BY b.hold_expires_at ASC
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
      const isAdmin = ['admin', 'super_admin'].includes(input.actorRole);
      const isProvider =
        ['doctor', 'pharmacist', 'provider'].includes(input.actorRole) &&
        booking.provider_user_id === input.actorUserId;
      const isPatient =
        input.actorRole === 'patient' &&
        booking.patient_user_id === input.actorUserId;
      if (!isAdmin && !isProvider && !isPatient) {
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

  // ── Apply promotion code to held booking ──────────────────────────────
  async applyPromotion(input: {
    bookingId: string;
    promotionCode: string;
    patientUserId: string;
    actorUserId?: string;
  }): Promise<BookingView> {
    return this.withBookingOps(async (manager) => {
      const booking = await this.loadBooking(manager, input.bookingId, true);
      const actorUserId = input.actorUserId ?? input.patientUserId;
      if (!isBookingParticipant(booking, actorUserId)) {
        throw new ForbiddenException('BOOKING_NOT_OWNED');
      }
      if (booking.status !== 'HELD') {
        throw new ConflictException(
          `BOOKING_NOT_HELD: status is ${booking.status as string}`,
        );
      }
      if (
        booking.hold_expires_at &&
        new Date(booking.hold_expires_at as string).getTime() <= Date.now()
      ) {
        throw new ConflictException('HOLD_EXPIRED');
      }

      const pricing = await this.pricing.buildSnapshot({
        patientUserId: booking.patient_user_id as string,
        providerUserId: booking.provider_user_id as string,
        serviceTypeKey:
          (booking.service_type_key as string) || 'in_person_visit',
        promotionCode: input.promotionCode,
        slotId: (booking.slot_id as string | null) ?? null,
      });

      await manager.query<Record<string, unknown>[]>(
        `UPDATE booking.bookings
         SET pricing_snapshot = $2, updated_at = now()
         WHERE booking_id = $1`,
        [input.bookingId, JSON.stringify(pricing.snapshot)],
      );

      const fresh = await this.loadBooking(manager, input.bookingId);
      return this.toView(fresh);
    });
  }

  // ── Remove promotion from held booking ─────────────────────────────────
  async removePromotion(input: {
    bookingId: string;
    patientUserId: string;
    actorUserId?: string;
  }): Promise<BookingView> {
    return this.withBookingOps(async (manager) => {
      const booking = await this.loadBooking(manager, input.bookingId, true);
      const actorUserId = input.actorUserId ?? input.patientUserId;
      if (!isBookingParticipant(booking, actorUserId)) {
        throw new ForbiddenException('BOOKING_NOT_OWNED');
      }
      if (booking.status !== 'HELD') {
        throw new ConflictException(
          `BOOKING_NOT_HELD: status is ${booking.status as string}`,
        );
      }

      const pricing = await this.pricing.buildSnapshot({
        patientUserId: booking.patient_user_id as string,
        providerUserId: booking.provider_user_id as string,
        serviceTypeKey:
          (booking.service_type_key as string) || 'in_person_visit',
        promotionCode: null,
        slotId: (booking.slot_id as string | null) ?? null,
      });

      await manager.query<Record<string, unknown>[]>(
        `UPDATE booking.bookings
         SET pricing_snapshot = $2, updated_at = now()
         WHERE booking_id = $1`,
        [input.bookingId, JSON.stringify(pricing.snapshot)],
      );

      const fresh = await this.loadBooking(manager, input.bookingId);
      return this.toView(fresh);
    });
  }

  async findById(
    bookingId: string,
    actorUserId: string,
    actorRole: string,
  ): Promise<BookingView> {
    return this.withBookingOps(async (manager) => {
      const booking = await this.loadBookingView(manager, bookingId);
      if (
        actorRole !== 'admin' &&
        actorRole !== 'super_admin' &&
        !isBookingParticipant(booking, actorUserId) &&
        booking.provider_user_id !== actorUserId
      ) {
        throw new ForbiddenException('BOOKING_NOT_OWNED');
      }
      return this.toReadView(booking);
    });
  }

  async listForPatient(patientUserId: string): Promise<BookingView[]> {
    return this.withBookingOps(async (manager) => {
      // Expiry is driven only by the authoritative hold_expires_at timestamp.
      // A long-running checkout must not be expired merely because created_at is old.
      const expiredHolds = await manager.query<Record<string, unknown>[]>(
        `SELECT b.*
         FROM booking.bookings b
         WHERE (b.patient_user_id = $1 OR b.created_by_user_id = $1 OR b.payer_user_id = $1)
           AND b.status = 'HELD'
           AND b.hold_expires_at IS NOT NULL
           AND b.hold_expires_at <= now()
           AND NOT ${successfulPaymentExistsSql('b')}
         ORDER BY b.hold_expires_at ASC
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
        `${BOOKING_VIEW_SELECT}
         WHERE b.patient_user_id = $1
            OR b.created_by_user_id = $1
            OR b.payer_user_id = $1
         ORDER BY b.created_at DESC
         LIMIT 100`,
        [patientUserId],
      );
      return rows.map((r: Record<string, unknown>) => this.toReadView(r));
    });
  }

  async listForProvider(providerUserId: string): Promise<BookingView[]> {
    return this.withBookingOps(async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `${BOOKING_VIEW_SELECT}
         WHERE b.provider_user_id = $1
         ORDER BY b.created_at DESC LIMIT 100`,
        [providerUserId],
      );
      return rows.map((r: Record<string, unknown>) => this.toReadView(r));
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
        `${BOOKING_VIEW_SELECT}
         WHERE ($1::text IS NULL OR b.status = $1)
           AND ($2::text IS NULL OR b.provider_user_id::text = $2)
           AND ($3::text IS NULL OR b.patient_user_id::text = $3)
         ORDER BY b.created_at DESC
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
        items: rows.map((r: Record<string, unknown>) => this.toReadView(r)),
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
    const bookingNumber = generateNumericBookingNumber();
    const rows = await input.manager.query<Record<string, unknown>[]>(
      `INSERT INTO booking.bookings
         (booking_number, patient_user_id, provider_user_id, service_type_id,
          service_type_key, slot_id, slot_reservation_id, care_request_id,
          status, idempotency_key, pricing_snapshot, hold_expires_at)
       SELECT $1, $2, $3, st.service_type_id, $4, $5, $6, $7, 'HELD', $8, $9, $10
       FROM (
         SELECT service_type_id FROM service_case.service_types
         WHERE key = $4::varchar AND active = true
         ORDER BY version DESC
         LIMIT 1
       ) st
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

  /** Mutation responses retain the original raw-booking projection. */
  private toView(row: Record<string, unknown>): BookingView {
    const toIso = (value: unknown): string | null => {
      if (!value) return null;
      if (value instanceof Date) {
        return Number.isNaN(value.getTime()) ? null : value.toISOString();
      }
      return String(value);
    };
    let snapshot = row.pricing_snapshot as Record<string, unknown> | string | null;
    if (typeof snapshot === 'string') {
      try {
        snapshot = JSON.parse(snapshot) as Record<string, unknown>;
      } catch {
        snapshot = null;
      }
    }
    return {
      booking_id: row.booking_id as string,
      booking_number:
        (row.booking_number as string) || (row.booking_id as string).slice(0, 8),
      patient_user_id: row.patient_user_id as string,
      provider_user_id: row.provider_user_id as string,
      service_type_key: (row.service_type_key as string | null) ?? null,
      slot_id: (row.slot_id as string | null) ?? null,
      care_request_id: (row.care_request_id as string | null) ?? null,
      care_assignment_id: (row.care_assignment_id as string | null) ?? null,
      service_case_id: (row.service_case_id as string | null) ?? null,
      status: row.status as string,
      pricing_snapshot: snapshot,
      hold_expires_at: ['HELD', 'PENDING_CONFIRMATION', 'PENDING_PAYMENT'].includes(
        row.status as string,
      )
        ? toIso(row.hold_expires_at)
        : null,
      confirmed_at: toIso(row.confirmed_at),
      created_at: toIso(row.created_at) ?? '',
      version: Number(row.version),
      created_by_user_id: (row.created_by_user_id as string | null) ?? null,
      payer_user_id: (row.payer_user_id as string | null) ?? null,
      subject_mode: (row.subject_mode as string) ?? 'self',
      care_circle_connection_id:
        (row.care_circle_connection_id as string | null) ?? null,
      new_patient_details:
        (row.new_patient_details as Record<string, unknown> | null) ?? null,
      subject_display_name: (row.subject_display_name as string | null) ?? null,
    };
  }

  /** Read responses add current slot/profile/location data from the view query. */
  private toReadView(row: Record<string, unknown>): BookingView {
    const firstPresent = (...values: unknown[]): unknown => {
      for (const value of values) {
        if (value !== null && value !== undefined && value !== '') return value;
      }
      return null;
    };
    const text = (value: unknown): string | null => {
      if (typeof value !== 'string') return null;
      const trimmed = value.trim();
      return trimmed || null;
    };
    const toIso = (value: unknown): string | null => {
      if (!value) return null;
      if (value instanceof Date) {
        return Number.isNaN(value.getTime()) ? null : value.toISOString();
      }
      return String(value);
    };
    const number = (value: unknown): number | null => {
      if (value === null || value === undefined || value === '') return null;
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : null;
    };
    const asRecord = (value: unknown): Record<string, unknown> | null => {
      if (typeof value === 'string') {
        try {
          return asRecord(JSON.parse(value) as unknown);
        } catch {
          return null;
        }
      }
      return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
    };

    const snapshot = asRecord(row.pricing_snapshot);
    const snapshotValue = (...keys: string[]): unknown => {
      for (const key of keys) {
        const value = firstPresent(snapshot?.[key]);
        if (value !== null) return value;
      }
      return null;
    };

    // `starts_at`/`ends_at` are the effective presentation timestamps. A
    // linked slot always wins; legacy snapshots are only a compatibility
    // fallback for bookings that never had a slot. If the linked slot row is
    // missing, leave the current time unknown instead of showing stale data.
    // The booking's own slot_id is the identity boundary. A missing joined slot
    // row is a broken link, not a legacy booking without a slot; never resurrect
    // snapshot timestamps in that case.
    const hasLinkedSlot = Boolean(row.slot_id);
    const slotStartsAt = firstPresent(row.slot_starts_at, row.starts_at);
    const slotEndsAt = firstPresent(row.slot_ends_at, row.ends_at);
    const snapshotStartsAt = snapshotValue(
      'starts_at',
      'slot_starts_at',
      'appointment_starts_at',
      'start_at',
    );
    const snapshotEndsAt = snapshotValue(
      'ends_at',
      'slot_ends_at',
      'appointment_ends_at',
      'end_at',
    );
    const effectiveStartsAt = hasLinkedSlot
      ? slotStartsAt
      : firstPresent(slotStartsAt, snapshotStartsAt);
    const effectiveEndsAt = hasLinkedSlot
      ? slotEndsAt
      : firstPresent(slotEndsAt, snapshotEndsAt);
    const slotModality = firstPresent(row.slot_modality, row.modality);
    const snapshotModality = snapshotValue('slot_modality', 'modality');

    let derivedDuration: number | null = null;
    if (slotStartsAt && slotEndsAt) {
      const startMs = new Date(slotStartsAt as string).getTime();
      const endMs = new Date(slotEndsAt as string).getTime();
      if (Number.isFinite(startMs) && Number.isFinite(endMs)) {
        derivedDuration = Math.max(0, Math.round((endMs - startMs) / 60000));
      }
    }
    const durationMinutes = number(
      hasLinkedSlot
        ? firstPresent(row.duration_minutes, derivedDuration)
        : firstPresent(
            row.duration_minutes,
            derivedDuration,
            snapshotValue('duration_minutes'),
          ),
    );
    const newPatientDetails = asRecord(row.new_patient_details);

    return {
      booking_id: row.booking_id as string,
      booking_number: (row.booking_number as string) || (row.booking_id as string).slice(0, 8),
      patient_user_id: row.patient_user_id as string,
      provider_user_id: row.provider_user_id as string,
      service_type_key: text(row.service_type_key),
      slot_id: (row.slot_id as string | null) ?? null,
      care_request_id: (row.care_request_id as string | null) ?? null,
      care_assignment_id: (row.care_assignment_id as string | null) ?? null,
      service_case_id: (row.service_case_id as string | null) ?? null,
      status: row.status as string,
      pricing_snapshot: snapshot,
      hold_expires_at:
        row.status === 'HELD' || row.status === 'PENDING_CONFIRMATION'
          ? toIso(row.hold_expires_at)
          : null,
      confirmed_at: toIso(row.confirmed_at),
      created_at: toIso(row.created_at) ?? '',
      version: Number(row.version),
      created_by_user_id: (row.created_by_user_id as string | null) ?? null,
      payer_user_id: (row.payer_user_id as string | null) ?? null,
      subject_mode: (row.subject_mode as string) ?? 'self',
      care_circle_connection_id:
        (row.care_circle_connection_id as string | null) ?? null,
      new_patient_details: newPatientDetails,
      subject_display_name: text(row.subject_display_name),
      starts_at: toIso(effectiveStartsAt),
      ends_at: toIso(effectiveEndsAt),
      slot_starts_at: toIso(slotStartsAt),
      slot_ends_at: toIso(slotEndsAt),
      slot_modality: text(
        firstPresent(slotModality, hasLinkedSlot ? null : snapshotModality),
      ),
      slot_service_type_key: text(row.slot_service_type_key),
      slot_location_id: text(row.slot_location_id),
      provider_timezone: text(row.provider_timezone),
      duration_minutes: durationMinutes,
      // Names and locations are enriched only by the read query from their
      // owning tables.  Never resurrect stale snapshot display metadata.
      doctor_name: text(row.doctor_name),
      doctor_avatar_url: text(row.doctor_avatar_url),
      service_title: text(row.service_title),
      patient_name: text(row.patient_name),
      clinic_name: text(row.clinic_name),
      location_id: text(row.location_id),
      location_address: text(row.location_address),
    };
  }
}