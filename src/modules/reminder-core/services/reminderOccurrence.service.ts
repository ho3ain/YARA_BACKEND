import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { DateTime } from 'luxon';
import { DataSource, EntityManager, In, MoreThan, Repository } from 'typeorm';
import { ReminderOccurrence } from '../../../entities/reminder/reminder-occurrence.entity';
import { Reminder } from '../../../entities/reminder/reminder.entity';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { ReminderOccurrenceStatus } from '../enums/reminder-occurrence-status.enum';
import { ReminderStatus } from '../enums/reminder-status.enum';
import { ReminderScheduleUtil } from '../utils/reminderSchedule.util';

@Injectable()
export class ReminderOccurrenceService {
  private readonly logger = new Logger(ReminderOccurrenceService.name);

  constructor(
    @InjectRepository(ReminderOccurrence)
    private readonly occurrenceRepo: Repository<ReminderOccurrence>,
    @InjectRepository(Reminder)
    private readonly reminderRepo: Repository<Reminder>,
    private readonly patientAccess: PatientAccessService,
    private readonly dataSource: DataSource,
  ) {}

  async generateRange(
    reminder: Reminder,
    from: Date,
    to: Date,
    manager?: EntityManager,
  ) {
    if (!reminder.patient_id || reminder.status !== ReminderStatus.ACTIVE) {
      return 0;
    }
    const dueTimes = ReminderScheduleUtil.generateOccurrences(
      reminder.schedule_config,
      reminder.timezone || 'Asia/Tehran',
      from,
      to,
    );
    if (!dueTimes.length) return 0;

    const repository =
      manager?.getRepository(ReminderOccurrence) ?? this.occurrenceRepo;
    const result = await repository
      .createQueryBuilder()
      .insert()
      .into(ReminderOccurrence)
      .values(
        dueTimes.map((due_at) => ({
          reminder_id: reminder.reminder_id,
          patient_id: reminder.patient_id as string,
          due_at,
          status: ReminderOccurrenceStatus.DUE,
        })),
      )
      .orIgnore()
      .execute();
    return result.identifiers.length;
  }

  async generatePatientRange(patientId: string, from: Date, to: Date) {
    const reminders = await this.reminderRepo.find({
      where: { patient_id: patientId, status: ReminderStatus.ACTIVE },
    });
    let created = 0;
    for (const reminder of reminders) {
      created += await this.generateRange(reminder, from, to);
    }
    return created;
  }

  async updateOccurrenceForActor(
    actor: AuthenticatedUser,
    occurrenceId: string,
    dto: { override_time?: string; override_dose?: string; note?: string },
  ) {
    const occurrence = await this.occurrenceRepo.findOne({
      where: { occurrence_id: occurrenceId },
      relations: ['reminder'],
    });

    if (!occurrence) throw new NotFoundException('Occurrence not found');

    await this.patientAccess.resolvePatientForActor(
      actor,
      occurrence.patient_id,
      CaregiverPermission.MANAGE_REMINDERS,
    );

    // Client Wins ONLY IF state is still pending/due.
    if (
      occurrence.status !== ReminderOccurrenceStatus.DUE &&
      occurrence.status !== ('pending' as ReminderOccurrenceStatus)
    ) {
      throw new ConflictException(
        'Cannot update occurrence: it is already ' + occurrence.status,
      );
    }

    const changes: Partial<
      Pick<ReminderOccurrence, 'override_time' | 'override_dose' | 'note'>
    > = {};
    if (dto.override_time !== undefined) {
      changes.override_time = dto.override_time
        ? new Date(dto.override_time)
        : null;
    }
    if (dto.override_dose !== undefined)
      changes.override_dose = dto.override_dose || null;
    if (dto.note !== undefined) changes.note = dto.note || null;
    if (Object.keys(changes).length === 0) return occurrence;

    // A terminal action may commit after the initial read. Never save a stale
    // entity over it: update only while the occurrence is still actionable.
    const updated = await this.occurrenceRepo.update(
      {
        occurrence_id: occurrenceId,
        patient_id: occurrence.patient_id,
        status: In([
          ReminderOccurrenceStatus.DUE,
          'pending' as ReminderOccurrenceStatus,
        ]),
      },
      changes,
    );
    if (!updated.affected)
      throw new ConflictException(
        'Cannot update occurrence: its state changed',
      );
    const fresh = await this.occurrenceRepo.findOne({
      where: { occurrence_id: occurrenceId },
      relations: ['reminder'],
    });
    if (!fresh) throw new NotFoundException('Occurrence not found');
    return fresh;
  }

