import {
  BadRequestException,
  Injectable,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DateTime } from 'luxon';
import { DataSource, In, Repository } from 'typeorm';

import { MedicationInventory } from '../../../entities/medication/medication-inventory.entity';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';
import { ReminderOccurrence } from '../../../entities/reminder/reminder-occurrence.entity';
import { ReminderOccurrenceStatus } from '../../reminder-core/enums/reminder-occurrence-status.enum';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { BOOKING_OPS_SERVICE } from '../../booking/booking.constants';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import type {
  CalendarDayRow,
  CalendarMonthResult,
} from '../dto/calendar-month-response.dto';

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const DEFAULT_TIMEZONE = 'Asia/Tehran';

/**
 * Calendar month read — `GET /calendar/month`.
 *
 * Contract: `YARA-control-center` → `contracts/api/API-002-calendar.md`
 * (V1.8.0, DRAFT, verified against YARA_BACKEND main `0e7cfe4`).
 *
 * Reuses the verified calculations of existing endpoints without changing
 * them (additive rule, TASK-BE-003 §3):
 * - streak: identical rule and value as `GET /reminders/streak`
 *   (`reminderOccurrence.service.ts` : 223–314; a successful day has
 *   total>0, completed>0, missed=0, skipped=0; the current streak ends
 *   YESTERDAY patient-local; longestStreak = max(longest, current)).
 * - report days: identical aggregation as `GET /reminders/performance`
 *   (`reminderOccurrence.service.ts` : 146–220): occurrences filtered on
 *   `due_at`, bucketed by the patient-local date of `due_at`;
 *   completionRate = completed/total*100 (0 when total=0).
 * - runout days: the STORED `medication_inventory.depletion_estimated_at`
 *   of the subject's patient medications, returned as stored (no recompute
 *   at read time; the value is maintained by `MedicationDepletionService`),
 *   regardless of `refill_in_progress` (owner decision c), with the
 *   per-day `refill_in_progress` map in the response.
 * - appointment days: computed here by this endpoint's own month-bounded
 *   query in the patient timezone (owner decision e). Visibility follows
 *   the `GET /booking/mine` rule (`booking.service.ts` : 2377–2380):
 *   `patient_user_id = subject OR created_by_user_id = actor OR
 *   payer_user_id = actor`. For a self-patient the subject equals the
 *   actor, so the predicate is exactly the /booking/mine rule; for a
 *   caregiver-managed subject it adds the subject patient's own bookings.
 *   No status filter (PENDING DISCOVERY item 1 of API-002 §7: same set
 *   as /booking/mine). Inside the booking ops RLS context, mirroring
 *   `BookingService.withBookingOps`.
 */
