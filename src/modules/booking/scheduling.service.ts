import { ConflictException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { DateTime } from 'luxon';

import {
  DEFAULT_SLOT_GENERATION_DAYS,
  MAX_SLOT_GENERATION_DAYS,
  isEffectivePolicy,
} from './booking.constants';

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
}

/**
 * Scheduling: real bookable slots derived from weekly availability windows,
 * per-service duration/buffer/capacity and schedule exceptions.
 * Slot generation is idempotent (unique index on provider+starts_at+ends_at).
 */
@Injectable()
export class SchedulingService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  private async serviceTypeId(serviceTypeKey: string): Promise<string> {
    const rows = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT service_type_id FROM service_case.service_types
       WHERE domain = 'pharmacist_services' AND key = $1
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
  }

  /**
   * Generate future slots for a provider from their weekly windows.
   * Idempotent: existing slots are returned, not duplicated.
   */
  async generateSlots(input: {
    providerUserId: string;
    serviceTypeKey: string;
    fromDate?: string;
    days?: number;
  }): Promise<{ generated: number; slots: GeneratedSlot[] }> {
    const days = Math.min(
      MAX_SLOT_GENERATION_DAYS,
      Math.max(1, input.days ?? DEFAULT_SLOT_GENERATION_DAYS),
    );
    const policy = await this.activeSchedulingPolicy(input.serviceTypeKey);
    const durationMinutes = policy?.duration_minutes ?? null;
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
      `SELECT weekday, start_minute, end_minute
       FROM care_matching.provider_availability_windows
       WHERE provider_user_id = $1
       ORDER BY weekday, start_minute`,
      [input.providerUserId],
    );
    if (windows.length === 0) {
      throw new ConflictException(
        'AVAILABILITY_NOT_CONFIGURED: provider has no weekly windows',
      );
    }

    const exceptions = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT exception_date::text AS exception_date
       FROM booking.schedule_exceptions
       WHERE provider_user_id = $1`,
      [input.providerUserId],
    );
    const exceptionDates = new Set<string>(
      exceptions.map((r: { exception_date: string }) => r.exception_date),
    );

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
      const weekday = day.weekday % 7; // luxon: Mon=1..Sun=7 -> JS 0..6 (Sun=0)
      const dayWindows = windows.filter(
        (w: { weekday: number }) => Number(w.weekday) === weekday,
      );
      for (const w of dayWindows) {
        const windowStart = day
          .startOf('day')
          .plus({ minutes: Number(w.start_minute) });
        const windowEnd = day
          .startOf('day')
          .plus({ minutes: Number(w.end_minute) });
        if (durationMinutes === null) {
          // No approved duration policy: a single slot per window is NOT
          // generated — duration is a business decision, never guessed.
          throw new ConflictException(
            'SCHEDULING_POLICY_NOT_APPROVED: duration_minutes is not configured for this service',
          );
        }
        const step = durationMinutes + bufferBefore + bufferAfter;
        let cursor = windowStart;
        while (cursor.plus({ minutes: durationMinutes }) <= windowEnd) {
          const slotStart = cursor;
          const slotEnd = cursor.plus({ minutes: durationMinutes });
          if (slotStart > now) {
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

  /** Real bookable availability for a provider (remaining capacity > 0). */
  async listAvailability(input: {
    providerUserId: string;
    serviceTypeKey: string;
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

    const rows = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT slot_id, provider_user_id, starts_at, ends_at, status,
              capacity_total, capacity_reserved
       FROM care_matching.provider_availability_slots
       WHERE provider_user_id = $1
         AND status = 'AVAILABLE'
         AND capacity_reserved < capacity_total
         AND starts_at > now()
         AND ($2::timestamptz IS NULL OR starts_at >= $2::timestamptz)
         AND ($3::timestamptz IS NULL OR starts_at <= $3::timestamptz)
       ORDER BY starts_at ASC
       LIMIT 200`,
      [input.providerUserId, input.from ?? null, input.to ?? null],
    );

    return rows.map((r: Record<string, unknown>) => {
      const start = DateTime.fromJSDate(new Date(r.starts_at as string), {
        zone: providerTimezone,
      });
      const end = DateTime.fromJSDate(new Date(r.ends_at as string), {
        zone: providerTimezone,
      });
      return {
        slot_id: r.slot_id as string,
        provider_user_id: r.provider_user_id as string,
        starts_at: new Date(r.starts_at as string).toISOString(),
        ends_at: new Date(r.ends_at as string).toISOString(),
        status: r.status as string,
        capacity_total: Number(r.capacity_total),
        capacity_reserved: Number(r.capacity_reserved),
        remaining_capacity:
          Number(r.capacity_total) - Number(r.capacity_reserved),
        provider_timezone: providerTimezone,
        display_starts_at: start.setZone(displayTimezone).toISO() ?? '',
        display_ends_at: end.setZone(displayTimezone).toISO() ?? '',
        display_timezone: displayTimezone,
      };
    });
  }

  /** Replace a provider's schedule exceptions (holidays/leave/unavailable). */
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
}
