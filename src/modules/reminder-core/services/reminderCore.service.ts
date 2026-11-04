import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import {
  ReminderExecution,
  ReminderExecutionStatus,
} from '../../../entities/reminder/reminder-execution.entity';
import { ReminderOccurrence } from '../../../entities/reminder/reminder-occurrence.entity';
import { Reminder } from '../../../entities/reminder/reminder.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { User } from 'src/entities/auth/user.entity';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { CreateReminderDto } from '../dto/create-reminder.dto';
import type { ReminderScheduleConfig } from '../contracts/reminder-schedule.contract';
import { UpdateReminderDto } from '../dto/update-reminder.dto';
import { ReminderEntityType } from '../enums/reminder-entity-type.enum';
import { ReminderStatus } from '../enums/reminder-status.enum';
import { ReminderEventService } from './reminderEvent.service';
import { ReminderOccurrenceService } from './reminderOccurrence.service';
import { ReminderScheduleUtil } from '../utils/reminderSchedule.util';

@Injectable()
export class ReminderCoreService {
  private readonly logger = new Logger(ReminderCoreService.name);

  /**
   * Fallback used ONLY when neither the request nor the patient profile
   * provides a timezone. Mirrors the Patient.timezone column default.
   * Reminder scheduling must NEVER fall back to 'UTC' — the patient's
   * local timezone is the recurrence anchor.
   */
  private static readonly DEFAULT_PATIENT_TIMEZONE = 'Asia/Tehran';

  constructor(
    @InjectRepository(Reminder)
    private readonly reminderRepo: Repository<Reminder>,
    @InjectRepository(ReminderExecution)
    private readonly executionRepo: Repository<ReminderExecution>,
    @InjectRepository(Patient)
    private readonly patientRepo: Repository<Patient>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    private readonly reminderEvent: ReminderEventService,
    private readonly occurrences: ReminderOccurrenceService,
    private readonly patientAccess: PatientAccessService,
  ) {}

  async findActiveReminder(
    entityType: string,
    entityId: string,
    manager?: EntityManager,
  ) {
    const repository = manager?.getRepository(Reminder) ?? this.reminderRepo;
    return repository.findOne({
      where: {
        entity_type: entityType,
        entity_id: entityId,
        status: ReminderStatus.ACTIVE,
      },
    });
  }

  /**
   * Resolve the scheduling timezone for a patient reminder.
   * Precedence: explicit IANA zone from the caller -> patient profile
   * timezone (column default Asia/Tehran) -> app default.
   * Never returns 'UTC' for patient reminders.
   */
  async resolvePatientTimezone(
    patientId: string | null | undefined,
    explicit?: string,
  ): Promise<string> {
    if (explicit && explicit.trim()) return explicit.trim();
    if (patientId) {
      const patient = await this.patientRepo.findOne({
        where: { patient_id: patientId },
        select: ['patient_id', 'timezone', 'user_id'],
      });
      // A patient row linked to an account IS that account's own record
      // (`patients.user_id` is unique per user), so its schedule follows the
      // timezone chosen in Settings. A care recipient has no link and keeps
      // the zone stored on their profile — a caregiver's own preference must
      // not silently move someone else's medication times.
      const accountZone = patient?.user_id
        ? await this.accountTimezone(patient.user_id)
        : null;
      if (accountZone) return accountZone;
      if (patient?.timezone && patient.timezone.trim()) {
        return patient.timezone.trim();
      }
    }
    return ReminderCoreService.DEFAULT_PATIENT_TIMEZONE;
  }

  /** `auth.users.timezone`; null means "follow the profile", never UTC. */
  private async accountTimezone(userId: string): Promise<string | null> {
    const account = await this.userRepo.findOne({
      where: { user_id: userId },
      select: ['user_id', 'timezone'],
    });
    const value = (account?.timezone ?? '').trim();
    return value.length > 0 ? value : null;
  }

