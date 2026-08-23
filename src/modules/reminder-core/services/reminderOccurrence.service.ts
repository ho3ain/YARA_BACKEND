import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'crypto';
import { DateTime } from 'luxon';
import { Between, DataSource, MoreThan, Repository } from 'typeorm';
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

  async generateRange(reminder: Reminder, from: Date, to: Date) {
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

    const result = await this.occurrenceRepo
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
    return this.occurrenceRepo.find({
      where: { patient_id: patient.patient_id, due_at: Between(from, to) },
      relations: ['reminder'],
      order: { due_at: 'DESC' },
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
    if (occurrence.status !== ReminderOccurrenceStatus.DUE) {
      throw new ConflictException(
        `Cannot change occurrence from ${occurrence.status} to ${targetStatus}`,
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

    occurrence.status = targetStatus;
    occurrence.actioned_at = new Date();
    occurrence.actioned_by_user_id = actor.user_id;
    occurrence.action_reason = reason ?? null;
    occurrence.claim_token = null;
    occurrence.claimed_at = null;
    return this.occurrenceRepo.save(occurrence);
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

  async cancelFuture(reminderId: string, from = new Date()) {
    return this.occurrenceRepo.update(
      {
        reminder_id: reminderId,
        status: ReminderOccurrenceStatus.DUE,
        due_at: MoreThan(from),
      },
      { status: ReminderOccurrenceStatus.CANCELLED },
    );
  }

  async claimDue(limit = 50): Promise<ReminderOccurrence[]> {
    const claimToken = randomUUID();
    return this.dataSource.transaction(async (manager) => {
      return manager.query(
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
        RETURNING occurrence.*
        `,
        [ReminderOccurrenceStatus.DUE, limit, claimToken],
      );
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