@Injectable()
export class CalendarMonthService {
  constructor(
    @InjectRepository(ReminderOccurrence)
    private readonly occurrenceRepo: Repository<ReminderOccurrence>,
    @InjectRepository(PatientMedication)
    private readonly patientMedicationRepo: Repository<PatientMedication>,
    @InjectRepository(MedicationInventory)
    private readonly inventoryRepo: Repository<MedicationInventory>,
    private readonly patientAccess: PatientAccessService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  async getMonthForActor(
    actor: AuthenticatedUser,
    month: string,
    requestedPatientId?: string,
  ): Promise<CalendarMonthResult> {
    // Owner decisions a+b: caregiver access requires BOTH permissions.
    // Each resolve call re-checks the relationship and asserts its
    // permission (`patientAccess.service.ts` : 70–160, : 196–204).
    const patient = await this.patientAccess.resolvePatientForActor(
      actor,
      requestedPatientId,
      CaregiverPermission.MANAGE_REMINDERS,
    );
    await this.patientAccess.resolvePatientForActor(
      actor,
      requestedPatientId,
      CaregiverPermission.VIEW_MEDICATIONS,
    );

    if (!MONTH_PATTERN.test(month)) {
      throw new BadRequestException('month must use strict YYYY-MM format');
    }

    // patients.timezone defaults to 'Asia/Tehran'
    // (`patient.entity.ts` : 54–55); empty → fallback (API-002 §3.1).
    // A stored but invalid zone would break every Luxon conversion, so the
    // fallback also covers invalid values (defensive; reminders assume
    // valid zones are stored).
    const requestedZone = patient.timezone || DEFAULT_TIMEZONE;
    const timezone = DateTime.utc().setZone(requestedZone).isValid
      ? requestedZone
      : DEFAULT_TIMEZONE;

    const monthStart = DateTime.fromFormat(month, 'yyyy-MM', {
      zone: timezone,
    }).startOf('month');
    if (!monthStart.isValid) {
      throw new BadRequestException('month must use strict YYYY-MM format');
    }
    const monthEnd = monthStart.endOf('month');
    const monthKey = monthStart.toISODate()!.slice(0, 7);
    const from = monthStart.toUTC().toJSDate();
    const to = monthEnd.toUTC().toJSDate();

    const [refillRunout, streakDays, report, appointmentDays] =
      await Promise.all([
        this.getRunoutMarkers(patient.patient_id, timezone, monthStart.toISODate()!, monthEnd.toISODate()!),
        this.getStreak(patient.patient_id, timezone),
        this.getMonthReport(patient.patient_id, timezone, from, to),
        this.getAppointmentDays(patient, actor.user_id, timezone, from, to),
      ]);

    return {
      month: monthKey,
      timezone,
      refill_runout_days: refillRunout.days,
      refill_in_progress: refillRunout.inProgress,
      streak_days: streakDays,
      appointment_days: appointmentDays,
      report,
    };
  }

  /**
   * Stored `depletion_estimated_at` dates of the subject's inventories,
   * clipped to the month (patient-local dates), plus the per-day
   * `refill_in_progress` map (any contributing row true → day true).
   */
  private async getRunoutMarkers(
    patientId: string,
    timezone: string,
    monthStartDate: string,
    monthEndDate: string,
  ): Promise<{ days: string[]; inProgress: Record<string, boolean> }> {
    const patientMedications = await this.patientMedicationRepo.find({
      where: { patient_id: patientId },
      select: ['patient_medication_id'],
    });
    const days: string[] = [];
    const inProgress: Record<string, boolean> = {};
    if (patientMedications.length === 0) {
      return { days, inProgress };
    }

    const inventories = await this.inventoryRepo.find({
      where: {
        patient_medication_id: In(
          patientMedications.map((pm) => pm.patient_medication_id),
        ),
      },
    });

    for (const inventory of inventories) {
      // Read as stored (decision c): NULL never marks a day.
      if (!inventory.depletion_estimated_at) continue;
      const dayKey =
        DateTime.fromJSDate(inventory.depletion_estimated_at, {
          zone: timezone,
        }).toISODate();
      if (!dayKey) continue;
      // Patient-local dates only, within the requested month.
      if (dayKey < monthStartDate || dayKey > monthEndDate) continue;
      if (!(dayKey in inProgress)) {
        inProgress[dayKey] = false;
        days.push(dayKey);
      }
      if (inventory.refill_in_progress) inProgress[dayKey] = true;
    }

    days.sort();
    return { days, inProgress };
  }

  /**
   * Identical rule and value as `GET /reminders/streak`
   * (`reminderOccurrence.service.ts` : 223–314).
   */
  private async getStreak(
    patientId: string,
    timezone: string,
  ): Promise<{ currentStreak: number; longestStreak: number }> {
    const todayLocal = DateTime.now().setZone(timezone).startOf('day');
    const today = todayLocal.toUTC().toJSDate();
    const isSuccessfulDay = (day: {
      completed: number;
      missed: number;
      skipped: number;
      total: number;
    }) =>
      day.total > 0 &&
      day.completed > 0 &&
      day.missed === 0 &&
      day.skipped === 0;
    const previousDayKey = (dayKey: string) =>
      DateTime.fromISO(dayKey, { zone: timezone })
        .minus({ days: 1 })
        .toISODate();

    const pastOccurrences = await this.occurrenceRepo
      .createQueryBuilder('o')
      .where('o.patient_id = :patientId', { patientId })
      .andWhere('o.due_at < :today', { today })
      .orderBy('o.due_at', 'DESC')
      .getMany();

    const dailyStatus = pastOccurrences.reduce(
      (acc, curr) => {
        const dateKey =
          DateTime.fromJSDate(curr.due_at, { zone: timezone }).toISODate() ??
          curr.due_at.toISOString().split('T')[0];
        if (!acc[dateKey]) {
          acc[dateKey] = { completed: 0, missed: 0, skipped: 0, total: 0 };
        }
        acc[dateKey].total++;
        if (curr.status === ReminderOccurrenceStatus.COMPLETED)
          acc[dateKey].completed++;
        if (curr.status === ReminderOccurrenceStatus.MISSED)
          acc[dateKey].missed++;
        if (curr.status === ReminderOccurrenceStatus.SKIPPED)
          acc[dateKey].skipped++;
        return acc;
      },
      {} as Record<
        string,
        { completed: number; missed: number; skipped: number; total: number }
      >,
    );

    const sortedDates = Object.keys(dailyStatus).sort((a, b) =>
      b.localeCompare(a),
    );

    // Current streak: consecutive patient-local calendar days ending yesterday.
    let currentStreak = 0;
    let expectedDay = todayLocal.minus({ days: 1 }).toISODate();
    for (const date of sortedDates) {
      if (date !== expectedDay || !isSuccessfulDay(dailyStatus[date])) break;
      currentStreak++;
      expectedDay = previousDayKey(date);
    }

    // Longest streak: consecutive successful calendar days anywhere in history.
    let longestStreak = 0;
    let running = 0;
    let previousDate: string | null = null;
    for (const date of sortedDates.slice().reverse()) {
      if (
        isSuccessfulDay(dailyStatus[date]) &&
        (previousDate === null || previousDayKey(date) === previousDate)
      ) {
        running++;
      } else {
        running = isSuccessfulDay(dailyStatus[date]) ? 1 : 0;
      }
      longestStreak = Math.max(longestStreak, running);
      previousDate = date;
    }

    return {
      currentStreak,
      longestStreak: Math.max(longestStreak, currentStreak),
    };
  }

  /**
   * Identical aggregation as `GET /reminders/performance` for a fixed
   * month window (`reminderOccurrence.service.ts` : 146–220): occurrences
   * filtered on `due_at`, bucketed by the patient-local date of `due_at`.
   */
  private async getMonthReport(
    patientId: string,
    timezone: string,
    from: Date,
    to: Date,
  ): Promise<CalendarMonthResult['report']> {
    const occurrences = await this.occurrenceRepo
      .createQueryBuilder('o')
      .where('o.patient_id = :patientId', { patientId })
      .andWhere('o.due_at >= :from', { from })
      .andWhere('o.due_at <= :to', { to })
      .getMany();

    const summary = occurrences.reduce(
      (acc, curr) => {
        const dateKey =
          DateTime.fromJSDate(curr.due_at, { zone: timezone }).toISODate() ??
          curr.due_at.toISOString().split('T')[0];
        if (!acc[dateKey]) {
          acc[dateKey] = {
            date: dateKey,
            total: 0,
            completed: 0,
            skipped: 0,
            missed: 0,
            pending: 0,
          };
        }
        acc[dateKey].total++;
        if (curr.status === ReminderOccurrenceStatus.COMPLETED)
          acc[dateKey].completed++;
        else if (curr.status === ReminderOccurrenceStatus.SKIPPED)
          acc[dateKey].skipped++;
        else if (curr.status === ReminderOccurrenceStatus.MISSED)
          acc[dateKey].missed++;
        else acc[dateKey].pending++;
        return acc;
      },
      {} as Record<string, Omit<CalendarDayRow, 'completionRate'>>,
    );

    const days: CalendarDayRow[] = Object.values(summary)
      .map((item) => ({
        ...item,
        completionRate:
          item.total > 0 ? (item.completed / item.total) * 100 : 0,
      }))
      .sort((a, b) => a.date.localeCompare(b.date));

    const totals = days.reduce(
      (sum, day) => ({
        total: sum.total + day.total,
        completed: sum.completed + day.completed,
        skipped: sum.skipped + day.skipped,
        missed: sum.missed + day.missed,
        pending: sum.pending + day.pending,
      }),
      { total: 0, completed: 0, skipped: 0, missed: 0, pending: 0 },
    );

    return {
      days,
      totals: {
        ...totals,
        // Owner decision d: month-level rate with the same formula as the
        // per-day rate (0 when the month has no occurrences).
        completionRate:
          totals.total > 0 ? (totals.completed / totals.total) * 100 : 0,
      },
    };
  }

  /**
   * Owner decision e: this endpoint's own month-bounded query in the
   * patient timezone. Visibility follows the `GET /booking/mine` rule
   * (`booking.service.ts` : 2377–2380) with the subject patient as the
   * patient column (self-patient → exactly /booking/mine). Bookings
   * without a slot start cannot mark a day. No status filter (API-002 §7
   * item 1). Runs inside the booking ops RLS context like every
   * `BookingService` read.
   */
  private async getAppointmentDays(
    patient: { user_id: string | null },
    actorUserId: string,
    timezone: string,
    from: Date,
    to: Date,
  ): Promise<string[]> {
    // A patient row without a user account cannot own bookings
    // (booking.bookings.patient_user_id references users).
    if (!patient.user_id) return [];

    return this.dataSource.transaction(async (manager) => {
      await manager.query(`SELECT set_config('app.rls_service', $1, true)`, [
        BOOKING_OPS_SERVICE,
      ]);
      const rows = await manager.query<Array<{ day: string }>>(
        `SELECT DISTINCT (s.starts_at AT TIME ZONE $3::text)::date::text AS day
         FROM booking.bookings b
         JOIN care_matching.provider_availability_slots s ON s.slot_id = b.slot_id
         WHERE (b.patient_user_id = $1::uuid
            OR b.created_by_user_id = $2::uuid
            OR b.payer_user_id = $2::uuid)
           AND s.starts_at >= $4::timestamptz
           AND s.starts_at <= $5::timestamptz
         ORDER BY day ASC`,
        [patient.user_id, actorUserId, timezone, from, to],
      );
      return rows.map((row) => row.day);
    });
  }
}