  /**
   * Replace a reminder's schedule (used by medication plan sync and
   * direct updates). Cancels stale future occurrences first, then
   * regenerates the 30-day horizon with the canonical engine.
   * Idempotent: repeated calls with the same schedule never duplicate
   * rows (unique partial index + INSERT ... OR IGNORE).
   */
  async resyncSchedule(
    reminder: Reminder,
    scheduleInput: ReminderScheduleConfig | Record<string, unknown>,
    timezone: string,
    now = new Date(),
    metadata?: Record<string, unknown>,
  ): Promise<Reminder> {
    reminder.schedule_config = ReminderScheduleUtil.normalize(
      scheduleInput as Record<string, unknown>,
      now,
    );
    if (metadata) {
      reminder.metadata = { ...(reminder.metadata ?? {}), ...metadata };
    }
    reminder.timezone = timezone;
    reminder.next_trigger_at = ReminderScheduleUtil.calculateNextTrigger(
      reminder.schedule_config,
      timezone,
      now,
    );
    await this.occurrences.cancelFuture(reminder.reminder_id, now);
    const saved = await this.reminderRepo.save(reminder);
    if (saved.status === ReminderStatus.ACTIVE) {
      await this.occurrences.generateRange(
        saved,
        now,
        new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
      );
    }
    return saved;
  }

  /** Merge presentation metadata without touching schedule or occurrences. */
  async updateReminderMetadata(
    reminder: Reminder,
    metadata: Record<string, unknown>,
  ): Promise<Reminder> {
    reminder.metadata = { ...(reminder.metadata ?? {}), ...metadata };
    return this.reminderRepo.save(reminder);
  }

  async createReminder(
    dto: CreateReminderDto,
    manager?: EntityManager,
  ): Promise<Reminder> {
    if (
      !Object.values(ReminderEntityType).includes(
        dto.entity_type as ReminderEntityType,
      )
    ) {
      throw new BadRequestException('Unsupported reminder entity type');
    }
    const now = new Date();
    const schedule = ReminderScheduleUtil.normalize(dto.schedule_config, now);
    const timezone = await this.resolvePatientTimezone(
      dto.patient_id,
      dto.timezone,
    );
    const nextTrigger = ReminderScheduleUtil.calculateNextTrigger(
      schedule,
      timezone,
      now,
    );
    const repository = manager?.getRepository(Reminder) ?? this.reminderRepo;
    const reminder = await repository.save(
      repository.create({
        patient_id: dto.patient_id ?? null,
        created_by_user_id: dto.created_by_user_id ?? null,
        user_id: dto.user_id ?? null,
        entity_type: dto.entity_type,
        entity_id: dto.entity_id,
        schedule_config: schedule,
        metadata: dto.metadata ?? null,
        timezone,
        next_trigger_at: nextTrigger,
        is_active: true,
        status: ReminderStatus.ACTIVE,
        execution_count: 0,
      }),
    );
    const horizon = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    if (manager) {
      await this.occurrences.generateRange(reminder, now, horizon, manager);
    } else {
      await this.occurrences.generateRange(reminder, now, horizon);
    }
    return reminder;
  }

  async createForActor(actor: AuthenticatedUser, dto: CreateReminderDto) {
    const patient = await this.patientAccess.resolvePatientForActor(
      actor,
      dto.patient_id,
      CaregiverPermission.MANAGE_REMINDERS,
    );
    return this.createReminder({
      ...dto,
      patient_id: patient.patient_id,
      created_by_user_id: actor.user_id,
      user_id: undefined,
    });
  }

  async getForActor(actor: AuthenticatedUser, reminderId: string) {
    const reminder = await this.reminderRepo.findOne({
      where: { reminder_id: reminderId },
    });
    if (!reminder) throw new NotFoundException('Reminder not found');
    if (!reminder.patient_id) {
      throw new NotFoundException('Reminder patient ownership is unresolved');
    }
    await this.patientAccess.resolvePatientForActor(
      actor,
      reminder.patient_id,
      CaregiverPermission.MANAGE_REMINDERS,
    );
    return reminder;
  }

  async updateForActor(
    actor: AuthenticatedUser,
    reminderId: string,
    dto: UpdateReminderDto,
  ) {
    const reminder = await this.getForActor(actor, reminderId);
    const now = new Date();
    if (dto.schedule_config) {
      reminder.schedule_config = ReminderScheduleUtil.normalize(
        dto.schedule_config,
        now,
      );
    }
    if (dto.timezone) reminder.timezone = dto.timezone;
    if (dto.metadata) reminder.metadata = dto.metadata;
    reminder.next_trigger_at = ReminderScheduleUtil.calculateNextTrigger(
      reminder.schedule_config,
      reminder.timezone,
      now,
    );
    await this.occurrences.cancelFuture(reminder.reminder_id, now);
    const saved = await this.reminderRepo.save(reminder);
    if (saved.status === ReminderStatus.ACTIVE) {
      await this.occurrences.generateRange(
        saved,
        now,
        new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
      );
    }
    return saved;
  }

