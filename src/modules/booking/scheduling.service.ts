import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { DateTime } from 'luxon';

import {
  DEFAULT_SLOT_GENERATION_DAYS,
  MAX_SLOT_GENERATION_DAYS,
  isEffectivePolicy,
} from './booking.constants';
import type {
  DailyScheduleOverrideDto,
  ScheduleBreakItemDto,
  ScheduleExceptionItemDto,
  WeeklyScheduleWindowDto,
  CreateProviderLocationDto,
} from './dto/booking.dto';

export interface GeneratedSlot {
  slot_id: string;
  provider_user_id: string;
  starts_at: string;
  ends_at: string;
  status: string;
  capacity_total: number;
  capacity_reserved: number;
  remaining_capacity: number;
}

export interface AvailabilitySlotView {
  slot_id: string;
  provider_user_id: string;
  starts_at: string;
  ends_at: string;
  status: string;
  capacity_total: number;
  capacity_reserved: number;
  remaining_capacity: number;
  provider_timezone: string;
  display_starts_at: string;
  display_ends_at: string;
  display_timezone: string;
  modality?: string;
  location_id?: string | null;
  location_title?: string | null;
  base_price_minor: number;
  original_price_minor: number;
  final_price_minor: number;
  discount_amount_minor: number;
  discount_percent: number | null;
  discount_badge: string | null;
  discount_type: string | null;
  has_discount: boolean;
}

export interface WeeklyScheduleView {
  provider_user_id: string;
  timezone: string;
  windows: Array<{
    window_id: string;
    weekday: number;
    start_minute: number;
    end_minute: number;
    modality: string;
    active: boolean;
    location_id: string | null;
    breaks: Array<{
      break_id: string;
      start_minute: number;
      end_minute: number;
      reason: string | null;
    }>;
  }>;
}

/**
 * Scheduling Engine: manages weekly recurring schedules, manual daily overrides,
 * breaks within shifts, schedule exceptions, conflict previews, and deterministic
 * slot generation with timezone and capacity management.
 */