  async getPerformanceForActor(
    actor: AuthenticatedUser,
    requestedPatientId?: string,
    from?: string,
    to?: string,
  ) {
    const patient = await this.patientAccess.resolvePatientForActor(
      actor,
      requestedPatientId,
      CaregiverPermission.MANAGE_REMINDERS,
    );

    const timezone = patient.timezone || 'Asia/Tehran';

    const qb = this.occurrenceRepo
      .createQueryBuilder('o')
      .where('o.patient_id = :patientId', { patientId: patient.patient_id });

    if (from) {
      qb.andWhere('o.due_at >= :from', { from: new Date(from) });
    }
    if (to) {
      qb.andWhere('o.due_at <= :to', { to: new Date(to) });
    }

    const occurrences = await qb.getMany();

    const summary = occurrences.reduce(
      (acc, curr) => {
        // Bucket by the patient's local day, matching Today's `day_key` and
        // progress aggregation; a UTC date shifts late-evening doses to the
        // previous day for east-of-UTC subjects.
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
      {} as Record<
        string,
        {
          date: string;
          total: number;
          completed: number;
          skipped: number;
          missed: number;
          pending: number;
        }
      >,
    );

    return Object.values(summary)
      .map((item) => ({
        ...item,
        completionRate:
          item.total > 0 ? (item.completed / item.total) * 100 : 0,
      }))
      .sort((a, b) => a.date.localeCompare(b.date));
  }

  async getStreakForActor(
    actor: AuthenticatedUser,
    requestedPatientId?: string,
  ) {
    const patient = await this.patientAccess.resolvePatientForActor(
      actor,
      requestedPatientId,
      CaregiverPermission.MANAGE_REMINDERS,
    );

    const timezone = patient.timezone || 'Asia/Tehran';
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
      .where('o.patient_id = :patientId', { patientId: patient.patient_id })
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
   * Hydrate presentation-only medication details for Today/history responses.
   * The reminder row carries only `entity_id = plan_id` and dose metadata; the
   * user-recorded name and chosen appearance live on `patient_medications`.
   * Without this join the mobile Today card falls back to a placeholder name
   * and loses the custom icon/color on both pending and completed rows.
   *
   * Both stored entity types are covered ('medication_plan' is the canonical
   * plan bridge, 'medication' appears on legacy rows), and a legacy
   * `entity_id` that already IS a patient_medication_id resolves through the
   * patient_medication side of the join. A database that has not applied the
   * appearance migration yet must still hydrate the name: the full query is
   * retried without the appearance columns, and any remaining failure is
   * logged instead of being silently swallowed.
   */
  private async attachMedicationPresentation<T extends ReminderOccurrence>(
    occurrences: T[],
  ): Promise<T[]> {
    const UUID_PATTERN =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const isMedicationOccurrence = (o: ReminderOccurrence): boolean =>
      o.reminder?.entity_type === 'medication_plan' ||
      o.reminder?.entity_type === 'medication';
    const patientMedicationIdOf = (
      o: ReminderOccurrence,
    ): string | undefined => {
      const reminder = o.reminder as
        | {
            metadata?: { patient_medication_id?: unknown } | null;
            entity?: {
              patient_medication_id?: unknown;
              patient_medication?: { patient_medication_id?: unknown };
            };
          }
        | undefined;
      const candidates = [
        reminder?.metadata?.patient_medication_id,
        reminder?.entity?.patient_medication_id,
        reminder?.entity?.patient_medication?.patient_medication_id,
      ];
      for (const candidate of candidates) {
        if (typeof candidate === 'string' && UUID_PATTERN.test(candidate)) {
          return candidate;
        }
      }
      return undefined;
    };

    const ids = new Set<string>();
    for (const occurrence of occurrences) {
      if (!isMedicationOccurrence(occurrence)) continue;
      const entityId = occurrence.reminder?.entity_id;
      if (typeof entityId === 'string' && UUID_PATTERN.test(entityId)) {
        ids.add(entityId);
      }
      const pmId = patientMedicationIdOf(occurrence);
      if (pmId) ids.add(pmId);
    }
    if (ids.size === 0) return occurrences;
    const idArray = [...ids];

    const fullQuery = `SELECT p.plan_id, p.patient_medication_id,
                pm.custom_name, pm.appearance_icon, pm.appearance_color,
                m.name AS medication_name, m.generic_name, m.dosage_form
           FROM medication.medication_plans p
           JOIN medication.patient_medications pm
             ON pm.patient_medication_id = p.patient_medication_id
           LEFT JOIN medication.medications m
             ON m.medication_id = pm.medication_id
          WHERE p.plan_id = ANY($1::uuid[])
             OR p.patient_medication_id = ANY($1::uuid[])`;
    const basicQuery = `SELECT p.plan_id, p.patient_medication_id,
                pm.custom_name,
                m.name AS medication_name, m.generic_name, m.dosage_form
           FROM medication.medication_plans p
           JOIN medication.patient_medications pm
             ON pm.patient_medication_id = p.patient_medication_id
           LEFT JOIN medication.medications m
             ON m.medication_id = pm.medication_id
          WHERE p.plan_id = ANY($1::uuid[])
             OR p.patient_medication_id = ANY($1::uuid[])`;

    let rows: Record<string, unknown>[];
    try {
      rows = (await this.dataSource.query(fullQuery, [idArray])) as Record<
        string,
        unknown
      >[];
    } catch (error) {
      this.logger.warn(
        `Medication presentation hydration failed, retrying without appearance columns: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      try {
        rows = (await this.dataSource.query(basicQuery, [idArray])) as Record<
          string,
          unknown
        >[];
      } catch (retryError) {
        this.logger.warn(
          `Medication presentation hydration unavailable: ${
            retryError instanceof Error ? retryError.message : String(retryError)
          }`,
        );
        return occurrences;
      }
    }

    if (!rows.length) return occurrences;
    const byPlan = new Map(rows.map((row) => [String(row.plan_id), row]));
    const byPatientMedication = new Map(
      rows.map((row) => [String(row.patient_medication_id), row]),
    );

    for (const occurrence of occurrences) {
      if (!isMedicationOccurrence(occurrence)) continue;
      const entityId = occurrence.reminder?.entity_id;
      const row =
        (typeof entityId === 'string' ? byPlan.get(entityId) : undefined) ??
        byPatientMedication.get(patientMedicationIdOf(occurrence) ?? '') ??
        (typeof entityId === 'string'
          ? byPatientMedication.get(entityId)
          : undefined);
      if (!row) continue;
      const customName = row.custom_name ? String(row.custom_name) : null;
      const catalogName = row.medication_name
        ? String(row.medication_name)
        : null;
      const genericName = row.generic_name ? String(row.generic_name) : null;
      const appearanceIcon = row.appearance_icon
        ? String(row.appearance_icon)
        : null;
      const appearanceColor = row.appearance_color
        ? String(row.appearance_color)
        : null;
      const dosageForm = row.dosage_form ? String(row.dosage_form) : null;
      const patientMedication = {
        ...((occurrence.reminder as { patient_medication?: object })
          ?.patient_medication ?? {}),
        ...((occurrence.reminder as unknown as {
          entity?: { patient_medication?: object };
        })?.entity?.patient_medication ?? {}),
        patient_medication_id: String(row.patient_medication_id),
        custom_name: customName,
        appearance_icon: appearanceIcon,
        appearance_color: appearanceColor,
      };
      occurrence.reminder = {
        ...occurrence.reminder,
        metadata: {
          ...(occurrence.reminder?.metadata ?? {}),
          ...(customName || catalogName
            ? { medication_name: customName || catalogName }
            : {}),
          patient_medication_id: String(row.patient_medication_id),
          ...(appearanceIcon ? { appearance_icon: appearanceIcon } : {}),
          ...(appearanceColor ? { appearance_color: appearanceColor } : {}),
          ...(dosageForm ? { dosage_form: dosageForm } : {}),
        },
        patient_medication: patientMedication,
        entity: {
          ...((occurrence.reminder as unknown as { entity?: object })
            ?.entity ?? {}),
          ...(customName ? { custom_name: customName } : {}),
          ...(appearanceIcon ? { appearance_icon: appearanceIcon } : {}),
          ...(appearanceColor ? { appearance_color: appearanceColor } : {}),
          patient_medication: patientMedication,
          ...(catalogName
            ? {
                medication: {
                  name: catalogName,
                  generic_name: genericName,
                  dosage_form: dosageForm,
                },
              }
            : {}),
        },
      } as Reminder;
    }
    return occurrences;
  }

  async getTodayForActor(
    actor: AuthenticatedUser,
    requestedPatientId?: string,
    date?: string,
  ) {
    const patient = await this.patientAccess.resolvePatientForActor(
      actor,
      requestedPatientId,
      CaregiverPermission.MANAGE_REMINDERS,
    );
    const day = date
      ? DateTime.fromISO(date, { zone: patient.timezone })
      : DateTime.now().setZone(patient.timezone);
    const from = day.startOf('day').toUTC().toJSDate();
    const to = day.endOf('day').toUTC().toJSDate();
    await this.generatePatientRange(patient.patient_id, from, to);

    // Rescheduled occurrences carry a shifted `override_time` while `due_at`
    // stays at the original slot; selecting by the effective time keeps them
    // on the day the patient actually expects to see them.
    const occurrences = await this.occurrenceRepo
      .createQueryBuilder('o')
      .leftJoinAndSelect('o.reminder', 'reminder')
      .where('o.patient_id = :patientId', { patientId: patient.patient_id })
      .andWhere('COALESCE(o.override_time, o.due_at) BETWEEN :from AND :to', {
        from,
        to,
      })
      .orderBy('COALESCE(o.override_time, o.due_at)', 'ASC')
      .getMany();
    return this.attachMedicationPresentation(occurrences);
  }

  async getHistoryForActor(
    actor: AuthenticatedUser,
    requestedPatientId: string | undefined,
    from: Date,
    to: Date,
  ) {
    const patient = await this.patientAccess.resolvePatientForActor(
      actor,
      requestedPatientId,
      CaregiverPermission.MANAGE_REMINDERS,
    );

    // We should make sure occurrences for this range are generated if it's future
    await this.generatePatientRange(patient.patient_id, from, to);

    // Rescheduled occurrences carry a shifted `override_time` while `due_at`
    // stays at the original slot; selecting by the effective time keeps them
    // on the day the patient actually expects to see them.
    const occurrences = await this.occurrenceRepo
      .createQueryBuilder('o')
      .leftJoinAndSelect('o.reminder', 'reminder')
      .where('o.patient_id = :patientId', { patientId: patient.patient_id })
      .andWhere('COALESCE(o.override_time, o.due_at) BETWEEN :from AND :to', {
        from,
        to,
      })
      .orderBy('COALESCE(o.override_time, o.due_at)', 'ASC')
      .getMany();
    return this.attachMedicationPresentation(occurrences);
  }

  async applyAction(
    actor: AuthenticatedUser,
    occurrenceId: string,
    targetStatus: ReminderOccurrenceStatus,
    reason?: string,
  ) {
    const occurrence = await this.occurrenceRepo.findOne({
      where: { occurrence_id: occurrenceId },
      relations: ['reminder'],
    });
    if (!occurrence)
      throw new NotFoundException('Reminder occurrence not found');
    await this.patientAccess.resolvePatientForActor(
      actor,
      occurrence.patient_id,
      CaregiverPermission.MANAGE_REMINDERS,
    );

    if (occurrence.status === targetStatus) return occurrence;
    if (
      occurrence.status !== ReminderOccurrenceStatus.DUE &&
      occurrence.status !== ('pending' as ReminderOccurrenceStatus)
    ) {
      throw new ConflictException(
        'Cannot apply action: occurrence is already ' + occurrence.status,
      );
    }
    if (
      ![
        ReminderOccurrenceStatus.COMPLETED,
        ReminderOccurrenceStatus.SKIPPED,
        ReminderOccurrenceStatus.MISSED,
      ].includes(targetStatus)
    ) {
      throw new ConflictException('Invalid reminder occurrence action');
    }

    // Compare-and-set prevents two different actions from both winning after
    // they read the same due state. The patient is included in the predicate.
    const updated = await this.occurrenceRepo.update(
      {
        occurrence_id: occurrenceId,
        patient_id: occurrence.patient_id,
        status: In([
          ReminderOccurrenceStatus.DUE,
          'pending' as ReminderOccurrenceStatus,
        ]),
      },
      {
        status: targetStatus,
        actioned_at: new Date(),
        actioned_by_user_id: actor.user_id,
        action_reason: reason ?? null,
        claim_token: null,
        claimed_at: null,
      },
    );
    const fresh = await this.occurrenceRepo.findOne({
      where: { occurrence_id: occurrenceId },
      relations: ['reminder'],
    });
    if (!fresh) throw new NotFoundException('Reminder occurrence not found');
    if (!updated.affected && fresh.status !== targetStatus) {
      throw new ConflictException(
        'Cannot apply action: occurrence is already ' + fresh.status,
      );
    }
    if (targetStatus === ReminderOccurrenceStatus.COMPLETED) {
      await this.handleMedicationCompletionEffects(
        fresh,
        actor.user_id,
        reason,
      );
    }
    return fresh;
  }

  private async handleMedicationCompletionEffects(
    occurrence: ReminderOccurrence,
    actorUserId: string,
    reason?: string,
  ): Promise<void> {
    try {
      // 1. Cancel / Dismiss any pending scheduled notifications for this occurrence
      await this.dataSource
        .query(
          `UPDATE notification.notifications
           SET status = 'CANCELLED', updated_at = NOW()
           WHERE reminder_occurrence_id = $1 AND status = 'PENDING'`,
          [occurrence.occurrence_id],
        )
        .catch(() => undefined);

      // 2. If it is a medication plan reminder, deduct inventory and log intake
      const reminder = occurrence.reminder;
      if (!reminder) return;

      const isMedication =
        reminder.entity_type === 'medication_plan' ||
        reminder.entity_type === 'medication';

      if (!isMedication) return;

      const planId = reminder.entity_id;
      let patientMedicationId: string | null =
        (reminder.metadata?.patient_medication_id as string | undefined) ??
        null;

      if (!patientMedicationId && planId) {
        const planRows: Record<string, unknown>[] = (await this.dataSource
          .query(
            `SELECT patient_medication_id FROM medication.medication_plans WHERE plan_id = $1 LIMIT 1`,
            [planId],
          )
          .catch(() => [])) as Record<string, unknown>[];
        if (planRows.length > 0 && String(planRows[0].patient_medication_id)) {
          patientMedicationId = String(planRows[0].patient_medication_id);
        }
      }

      if (!patientMedicationId) return;

      const doseAmount = occurrence.override_dose
        ? parseFloat(occurrence.override_dose) || 1
        : 1;

      // Deduct inventory
      const invRows: Record<string, unknown>[] = (await this.dataSource
        .query(
          `SELECT inventory_id, remaining_count
           FROM medication.medication_inventory
           WHERE patient_medication_id = $1
           LIMIT 1`,
          [patientMedicationId],
        )
        .catch(() => [])) as Record<string, unknown>[];

      if (invRows.length > 0) {
        const inv = invRows[0];
        const newRemaining = Math.max(
          0,
          Number(inv.remaining_count) - doseAmount,
        );
        const actualDelta = newRemaining - Number(inv.remaining_count);

        await this.dataSource
          .query(
            `UPDATE medication.medication_inventory
             SET remaining_count = $1, last_taken_at = $2, updated_at = NOW()
             WHERE inventory_id = $3`,
            [newRemaining, new Date(), String(inv.inventory_id)],
          )
          .catch(() => undefined);

        if (actualDelta < 0) {
          await this.dataSource
            .query(
              `INSERT INTO medication.medication_inventory_events
               (inventory_id, patient_medication_id, client_event_id, event_type, quantity_delta, resulting_remaining_count, note, created_by_user_id, created_at)
               VALUES ($1, $2, $3, 'CONSUMPTION', $4, $5, $6, $7, NOW())
               ON CONFLICT DO NOTHING`,
              [
                String(inv.inventory_id),
                patientMedicationId,
                `occurrence:${occurrence.occurrence_id}`,
                actualDelta,
                newRemaining,
                reason ?? 'ثبت مصرف یادآور',
                actorUserId,
              ],
            )
            .catch(() => undefined);
        }
      }

      // Persist the operational intake log AND update the canonical adherence
      // projection. Without this bridge, Today's completion only changes
      // reminder_occurrences / inventory, while Progress (which reads
      // medication_adherence) and reconciliation (which reads intake logs)
      // still treat the dose as pending or eventually MISSED.
      const expectedRows: Record<string, unknown>[] = (await this.dataSource
        .query(
          `SELECT adherence_id, expected_at
             FROM medication.medication_adherence
            WHERE patient_medication_id = $1
              AND ($2::uuid IS NULL OR medication_plan_id = $2::uuid)
              AND expected_at BETWEEN ($3::timestamptz - INTERVAL '2 hours')
                                  AND ($3::timestamptz + INTERVAL '2 hours')
            ORDER BY ABS(EXTRACT(EPOCH FROM (expected_at - $3::timestamptz))) ASC
            LIMIT 1`,
          [
            patientMedicationId,
            planId ?? null,
            new Date(
              Math.min(
                new Date(occurrence.actioned_at ?? new Date()).getTime(),
                new Date(occurrence.due_at).getTime(),
              ),
            ),
          ],
        )
        .catch(() => [])) as Record<string, unknown>[];
      const expectedRow = expectedRows[0];
      if (!expectedRow) return;
      const expectedAt = new Date(String(expectedRow.expected_at));
      const takenAt = new Date(occurrence.actioned_at ?? new Date());
      const adherenceStatus =
        Math.abs(takenAt.getTime() - expectedAt.getTime()) <= 30 * 60 * 1000
          ? 'taken'
          : 'late';

      await this.dataSource
        .query(
          `INSERT INTO medication.medication_intake_logs
             (patient_medication_id, medication_plan_id, recorded_by_user_id,
              source_type, taken_at, expected_at, scheduled_time, status,
              dose_taken, note)
           VALUES ($1, $2, $3, $4, $5, $6, $6, 'TAKEN', $7, $8)
           ON CONFLICT (patient_medication_id, expected_at) DO NOTHING`,
          [
            patientMedicationId,
            planId ?? null,
            actorUserId,
            'patient',
            takenAt,
            expectedAt,
            doseAmount,
            reason ?? null,
          ],
        )
        .catch(() => undefined);

      await this.dataSource
        .query(
          `UPDATE medication.medication_adherence
              SET status = $1, taken_at = $2
            WHERE adherence_id = $3
              AND status IN ('pending', 'missed', 'skipped')`,
          [adherenceStatus, takenAt, String(expectedRow.adherence_id)],
        )
        .catch(() => undefined);
    } catch {
      // Non-fatal background side effects
    }
  }

  /**
   * Revert a finalized occurrence to DUE (undo of an accidental completion,
   * skip or miss). CAS protects against racing actions; compensating writes
   * restore inventory, intake log and adherence projection so re-completing
   * the occurrence cannot double-deduct stock or fabricate adherence.
   */
  async undoOccurrenceForActor(actor: AuthenticatedUser, occurrenceId: string) {
    const occurrence = await this.occurrenceRepo.findOne({
      where: { occurrence_id: occurrenceId },
      relations: ['reminder'],
    });
    if (!occurrence)
      throw new NotFoundException('Reminder occurrence not found');
    await this.patientAccess.resolvePatientForActor(
      actor,
      occurrence.patient_id,
      CaregiverPermission.MANAGE_REMINDERS,
    );

    const updated = await this.occurrenceRepo.update(
      {
        occurrence_id: occurrenceId,
        patient_id: occurrence.patient_id,
        status: In([
          ReminderOccurrenceStatus.COMPLETED,
          ReminderOccurrenceStatus.SKIPPED,
          ReminderOccurrenceStatus.MISSED,
        ]),
      },
      {
        status: ReminderOccurrenceStatus.DUE,
        actioned_at: null,
        actioned_by_user_id: null,
        action_reason: null,
        claim_token: null,
        claimed_at: null,
      },
    );
    if (!updated.affected) {
      throw new ConflictException('Cannot undo: occurrence is not finalized');
    }
    const fresh = await this.occurrenceRepo.findOne({
      where: { occurrence_id: occurrenceId },
      relations: ['reminder'],
    });
    if (!fresh) throw new NotFoundException('Reminder occurrence not found');

    await this.reverseMedicationCompletionEffects(occurrence);
    return fresh;
  }

  private async reverseMedicationCompletionEffects(
    occurrence: ReminderOccurrence,
  ): Promise<void> {
    try {
      const clientEventId = `occurrence:${occurrence.occurrence_id}`;
      const events: Record<string, unknown>[] = (await this.dataSource
        .query(
          `SELECT inventory_id, patient_medication_id, quantity_delta
             FROM medication.medication_inventory_events
            WHERE client_event_id = $1 AND event_type = 'CONSUMPTION'
            LIMIT 1`,
          [clientEventId],
        )
        .catch(() => [])) as Record<string, unknown>[];
      const event = events[0];
      if (event) {
        const restored = Math.max(0, Number(Number(event.quantity_delta)) * -1);
        await this.dataSource
          .query(
            `UPDATE medication.medication_inventory
                SET remaining_count = remaining_count + $1, updated_at = NOW()
              WHERE inventory_id = $2`,
            [restored, String(event.inventory_id)],
          )
          .catch(() => undefined);
        await this.dataSource
          .query(
            `INSERT INTO medication.medication_inventory_events
               (inventory_id, patient_medication_id, client_event_id, event_type,
                quantity_delta, resulting_remaining_count, note, created_by_user_id, created_at)
             VALUES ($1, $2, $3, 'CONSUMPTION_REVERSAL', $4, 0, 'واگردانی مصرف', $5, NOW())
             ON CONFLICT DO NOTHING`,
            [
              String(event.inventory_id),
              String(event.patient_medication_id),
              `${clientEventId}:undo`,
              restored,
              occurrence.actioned_by_user_id ?? null,
            ],
          )
          .catch(() => undefined);
      }

      const reminder = occurrence.reminder;
      if (!reminder) return;
      const planId = reminder.entity_id;
      let patientMedicationId: string | null =
        (reminder.metadata?.patient_medication_id as string | undefined) ??
        null;
      if (!patientMedicationId && planId) {
        const planRows: Record<string, unknown>[] = (await this.dataSource
          .query(
            `SELECT patient_medication_id FROM medication.medication_plans WHERE plan_id = $1 LIMIT 1`,
            [planId],
          )
          .catch(() => [])) as Record<string, unknown>[];
        patientMedicationId =
          (planRows[0]?.patient_medication_id as string | undefined) ?? null;
      }
      if (!patientMedicationId) return;

      const expectedRows: Record<string, unknown>[] = (await this.dataSource
        .query(
          `SELECT adherence_id, expected_at
             FROM medication.medication_adherence
            WHERE patient_medication_id = $1
              AND ($2::uuid IS NULL OR medication_plan_id = $2::uuid)
              AND expected_at BETWEEN ($3::timestamptz - INTERVAL '2 hours')
                                  AND ($3::timestamptz + INTERVAL '2 hours')
            ORDER BY ABS(EXTRACT(EPOCH FROM (expected_at - $3::timestamptz))) ASC
            LIMIT 1`,
          [patientMedicationId, planId ?? null, occurrence.due_at],
        )
        .catch(() => [])) as Record<string, unknown>[];
      const expectedRow = expectedRows[0];
      if (!expectedRow) return;

      await this.dataSource
        .query(
          `DELETE FROM medication.medication_intake_logs
            WHERE patient_medication_id = $1 AND expected_at = $2`,
          [patientMedicationId, String(expectedRow.expected_at)],
        )
        .catch(() => undefined);
      await this.dataSource
        .query(
          `UPDATE medication.medication_adherence
              SET status = 'pending', taken_at = NULL
            WHERE adherence_id = $1 AND status IN ('taken', 'late')`,
          [String(expectedRow.adherence_id)],
        )
        .catch(() => undefined);
    } catch {
      // Non-fatal compensating side effects
    }
  }

  async createImmediate(reminder: Reminder) {
    if (!reminder.patient_id) {
      throw new ConflictException('Reminder patient ownership is not resolved');
    }
    return this.occurrenceRepo.save(
      this.occurrenceRepo.create({
        reminder_id: reminder.reminder_id,
        patient_id: reminder.patient_id,
        due_at: new Date(),
        status: ReminderOccurrenceStatus.DUE,
        claim_token: randomUUID(),
        claimed_at: new Date(),
        dispatched_at: null,
        delivery_failed_at: null,
        actioned_at: null,
        actioned_by_user_id: null,
        action_reason: null,
      }),
    );
  }

  async cancelFuture(
    reminderId: string,
    from = new Date(),
    manager?: EntityManager,
  ) {
    const repository =
      manager?.getRepository(ReminderOccurrence) ?? this.occurrenceRepo;
    return repository.update(
      {
        reminder_id: reminderId,
        status: ReminderOccurrenceStatus.DUE,
        due_at: MoreThan(from),
      },
      { status: ReminderOccurrenceStatus.CANCELLED },
    );
  }

  /** Cancel a single occurrence (e.g. when its reminder no longer exists). */
  async cancelOccurrence(occurrenceId: string, reason: string): Promise<void> {
    await this.occurrenceRepo.update(
      { occurrence_id: occurrenceId },
      {
        status: ReminderOccurrenceStatus.CANCELLED,
        action_reason: reason,
        updated_at: new Date(),
      },
    );
  }

  async claimDue(limit = 50): Promise<ReminderOccurrence[]> {
    const claimToken = randomUUID();
    return this.dataSource.transaction(async (manager) => {
      const rawResults: unknown = await manager.query(
        `
        WITH candidates AS (
          SELECT occurrence_id
          FROM reminder.reminder_occurrences
          WHERE status = $1
            AND due_at <= NOW()
            AND dispatched_at IS NULL
            AND delivery_failed_at IS NULL
            AND (claimed_at IS NULL OR claimed_at < NOW() - INTERVAL '5 minutes')
          ORDER BY due_at ASC
          FOR UPDATE SKIP LOCKED
          LIMIT $2
        )
        UPDATE reminder.reminder_occurrences occurrence
        SET claim_token = $3, claimed_at = NOW(), updated_at = NOW()
        FROM candidates
        WHERE occurrence.occurrence_id = candidates.occurrence_id
        RETURNING occurrence.occurrence_id
        `,
        [ReminderOccurrenceStatus.DUE, limit, claimToken],
      );

      // In Postgres, RETURNING might be wrapped in an array depending on pg driver.
      // Normalize raw extraction safely.
      const wrapped: unknown[] = Array.isArray(rawResults) ? rawResults : [];
      const rows: unknown[] = Array.isArray(wrapped[0])
        ? (wrapped[0] as unknown[])
        : wrapped;
      const hasIds = rows.some(
        (row: unknown) =>
          typeof row === 'object' &&
          row !== null &&
          typeof (row as { occurrence_id?: unknown }).occurrence_id ===
            'string',
      );
      if (!hasIds) return [];

      // Fetch the actual TypeORM entities to ensure all properties are properly mapped
      // and instantiated securely instead of relying on raw JSON outputs.
      return manager.getRepository(ReminderOccurrence).find({
        where: { claim_token: claimToken },
      });
    });
  }

  async markDispatched(occurrenceId: string) {
    await this.occurrenceRepo.update(
      { occurrence_id: occurrenceId },
      { dispatched_at: new Date(), claim_token: null, claimed_at: null },
    );
  }

  async markDeliveryFailed(occurrenceId: string) {
    await this.occurrenceRepo.update(
      { occurrence_id: occurrenceId },
      {
        delivery_failed_at: new Date(),
        claim_token: null,
        claimed_at: null,
      },
    );
  }

  async releaseClaim(occurrenceId: string) {
    await this.occurrenceRepo.update(
      { occurrence_id: occurrenceId },
      { claim_token: null, claimed_at: null },
    );
  }
}