  async pauseForActor(actor: AuthenticatedUser, reminderId: string) {
    const reminder = await this.getForActor(actor, reminderId);
    if (reminder.status === ReminderStatus.PAUSED) return reminder;
    if (reminder.status === ReminderStatus.CANCELLED) return reminder;
    reminder.status = ReminderStatus.PAUSED;
    reminder.is_active = false;
    reminder.next_trigger_at = null;
    await this.occurrences.cancelFuture(reminderId);
    return this.reminderRepo.save(reminder);
  }

  async resumeForActor(actor: AuthenticatedUser, reminderId: string) {
    const reminder = await this.getForActor(actor, reminderId);
    if (reminder.status === ReminderStatus.CANCELLED) return reminder;
    if (reminder.status === ReminderStatus.ACTIVE) return reminder;
    const now = new Date();
    reminder.status = ReminderStatus.ACTIVE;
    reminder.is_active = true;
    reminder.next_trigger_at = ReminderScheduleUtil.calculateNextTrigger(
      reminder.schedule_config,
      reminder.timezone,
      now,
    );
    const saved = await this.reminderRepo.save(reminder);
    await this.occurrences.generateRange(
      saved,
      now,
      new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
    );
    return saved;
  }

  async cancelForActor(actor: AuthenticatedUser, reminderId: string) {
    const reminder = await this.getForActor(actor, reminderId);
    return this.cancelReminder(reminder);
  }

  async cancelReminderByEntity(
    entityType: string,
    entityId: string,
    manager?: EntityManager,
  ) {
    const reminder = manager
      ? await this.findActiveReminder(entityType, entityId, manager)
      : await this.findActiveReminder(entityType, entityId);
    if (!reminder) return null;
    return this.cancelReminder(reminder, manager);
  }

  async cancelReminder(reminder: Reminder, manager?: EntityManager) {
    if (reminder.status === ReminderStatus.CANCELLED) return reminder;
    reminder.status = ReminderStatus.CANCELLED;
    reminder.is_active = false;
    reminder.next_trigger_at = null;
    if (manager)
      await this.occurrences.cancelFuture(
        reminder.reminder_id,
        new Date(),
        manager,
      );
    else await this.occurrences.cancelFuture(reminder.reminder_id);
    const repository = manager?.getRepository(Reminder) ?? this.reminderRepo;
    return repository.save(reminder);
  }

  async triggerOccurrence(occurrence: ReminderOccurrence) {
    const reminder = await this.reminderRepo.findOne({
      where: { reminder_id: occurrence.reminder_id },
    });
    if (!reminder) throw new NotFoundException('Reminder not found');
    const attemptNumber =
      (await this.executionRepo.count({
        where: { occurrence_id: occurrence.occurrence_id },
      })) + 1;
    const execution = await this.executionRepo.save(
      this.executionRepo.create({
        reminder_id: reminder.reminder_id,
        occurrence_id: occurrence.occurrence_id,
        attempt_number: attemptNumber,
        triggered_at: new Date(),
        status: ReminderExecutionStatus.PROCESSING,
        error_message: null,
      }),
    );

    try {
      await this.reminderEvent.emitReminder(reminder, occurrence);
      execution.status = ReminderExecutionStatus.SUCCESS;
      await this.executionRepo.save(execution);
      reminder.last_triggered_at = new Date();
      reminder.execution_count += 1;
      reminder.next_trigger_at = ReminderScheduleUtil.calculateNextTrigger(
        reminder.schedule_config,
        reminder.timezone,
        new Date(occurrence.due_at.getTime() + 1),
      );
      await this.reminderRepo.save(reminder);
      await this.occurrences.markDispatched(occurrence.occurrence_id);
      return execution;
    } catch (error: unknown) {
      execution.status = ReminderExecutionStatus.FAILED;
      execution.error_message =
        error instanceof Error ? error.message : 'Reminder dispatch failed';
      await this.executionRepo.save(execution);
      await this.occurrences.releaseClaim(occurrence.occurrence_id);
      throw error;
    }
  }

  /** Legacy/admin compatibility: create a persistent immediate occurrence. */
  async triggerReminder(reminder: Reminder) {
    const occurrence = await this.occurrences.createImmediate(reminder);
    await this.triggerOccurrence(occurrence);
  }
}