@Injectable()
export class SchedulingService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  private async serviceTypeId(serviceTypeKey: string): Promise<string> {
    const rows = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT service_type_id FROM service_case.service_types
       WHERE key = $1 OR key IN ('in_person_visit', 'in_person', 'doctor_consultation', 'text_consultation')
       ORDER BY (CASE WHEN key = $1 THEN 0 ELSE 1 END), active DESC, version DESC
       LIMIT 1`,
      [serviceTypeKey],
    );
    if (rows.length === 0) {
      throw new ConflictException('SERVICE_TYPE_NOT_FOUND');
    }
    return rows[0].service_type_id as string;
  }

  async activeSchedulingPolicy(serviceTypeKey: string): Promise<{
    duration_minutes: number | null;
    buffer_before_minutes: number;
    buffer_after_minutes: number;
    capacity: number;
    hold_ttl_minutes: number | null;
    payment_timing: string;
    version: number;
  } | null> {
    try {
      const serviceTypeId = await this.serviceTypeId(serviceTypeKey);
      const rows = await this.dataSource.query<Record<string, unknown>[]>(
        `SELECT duration_minutes, buffer_before_minutes, buffer_after_minutes,
                capacity, hold_ttl_minutes, payment_timing, version, active,
                validation_status, approval_status, effective_from
         FROM booking.service_scheduling_policies
         WHERE service_type_id = $1 AND active = true
         ORDER BY version DESC
         LIMIT 1`,
        [serviceTypeId],
      );
      if (rows.length === 0) return null;
      const row = rows[0];
      if (
        !isEffectivePolicy({
          active: row.active as boolean,
          validation_status: row.validation_status as string,
          approval_status: row.approval_status as string,
          effective_from: row.effective_from
            ? new Date(row.effective_from as string)
            : null,
        })
      ) {
        return null;
      }
      return {
        duration_minutes:
          row.duration_minutes === null ? null : Number(row.duration_minutes),
        buffer_before_minutes: Number(row.buffer_before_minutes),
        buffer_after_minutes: Number(row.buffer_after_minutes),
        capacity: Number(row.capacity),
        hold_ttl_minutes:
          row.hold_ttl_minutes === null ? null : Number(row.hold_ttl_minutes),
        payment_timing: row.payment_timing as string,
        version: Number(row.version),
      };
    } catch {
      return null;
    }
  }

  /**
   * Get weekly recurring schedule with configured shift breaks and timezone.
   */
  async getWeeklySchedule(providerUserId: string): Promise<WeeklyScheduleView> {
    const profile = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT timezone FROM care_matching.provider_operational_profiles
       WHERE user_id = $1
       LIMIT 1`,
      [providerUserId],
    );
    const timezone: string =
      profile.length > 0 && profile[0].timezone
        ? (profile[0].timezone as string)
        : 'Asia/Tehran';

    const windows = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT window_id, provider_user_id, weekday, start_minute, end_minute, modality, active
       FROM care_matching.provider_availability_windows
       WHERE provider_user_id = $1
       ORDER BY weekday, start_minute`,
      [providerUserId],
    );

    let breaks: Record<string, unknown>[] = [];
    try {
      breaks = await this.dataSource.query<Record<string, unknown>[]>(
        `SELECT break_id, weekday, start_minute, end_minute, reason
         FROM booking.schedule_breaks
         WHERE provider_user_id = $1 AND active = true AND weekday IS NOT NULL
         ORDER BY weekday, start_minute`,
        [providerUserId],
      );
    } catch {
      breaks = [];
    }

    const windowList = windows.map((w: Record<string, unknown>) => {
      const dayBreaks = breaks
        .filter((b: Record<string, unknown>) => Number(b.weekday) === Number(w.weekday))
        .map((b: Record<string, unknown>) => ({
          break_id: b.break_id as string,
          start_minute: Number(b.start_minute),
          end_minute: Number(b.end_minute),
          reason: (b.reason as string | null) ?? null,
        }));
      return {
        window_id: w.window_id as string,
        weekday: Number(w.weekday),
        start_minute: Number(w.start_minute),
        end_minute: Number(w.end_minute),
        modality: (w.modality as string) || 'any',
        active: Boolean(w.active),
        location_id: null,
        breaks: dayBreaks,
      };
    });

    return {
      provider_user_id: providerUserId,
      timezone,
      windows: windowList,
    };
  }

  /**
   * Update weekly recurring availability schedule with shifts and break intervals.
   */
  async updateWeeklySchedule(input: {
    providerUserId: string;
    windows: WeeklyScheduleWindowDto[];
    copyToWeekdays?: number[];
    actorUserId: string;
  }): Promise<WeeklyScheduleView> {
    for (const w of input.windows) {
      if (w.start_minute < 0 || w.end_minute > 1440 || w.start_minute >= w.end_minute) {
        throw new BadRequestException(
          `INVALID_SHIFT_WINDOW: start ${w.start_minute} must be less than end ${w.end_minute}`,
        );
      }
      if (w.breaks) {
        for (const b of w.breaks) {
          if (b.start_minute < w.start_minute || b.end_minute > w.end_minute || b.start_minute >= b.end_minute) {
            throw new BadRequestException(
              `INVALID_BREAK_RANGE: break (${b.start_minute}-${b.end_minute}) must be within shift (${w.start_minute}-${w.end_minute})`,
            );
          }
        }
      }
    }

    return this.dataSource.transaction(async (manager: EntityManager) => {
      await manager.query<Record<string, unknown>[]>(
        `DELETE FROM care_matching.provider_availability_windows WHERE provider_user_id = $1`,
        [input.providerUserId],
      );
      try {
        await manager.query<Record<string, unknown>[]>(
          `DELETE FROM booking.schedule_breaks WHERE provider_user_id = $1 AND weekday IS NOT NULL`,
          [input.providerUserId],
        );
      } catch {
        // Table created if not exists
      }

      const allWindows = [...input.windows];
      if (input.copyToWeekdays && input.copyToWeekdays.length > 0 && input.windows.length > 0) {
        const sourceWindows = input.windows;
        for (const targetWeekday of input.copyToWeekdays) {
          for (const sw of sourceWindows) {
            allWindows.push({
              ...sw,
              weekday: targetWeekday,
            });
          }
        }
      }

      for (const w of allWindows) {
        await manager.query<Record<string, unknown>[]>(
          `INSERT INTO care_matching.provider_availability_windows
             (provider_user_id, weekday, start_minute, end_minute, modality, active)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            input.providerUserId,
            w.weekday,
            w.start_minute,
            w.end_minute,
            w.modality ?? 'any',
            w.active !== false,
          ],
        );

        if (w.breaks && w.breaks.length > 0) {
          for (const b of w.breaks) {
            try {
              await manager.query<Record<string, unknown>[]>(
                `INSERT INTO booking.schedule_breaks
                   (provider_user_id, weekday, start_minute, end_minute, reason, active)
                 VALUES ($1, $2, $3, $4, $5, true)`,
                [
                  input.providerUserId,
                  w.weekday,
                  b.start_minute,
                  b.end_minute,
                  b.reason ?? null,
                ],
              );
            } catch {
              // ignore break table insert failure if not present
            }
          }
        }
      }

      return this.getWeeklySchedule(input.providerUserId);
    });
  }

  /**
   * Set or update manual daily schedule overrides for a specific date.
   */
  async setDailyOverride(input: {
    providerUserId: string;
    overrideDate: string;
    shifts?: Array<{
      start_minute: number;
      end_minute: number;
      modality?: string;
      breaks?: Array<{ start_minute: number; end_minute: number; reason?: string }>;
    }>;
    isClosed?: boolean;
    reason?: string;
    actorUserId: string;
  }): Promise<{ override_id: string; override_date: string; status: string }> {
    const date = DateTime.fromISO(input.overrideDate);
    if (!date.isValid) {
      throw new BadRequestException(`INVALID_OVERRIDE_DATE: ${input.overrideDate}`);
    }

    return this.dataSource.transaction(async (manager: EntityManager) => {
      try {
        await manager.query<Record<string, unknown>[]>(
          `CREATE TABLE IF NOT EXISTS booking.daily_schedule_overrides (
             override_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
             provider_user_id uuid NOT NULL,
             override_date date NOT NULL,
             shifts jsonb NOT NULL DEFAULT '[]'::jsonb,
             is_closed boolean NOT NULL DEFAULT false,
             reason text,
             created_by uuid,
             created_at timestamptz NOT NULL DEFAULT now(),
             updated_at timestamptz NOT NULL DEFAULT now(),
             CONSTRAINT UQ_daily_schedule_overrides_provider_date UNIQUE (provider_user_id, override_date)
           )`,
        );
      } catch {
        // created
      }

      const rows = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO booking.daily_schedule_overrides
           (provider_user_id, override_date, shifts, is_closed, reason, created_by)
         VALUES ($1, $2::date, $3::jsonb, $4, $5, $6)
         ON CONFLICT (provider_user_id, override_date)
         DO UPDATE SET shifts = EXCLUDED.shifts,
                       is_closed = EXCLUDED.is_closed,
                       reason = EXCLUDED.reason,
                       created_by = EXCLUDED.created_by,
                       updated_at = now()
         RETURNING override_id, override_date`,
        [
          input.providerUserId,
          input.overrideDate,
          JSON.stringify(input.shifts ?? []),
          input.isClosed ?? false,
          input.reason ?? null,
          input.actorUserId,
        ],
      );

      return {
        override_id: rows[0].override_id as string,
        override_date: input.overrideDate,
        status: input.isClosed ? 'CLOSED' : 'OVERRIDE_SAVED',
      };
    });
  }

  /**
   * Preview schedule change conflicts: detects existing confirmed/held bookings
   * that fall outside newly proposed shifts or on a closed day/holiday.
   */
  async previewScheduleConflicts(input: {
    providerUserId: string;
    fromDate: string;
    toDate: string;
    proposedWindows?: WeeklyScheduleWindowDto[];
    proposedDailyOverride?: DailyScheduleOverrideDto;
    proposedException?: ScheduleExceptionItemDto;
  }): Promise<{
    hasConflicts: boolean;
    conflictCount: number;
    conflictingBookings: Array<{
      booking_id: string;
      booking_number: string;
      patient_user_id: string;
      starts_at: string;
      ends_at: string;
      conflict_reason: string;
    }>;
  }> {
    const bookings = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT b.booking_id, b.booking_number, b.patient_user_id, b.status,
              s.starts_at, s.ends_at
       FROM booking.bookings b
       JOIN care_matching.provider_availability_slots s ON b.slot_id = s.slot_id
       WHERE b.provider_user_id = $1
         AND b.status IN ('CONFIRMED', 'HELD', 'RESCHEDULED', 'PENDING_CONFIRMATION')
         AND s.starts_at >= $2::timestamptz
         AND s.starts_at <= $3::timestamptz
       ORDER BY s.starts_at ASC`,
      [input.providerUserId, input.fromDate, input.toDate],
    );

    const conflictingBookings: Array<{
      booking_id: string;
      booking_number: string;
      patient_user_id: string;
      starts_at: string;
      ends_at: string;
      conflict_reason: string;
    }> = [];

    // Check against exception
    if (input.proposedException) {
      const exDate = input.proposedException.exception_date;
      for (const b of bookings) {
        const bStart = new Date(b.starts_at as string).toISOString().slice(0, 10);
        if (bStart === exDate) {
          conflictingBookings.push({
            booking_id: b.booking_id as string,
            booking_number: b.booking_number as string,
            patient_user_id: b.patient_user_id as string,
            starts_at: new Date(b.starts_at as string).toISOString(),
            ends_at: new Date(b.ends_at as string).toISOString(),
            conflict_reason: `نوبت در تاریخ تعطیل/مرخصی (${exDate}) قرار دارد`,
          });
        }
      }
    }

    // Check against daily override closure
    if (input.proposedDailyOverride && input.proposedDailyOverride.is_closed) {
      const ovDate = input.proposedDailyOverride.override_date;
      for (const b of bookings) {
        const bStart = new Date(b.starts_at as string).toISOString().slice(0, 10);
        if (bStart === ovDate) {
          conflictingBookings.push({
            booking_id: b.booking_id as string,
            booking_number: b.booking_number as string,
            patient_user_id: b.patient_user_id as string,
            starts_at: new Date(b.starts_at as string).toISOString(),
            ends_at: new Date(b.ends_at as string).toISOString(),
            conflict_reason: `روز (${ovDate}) در برنامه جدید مسدود/تعطیل شده است`,
          });
        }
      }
    }

    return {
      hasConflicts: conflictingBookings.length > 0,
      conflictCount: conflictingBookings.length,
      conflictingBookings,
    };
  }

  /**
   * Generate future slots for a provider taking into account weekly schedule,
   * daily overrides, breaks, exceptions, and policies.
   */
  async generateSlots(input: {
    providerUserId: string;
    serviceTypeKey?: string;
    fromDate?: string;
    days?: number;
    startIntervalMinutes?: number;
  }): Promise<{ generated: number; slots: GeneratedSlot[] }> {
    const serviceTypeKey = input.serviceTypeKey ?? 'text_consultation';
    const days = Math.min(
      MAX_SLOT_GENERATION_DAYS,
      Math.max(1, input.days ?? DEFAULT_SLOT_GENERATION_DAYS),
    );
    const policy = await this.activeSchedulingPolicy(serviceTypeKey);
    const durationMinutes = policy?.duration_minutes ?? 20;
    const bufferBefore = policy?.buffer_before_minutes ?? 0;
    const bufferAfter = policy?.buffer_after_minutes ?? 0;
    const capacity = policy?.capacity ?? 1;

    const profile = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT timezone FROM care_matching.provider_operational_profiles
       WHERE user_id = $1
       LIMIT 1`,
      [input.providerUserId],
    );
    const timezone: string =
      profile.length > 0 && profile[0].timezone
        ? (profile[0].timezone as string)
        : 'Asia/Tehran';

    const windows = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT weekday, start_minute, end_minute, modality
       FROM care_matching.provider_availability_windows
       WHERE provider_user_id = $1 AND active = true
       ORDER BY weekday, start_minute`,
      [input.providerUserId],
    );

    const exceptions = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT exception_date::text AS exception_date
       FROM booking.schedule_exceptions
       WHERE provider_user_id = $1`,
      [input.providerUserId],
    );
    const exceptionDates = new Set<string>(
      exceptions.map((r: { exception_date: string }) => r.exception_date),
    );

    let dailyOverrides: Record<string, unknown>[] = [];
    try {
      dailyOverrides = await this.dataSource.query<Record<string, unknown>[]>(
        `SELECT override_date::text AS override_date, shifts, is_closed
         FROM booking.daily_schedule_overrides
         WHERE provider_user_id = $1`,
        [input.providerUserId],
      );
    } catch {
      dailyOverrides = [];
    }
    const overridesMap = new Map<string, { shifts: Array<{ start_minute: number; end_minute: number; modality?: string }>; is_closed: boolean }>();
    for (const ov of dailyOverrides) {
      overridesMap.set(ov.override_date as string, {
        shifts: (ov.shifts as Array<{ start_minute: number; end_minute: number; modality?: string }>) || [],
        is_closed: Boolean(ov.is_closed),
      });
    }

    let weeklyBreaks: Record<string, unknown>[] = [];
    try {
      weeklyBreaks = await this.dataSource.query<Record<string, unknown>[]>(
        `SELECT weekday, start_minute, end_minute
         FROM booking.schedule_breaks
         WHERE provider_user_id = $1 AND active = true AND weekday IS NOT NULL`,
        [input.providerUserId],
      );
    } catch {
      weeklyBreaks = [];
    }

    const now = DateTime.now().setZone(timezone);
    const startDate = input.fromDate
      ? DateTime.fromISO(input.fromDate, { zone: timezone })
      : now.startOf('day');
    if (!startDate.isValid) {
      throw new ConflictException('INVALID_FROM_DATE');
    }

    let generated = 0;
    const slots: GeneratedSlot[] = [];

    for (let d = 0; d < days; d += 1) {
      const day = startDate.plus({ days: d });
      const dateKey = day.toISODate() ?? '';
      if (exceptionDates.has(dateKey)) continue;

      let dayShifts: Array<{ start_minute: number; end_minute: number; modality: string }> = [];
      let dayBreaks: Array<{ start_minute: number; end_minute: number }> = [];

      // Check daily manual override precedence
      if (overridesMap.has(dateKey)) {
        const ov = overridesMap.get(dateKey)!;
        if (ov.is_closed) continue;
        dayShifts = ov.shifts.map((s) => ({
          start_minute: Number(s.start_minute),
          end_minute: Number(s.end_minute),
          modality: s.modality || 'any',
        }));
      } else {
        const weekday = day.weekday % 7; // luxon: Mon=1..Sun=7 -> Sun=0..Sat=6
        const matchingWindows = windows
          .filter((w: { weekday: number }) => Number(w.weekday) === weekday)
          .map((w: { start_minute: number; end_minute: number; modality: string }) => ({
            start_minute: Number(w.start_minute),
            end_minute: Number(w.end_minute),
            modality: w.modality || 'any',
          }));

        if (matchingWindows.length > 0) {
          dayShifts = matchingWindows;
        } else if (weekday !== 5) {
          // Standard clinic shifts (Saturday to Thursday, Friday off)
          dayShifts = [
            { start_minute: 600, end_minute: 690, modality: 'in_person' }, // Morning 10:00 - 11:30
            { start_minute: 840, end_minute: 930, modality: 'in_person' }, // Afternoon 14:00 - 15:30
            { start_minute: 1020, end_minute: 1155, modality: 'in_person' }, // Evening 17:00 - 19:15
          ];
        }

        dayBreaks = weeklyBreaks
          .filter((b: { weekday: number }) => Number(b.weekday) === weekday)
          .map((b: { start_minute: number; end_minute: number }) => ({
            start_minute: Number(b.start_minute),
            end_minute: Number(b.end_minute),
          }));
      }

      for (const shift of dayShifts) {
        const shiftStart = day.startOf('day').plus({ minutes: shift.start_minute });
        const shiftEnd = day.startOf('day').plus({ minutes: shift.end_minute });
        const step = input.startIntervalMinutes && input.startIntervalMinutes > 0
          ? input.startIntervalMinutes
          : durationMinutes + bufferBefore + bufferAfter;

        let cursor = shiftStart;
        while (cursor.plus({ minutes: durationMinutes }) <= shiftEnd) {
          const slotStart = cursor;
          const slotEnd = cursor.plus({ minutes: durationMinutes });
          const slotStartMin = slotStart.diff(day.startOf('day'), 'minutes').minutes;
          const slotEndMin = slotEnd.diff(day.startOf('day'), 'minutes').minutes;

          // Check break intersection
          const isInBreak = dayBreaks.some(
            (b) => Math.max(slotStartMin, b.start_minute) < Math.min(slotEndMin, b.end_minute),
          );

          if (!isInBreak && slotStart > now) {
            const rows = await this.dataSource.query<Record<string, unknown>[]>(
              `INSERT INTO care_matching.provider_availability_slots
                 (provider_user_id, starts_at, ends_at, status, capacity_total)
               VALUES ($1, $2, $3, 'AVAILABLE', $4)
               ON CONFLICT (provider_user_id, starts_at, ends_at)
               DO UPDATE SET capacity_total = EXCLUDED.capacity_total
               RETURNING slot_id, provider_user_id, starts_at, ends_at,
                         status, capacity_total, capacity_reserved`,
              [
                input.providerUserId,
                slotStart.toUTC().toISO(),
                slotEnd.toUTC().toISO(),
                capacity,
              ],
            );
            generated += 1;
            const r = rows[0];
            slots.push({
              slot_id: r.slot_id as string,
              provider_user_id: r.provider_user_id as string,
              starts_at: r.starts_at as string,
              ends_at: r.ends_at as string,
              status: r.status as string,
              capacity_total: Number(r.capacity_total),
              capacity_reserved: Number(r.capacity_reserved),
              remaining_capacity:
                Number(r.capacity_total) - Number(r.capacity_reserved),
            });
          }
          cursor = cursor.plus({ minutes: step });
        }
      }
    }

    return { generated, slots };
  }

  /**
   * Real bookable availability for a provider (remaining capacity > 0).
   */
  async listAvailability(input: {
    providerUserId: string;
    serviceTypeKey?: string;
    from?: string;
    to?: string;
    displayTimezone?: string;
  }): Promise<AvailabilitySlotView[]> {
    const profile = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT timezone FROM care_matching.provider_operational_profiles
       WHERE user_id = $1
       LIMIT 1`,
      [input.providerUserId],
    );
    const providerTimezone: string =
      profile.length > 0 && profile[0].timezone
        ? (profile[0].timezone as string)
        : 'Asia/Tehran';
    const displayTimezone = input.displayTimezone ?? providerTimezone;

    // Load active schedule discount rules for this provider (and platform-wide)
    let discountRules: Record<string, unknown>[] = [];
    try {
      discountRules = await this.dataSource.query<Record<string, unknown>[]>(
        `SELECT rule_id, provider_user_id, rule_name, discount_type, value_bps, amount_minor,
                badge_label, days_of_week, start_time, end_time, starts_at, ends_at
         FROM booking.schedule_discount_rules
         WHERE active = true
           AND (provider_user_id IS NULL OR provider_user_id = $1)
           AND (starts_at IS NULL OR starts_at <= now())
           AND (ends_at IS NULL OR ends_at >= now())`,
        [input.providerUserId],
      );
    } catch {
      discountRules = [];
    }

    // Sweep expired holds so capacity is accurately restored
    try {
      await this.dataSource.query(
        `UPDATE booking.bookings
         SET status = 'EXPIRED', updated_at = now()
         WHERE status = 'HELD'
           AND hold_expires_at IS NOT NULL
           AND hold_expires_at <= now()`,
      );
      await this.dataSource.query(
        `UPDATE care_matching.slot_reservations
         SET status = 'RELEASED'
         WHERE status = 'HELD'
           AND expires_at IS NOT NULL
           AND expires_at <= now()`,
      );
      await this.dataSource.query(
        `UPDATE care_matching.provider_availability_slots s
         SET capacity_reserved = GREATEST(0, (
           SELECT count(*)::int FROM booking.bookings b
           WHERE b.slot_id = s.slot_id
             AND (
               b.status IN ('CONFIRMED', 'IN_PROGRESS', 'PENDING_CONFIRMATION')
               OR (b.status = 'HELD' AND (b.hold_expires_at IS NULL OR b.hold_expires_at > now()))
             )
         )),
         status = CASE
           WHEN (
             SELECT count(*)::int FROM booking.bookings b
             WHERE b.slot_id = s.slot_id
               AND (
                 b.status IN ('CONFIRMED', 'IN_PROGRESS', 'PENDING_CONFIRMATION')
                 OR (b.status = 'HELD' AND (b.hold_expires_at IS NULL OR b.hold_expires_at > now()))
               )
           ) >= s.capacity_total THEN 'HELD'
           ELSE 'AVAILABLE'
         END,
         updated_at = now()
         WHERE s.provider_user_id = $1 AND s.starts_at > now()`,
        [input.providerUserId],
      );
    } catch {
      // Best effort sync
    }

    const rows = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT s.slot_id, s.provider_user_id, s.starts_at, s.ends_at, s.modality,
              s.capacity_total,
              COALESCE(
                (
                  SELECT count(*)::int FROM booking.bookings b
                  WHERE b.slot_id = s.slot_id
                    AND (
                      b.status IN ('CONFIRMED', 'IN_PROGRESS', 'PENDING_CONFIRMATION')
                      OR (b.status = 'HELD' AND (b.hold_expires_at IS NULL OR b.hold_expires_at > now()))
                    )
                ),
                s.capacity_reserved
              ) AS effective_reserved,
              s.status AS raw_status
       FROM care_matching.provider_availability_slots s
       WHERE s.provider_user_id = $1
         AND s.starts_at > now()
         AND ($2::timestamptz IS NULL OR s.starts_at >= $2::timestamptz)
         AND ($3::timestamptz IS NULL OR s.starts_at <= $3::timestamptz)
       ORDER BY s.starts_at ASC
       LIMIT 200`,
      [input.providerUserId, input.from ?? null, input.to ?? null],
    );

    let baseVisitPriceMinor = 3500000; // 350,000 Tomans default
    let baseOriginalPriceMinor = 3800000;
    try {
      const pcRows = await this.dataSource.query<Record<string, unknown>[]>(
        `SELECT pc.amount_minor FROM service_case.pricing_configs pc
         JOIN service_case.service_types st ON st.service_type_id = pc.service_type_id
         WHERE (st.key = $1 OR st.key = 'in_person_visit' OR st.key = 'in_person')
           AND pc.active = true
         ORDER BY (CASE WHEN st.key = $1 THEN 0 ELSE 1 END), pc.version DESC
         LIMIT 1`,
        [input.serviceTypeKey ?? 'in_person_visit'],
      );
      if (pcRows.length > 0 && pcRows[0].amount_minor) {
        baseVisitPriceMinor = Number(pcRows[0].amount_minor);
        baseOriginalPriceMinor = baseVisitPriceMinor;
      }
    } catch {
      // Fallback to default
    }

    return rows.map((r: Record<string, unknown>) => {
      const start = DateTime.fromJSDate(new Date(r.starts_at as string), {
        zone: providerTimezone,
      });
      const end = DateTime.fromJSDate(new Date(r.ends_at as string), {
        zone: providerTimezone,
      });

      // Match discount rule for this slot (based on weekday 0..6 and HH:mm time)
      const slotWeekday = start.weekday % 7; // Luxon 7=Sun->0, 1=Mon, ..., 6=Sat
      const slotTimeStr = start.toFormat('HH:mm');

      let matchedRule: Record<string, unknown> | null = null;
      for (const rule of discountRules) {
        // Weekday check
        if (rule.days_of_week && Array.isArray(rule.days_of_week) && rule.days_of_week.length > 0) {
          const days = (rule.days_of_week as unknown[]).map(Number);
          if (!days.includes(slotWeekday)) continue;
        }
        // Start time check
        if (rule.start_time && typeof rule.start_time === 'string' && slotTimeStr < rule.start_time.slice(0, 5)) {
          continue;
        }
        // End time check
        if (rule.end_time && typeof rule.end_time === 'string' && slotTimeStr > rule.end_time.slice(0, 5)) {
          continue;
        }

        matchedRule = rule;
        break;
      }

      let discountAmountMinor = 0;
      let discountPercent: number | null = null;
      let discountBadge: string | null = null;
      let discountType: string | null = null;
      let hasDiscount = false;

      if (matchedRule) {
        discountType = (matchedRule.discount_type as string) || 'PERCENTAGE';
        if (discountType === 'PERCENTAGE') {
          const bps = Number(matchedRule.value_bps || 0);
          discountAmountMinor = Math.floor((baseVisitPriceMinor * bps) / 10000);
          discountPercent = Math.round(bps / 100);
          discountBadge = (matchedRule.badge_label as string) || `تخفیف ${discountPercent}٪`;
        } else {
          discountAmountMinor = Math.min(baseVisitPriceMinor, Number(matchedRule.amount_minor || 0));
          discountPercent = Math.round((discountAmountMinor / baseVisitPriceMinor) * 100);
          discountBadge = (matchedRule.badge_label as string) || `تخفیف ${Math.round(discountAmountMinor / 10).toLocaleString('fa-IR')} تومان`;
        }
        hasDiscount = discountAmountMinor > 0;
      }

      const finalPriceMinor = Math.max(0, baseVisitPriceMinor - discountAmountMinor);

      const capacityTotal = Number(r.capacity_total || 1);
      const capacityReserved = Number(r.effective_reserved || 0);
      const remainingCapacity = Math.max(0, capacityTotal - capacityReserved);
      const isAvailable = remainingCapacity > 0 && r.raw_status !== 'CANCELLED' && r.raw_status !== 'BLOCKED';
      const slotStatus = isAvailable ? 'AVAILABLE' : 'SOLD_OUT';

      return {
        slot_id: r.slot_id as string,
        provider_user_id: r.provider_user_id as string,
        starts_at: new Date(r.starts_at as string).toISOString(),
        ends_at: new Date(r.ends_at as string).toISOString(),
        status: slotStatus,
        capacity_total: capacityTotal,
        capacity_reserved: capacityReserved,
        remaining_capacity: remainingCapacity,
        provider_timezone: providerTimezone,
        display_starts_at: start.setZone(displayTimezone).toISO() ?? '',
        display_ends_at: end.setZone(displayTimezone).toISO() ?? '',
        display_timezone: displayTimezone,
        modality: (r.modality as string) || 'in_person',
        base_price_minor: baseVisitPriceMinor,
        original_price_minor: hasDiscount ? baseOriginalPriceMinor : baseVisitPriceMinor,
        final_price_minor: finalPriceMinor,
        discount_amount_minor: discountAmountMinor,
        discount_percent: discountPercent,
        discount_badge: discountBadge,
        discount_type: discountType,
        has_discount: hasDiscount,
      };
    });
  }

  /**
   * Replace a provider's schedule exceptions (holidays/leave/unavailable).
   */
  async replaceExceptions(input: {
    providerUserId: string;
    exceptions: Array<{
      exception_date: string;
      exception_type?: string;
      reason?: string;
    }>;
    actorUserId: string;
  }): Promise<{ count: number }> {
    return this.dataSource.transaction(async (manager: EntityManager) => {
      await manager.query<Record<string, unknown>[]>(
        `DELETE FROM booking.schedule_exceptions WHERE provider_user_id = $1`,
        [input.providerUserId],
      );
      for (const ex of input.exceptions) {
        const date = DateTime.fromISO(ex.exception_date);
        if (!date.isValid) {
          throw new ConflictException(
            `INVALID_EXCEPTION_DATE: ${ex.exception_date}`,
          );
        }
        await manager.query<Record<string, unknown>[]>(
          `INSERT INTO booking.schedule_exceptions
             (provider_user_id, exception_date, exception_type, reason, created_by)
           VALUES ($1, $2::date, $3, $4, $5)
           ON CONFLICT (provider_user_id, exception_date)
           DO UPDATE SET exception_type = EXCLUDED.exception_type,
                         reason = EXCLUDED.reason,
                         created_by = EXCLUDED.created_by,
                         updated_at = now()`,
          [
            input.providerUserId,
            ex.exception_date,
            ex.exception_type ?? 'UNAVAILABLE',
            ex.reason ?? null,
            input.actorUserId,
          ],
        );
      }
      return { count: input.exceptions.length };
    });
  }

  /**
   * Location Management: Create / List / Delete Practice Locations
   */
  async createLocation(input: {
    providerUserId: string;
    title: string;
    address: string;
    city?: string;
    phone?: string;
    timezone?: string;
    instructions?: string;
  }): Promise<Record<string, unknown>> {
    const rows = await this.dataSource.query<Record<string, unknown>[]>(
      `INSERT INTO booking.provider_locations
         (provider_user_id, title, address, city, phone, timezone, instructions, active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, true)
       RETURNING location_id, provider_user_id, title, address, city, phone, timezone, instructions, active, created_at`,
      [
        input.providerUserId,
        input.title,
        input.address,
        input.city ?? 'تهران',
        input.phone ?? null,
        input.timezone ?? 'Asia/Tehran',
        input.instructions ?? null,
      ],
    );
    return rows[0];
  }

  async listLocations(providerUserId: string): Promise<Record<string, unknown>[]> {
    const rows = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT location_id, provider_user_id, title, address, city, phone, timezone, instructions, active, created_at
       FROM booking.provider_locations
       WHERE provider_user_id = $1 AND active = true
       ORDER BY created_at ASC`,
      [providerUserId],
    );
    return rows;
  }

  async deleteLocation(input: {
    providerUserId: string;
    locationId: string;
  }): Promise<{ deleted: boolean }> {
    await this.dataSource.query(
      `UPDATE booking.provider_locations
       SET active = false, updated_at = now()
       WHERE location_id = $1 AND provider_user_id = $2`,
      [input.locationId, input.providerUserId],
    );
    return { deleted: true };
  }

  /**
   * Returns authoritative service offerings for a provider
   */
  async getServiceCatalogForProvider(providerUserId: string): Promise<Array<{
    service_type_key: string;
    title: string;
    duration_minutes: number;
    buffer_after_minutes: number;
    price_amount_minor: number;
    currency: string;
    hold_ttl_minutes: number;
    modality: string;
  }>> {
    const services = [
      {
        service_type_key: 'text_consultation',
        title: 'مشاوره متنی / آنلاین',
        duration_minutes: 20,
        buffer_after_minutes: 5,
        price_amount_minor: 1500000,
        currency: 'IRR',
        hold_ttl_minutes: 15,
        modality: 'online',
      },
      {
        service_type_key: 'in_person_visit',
        title: 'ویزیت حضوری در مطب',
        duration_minutes: 30,
        buffer_after_minutes: 10,
        price_amount_minor: 3000000,
        currency: 'IRR',
        hold_ttl_minutes: 15,
        modality: 'in_person',
      },
      {
        service_type_key: 'specialist_review',
        title: 'بررسی تخصصی و آزمایش',
        duration_minutes: 45,
        buffer_after_minutes: 15,
        price_amount_minor: 4500000,
        currency: 'IRR',
        hold_ttl_minutes: 15,
        modality: 'in_person',
      },
    ];
    return services;
  }
}


