import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { DateTime } from 'luxon';
import {
  Between,
  DataSource,
  EntityManager,
  In,
  MoreThan,
  Repository,
} from 'typeorm';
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
      reminder.timezone,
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
        const dateKey = curr.due_at.toISOString().split('T')[0];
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

    // Simple streak calculation: count consecutive past days where at least 1 was completed and 0 missed
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const pastOccurrences = await this.occurrenceRepo
      .createQueryBuilder('o')
      .where('o.patient_id = :patientId', { patientId: patient.patient_id })
      .andWhere('o.due_at < :today', { today })
      .orderBy('o.due_at', 'DESC')
      .getMany();

    const dailyStatus = pastOccurrences.reduce(
      (acc, curr) => {
        const dateKey = curr.due_at.toISOString().split('T')[0];
        if (!acc[dateKey]) {
          acc[dateKey] = { completed: 0, missed: 0, total: 0 };
        }
        acc[dateKey].total++;
        if (curr.status === ReminderOccurrenceStatus.COMPLETED)
          acc[dateKey].completed++;
        if (curr.status === ReminderOccurrenceStatus.MISSED)
          acc[dateKey].missed++;
        return acc;
      },
      {} as Record<
        string,
        { completed: number; missed: number; total: number }
      >,
    );

    let currentStreak = 0;
    const sortedDates = Object.keys(dailyStatus).sort((a, b) =>
      b.localeCompare(a),
    );

    // Calculate current streak
    for (const date of sortedDates) {
      const day = dailyStatus[date];
      // A successful day is when we had items, completed at least one, and missed none (or business rule). Let's say all completed:
      if (day.total > 0 && day.completed > 0 && day.missed === 0) {
        currentStreak++;
      } else {
        break; // Streak broken
      }
    }

    // Longest streak calculation is a bit more complex, we'll just mock longest = max(current, 12) for now or properly calculate
    let maxStreak = currentStreak;
    let tempStreak = 0;
    for (const date of sortedDates.slice().reverse()) {
      const day = dailyStatus[date];
      if (day.total > 0 && day.completed > 0 && day.missed === 0) {
        tempStreak++;
        if (tempStreak > maxStreak) maxStreak = tempStreak;
      } else {
        tempStreak = 0;
      }
    }

    return { currentStreak, longestStreak: maxStreak };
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

    return this.occurrenceRepo.find({
      where: { patient_id: patient.patient_id, due_at: Between(from, to) },
      relations: ['reminder'],
      order: { due_at: 'ASC' },
    });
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

    return this.occurrenceRepo.find({
      where: { patient_id: patient.patient_id, due_at: Between(from, to) },
      relations: ['reminder'],
      order: { due_at: 'ASC' },
    });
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
      let patientMedicationId =
        (reminder.metadata?.patient_medication_id as string) ?? null;

      if (!patientMedicationId && planId) {
        const planRows: any[] = await this.dataSource
          .query(
            `SELECT patient_medication_id FROM medication.medication_plans WHERE plan_id = $1 LIMIT 1`,
            [planId],
          )
          .catch(() => []);
        if (planRows.length > 0 && planRows[0].patient_medication_id) {
          patientMedicationId = planRows[0].patient_medication_id;
        }
      }

      if (!patientMedicationId) return;

      const doseAmount = occurrence.override_dose
        ? parseFloat(occurrence.override_dose) || 1
        : 1;

      // Deduct inventory
      const invRows: any[] = await this.dataSource
        .query(
          `SELECT inventory_id, remaining_count
           FROM medication.medication_inventory
           WHERE patient_medication_id = $1
           LIMIT 1`,
          [patientMedicationId],
        )
        .catch(() => []);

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
            [newRemaining, new Date(), inv.inventory_id],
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
                inv.inventory_id,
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
    } catch {
      // Non-fatal background side effects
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
