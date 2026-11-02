import { Patient } from '../../../entities/user-profiles/patient.entity';
import { policyFromAccount, resolveStreakAnchor } from './intakeTimePolicy';
import { User } from '../../../entities/auth/user.entity';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { MedicationInventory } from '../../../entities/medication/medication-inventory.entity';
import {
  MedicationInventoryEvent,
  MedicationInventoryEventType,
} from '../../../entities/medication/medication-inventory-event.entity';
import { MedicationIntakeLog } from '../../../entities/medication/medication-intake-log.entity';
import { MedicationIntakeStatus } from '../utils/medicationIntakeStatus.enum';

import { RecordIntakeDto } from '../dto/record-intake.dto';
import { ListIntakeLogsQueryDto } from '../dto/list-intake-logs-query.dto';

import { PatientMedicationService } from './patientMedication.service';
import { MedicationStreakService } from './medicationStreak.service';
import { MedicationDepletionService } from './medicationDepletion.service';
import { MedicationAdherenceSyncService } from '../../medication-adherence/services/medicationAdherence.service';
import { AuditService } from '../../audit/services/audit.service';

@Injectable()
export class MedicationIntakeService {
  private readonly logger = new Logger(MedicationIntakeService.name);

  constructor(
    @InjectRepository(MedicationIntakeLog)
    private readonly intakeLogRepo: Repository<MedicationIntakeLog>,

    private readonly patientMedicationService: PatientMedicationService,

    private readonly streakService: MedicationStreakService,

    private readonly depletionService: MedicationDepletionService,

    private readonly adherenceSyncService: MedicationAdherenceSyncService,

    private readonly audit: AuditService,
  ) {}

  async recordIntake(
    patientId: string,
    recordedByUserId: string,
    dto: RecordIntakeDto,
  ) {
    const pm = await this.patientMedicationService.getPatientMedicationOrFail(
      patientId,
      dto.patient_medication_id,
    );

    if (!pm.is_active) {
      throw new BadRequestException('Medication is not active');
    }

    const mappedStatus = dto.status ?? MedicationIntakeStatus.TAKEN;

    const takenAt =
      mappedStatus === MedicationIntakeStatus.TAKEN
        ? dto.taken_at
          ? new Date(dto.taken_at)
          : new Date()
        : dto.taken_at
          ? new Date(dto.taken_at)
          : null;

    const expectedAt = dto.expected_at
      ? new Date(dto.expected_at)
      : dto.scheduled_time
        ? new Date(dto.scheduled_time)
        : (takenAt ?? new Date());

    const scheduledTime = dto.scheduled_time
      ? new Date(dto.scheduled_time)
      : null;

    let log: MedicationIntakeLog;
    try {
      log = await this.intakeLogRepo.manager.transaction(
        async (manager) => {
        const duplicateExists = await manager.exists(MedicationIntakeLog, {
          where: {
            patient_medication_id: pm.patient_medication_id,
            expected_at: expectedAt,
          },
        });

        if (duplicateExists) {
          throw new ConflictException(
            'Intake log for this expected time already exists',
          );
        }

        const createdLog = manager.create(MedicationIntakeLog, {
          patient_medication_id: pm.patient_medication_id,
          medication_plan_id: dto.medication_plan_id ?? null,
          recorded_by_user_id: recordedByUserId,
          taken_at: takenAt,
          expected_at: expectedAt,
          scheduled_time: scheduledTime,
          status: mappedStatus,
          dose_taken: dto.dose_taken ?? null,
          note: dto.note ?? null,
        });

        await manager.save(createdLog);

        await this.audit.log({
          entityType: 'medication_intake_log',
          entityId: createdLog.log_id,
          action: 'medication.intake_logged',
          userId: recordedByUserId,
          entityManager: manager,
          payload: {
            patient_medication_id: pm.patient_medication_id,
            patient_id,
            recorded_by_user_id: recordedByUserId,
            status: mappedStatus,
            taken_at: takenAt,
            expected_at: expectedAt,
          },
        });

        if (mappedStatus === MedicationIntakeStatus.TAKEN) {
          const inventory = await manager.findOne(MedicationInventory, {
            where: { patient_medication_id: pm.patient_medication_id },
          });

          if (inventory) {
            if (inventory.remaining_count <= 0) {
              throw new BadRequestException('Medication inventory is empty');
            }

            const decrementAmount =
              dto.dose_taken && dto.dose_taken > 0 ? dto.dose_taken : 1;
            const previousRemaining = inventory.remaining_count;

            inventory.remaining_count = Math.max(
              0,
              inventory.remaining_count - decrementAmount,
            );

            inventory.last_taken_at = createdLog.taken_at ?? takenAt;

            await manager.save(inventory);

            // Ledger the already-performed deduction; this adds history,
            // never a second deduction. The inventory model is whole-unit,
            // so only an integral actual delta can be represented faithfully.
            const actualDelta =
              inventory.remaining_count - previousRemaining;
            if (
              Number.isInteger(actualDelta) &&
              actualDelta < 0 &&
              createdLog.log_id
            ) {
              await manager.save(MedicationInventoryEvent, {
                inventory_id: inventory.inventory_id,
                patient_medication_id: pm.patient_medication_id,
                client_event_id: `intake:${createdLog.log_id}`,
                event_type: MedicationInventoryEventType.CONSUMPTION,
                quantity_delta: actualDelta,
                resulting_remaining_count: inventory.remaining_count,
                note: null,
                created_by_user_id: null,
              });
            }
          }
        }

          return createdLog;
        },
      );
    } catch (error) {
      // The exists-check above handles the common duplicate; two truly
      // concurrent retries can both pass it and race the INSERT. The
      // unique index UQ_medication_intake_patient_expected is the final
      // guard — surface it as the same 409 the client already handles
      // instead of an opaque 500. The losing transaction rolled back, so
      // its inventory deduction never happened (no double deduction).
      const driverError = (error as { driverError?: unknown })?.driverError;
      const code =
        (driverError as { code?: string } | undefined)?.code ??
        (error as { code?: string })?.code;
      const constraint =
        (driverError as { constraint?: string } | undefined)?.constraint ??
        (error as { constraint?: string })?.constraint;
      if (
        code === '23505' &&
        (constraint === 'UQ_medication_intake_patient_expected' ||
          constraint === undefined)
      ) {
        throw new ConflictException(
          'Intake log for this expected time already exists',
        );
      }
      throw error;
    }

    let adherenceStatus: string | null = null;
    try {
      const projection = await this.adherenceSyncService.syncFromIntake(log);
      adherenceStatus =
        projection.synced && 'status' in projection
          ? (projection.status ?? null)
          : null;
    } catch (error) {
      this.logger.error(
        `Adherence projection sync failed for intake ${log.log_id}`,
        error instanceof Error ? error.stack : String(error),
      );
    }

    if (mappedStatus === MedicationIntakeStatus.TAKEN && log.taken_at) {
      try {
        // SET-006 «مبنای زمان ثبت» decides which day a dose counts against: the
        // scheduled slot or the moment it was actually taken. A dose swallowed at
        // 00:10 for an 08:00 slot belongs to yesterday for a "scheduled" account
        // and to today for an "actual" one — the streak is where that difference
        // becomes visible, so the preference is applied here and not only in the
        // client's display logic.
        await this.streakService.recordDose(
          pm.patient_medication_id,
          await this.streakAnchor(log, pm.patient_id),
        );
      } catch (error) {
        this.logger.error(
          `Streak update failed for patientMedication ${pm.patient_medication_id}`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }

    try {
      await this.depletionService.updatePrediction(dto.patient_medication_id);
    } catch (error) {
      this.logger.error(
        `Depletion prediction update failed for patientMedication ${dto.patient_medication_id}`,
        error instanceof Error ? error.stack : String(error),
      );
    }

    return { ...log, adherence_status: adherenceStatus };
  }

  /**
   * `actual` (and any unknown patient) keeps the wall-clock moment of the dose;
   * `scheduled` snaps it back to the planned time, falling through to the real
   * one when a log has no planned slot at all (ad-hoc doses).
   */
  private async streakAnchor(
    log: MedicationIntakeLog,
    patientId: string | null | undefined,
  ): Promise<Date> {
    if (!patientId) return resolveStreakAnchor(log, 'actual');
    const manager = this.intakeLogRepo.manager;
    const patient = await manager.getRepository(Patient).findOne({
      where: { patient_id: patientId },
      select: ['patient_id', 'user_id'],
    });
    if (!patient?.user_id) {
      // A care recipient has no app account to own a preference; their own
      // profile is scheduled-first, which is what a caregiver expects to read.
      return resolveStreakAnchor(log, 'scheduled');
    }
    const account = await manager.getRepository(User).findOne({
      where: { user_id: patient.user_id },
      select: ['user_id', 'recorded_time_policy'],
    });
    return resolveStreakAnchor(
      log,
      policyFromAccount(account?.recorded_time_policy),
    );
  }

  async listIntakeLogs(
    patientId: string,
    patientMedicationId: string,
    query: ListIntakeLogsQueryDto,
  ) {
    await this.patientMedicationService.getPatientMedicationOrFail(
      patientId,
      patientMedicationId,
    );

    const qb = this.intakeLogRepo
      .createQueryBuilder('log')
      .where('log.patient_medication_id = :pm', {
        pm: patientMedicationId,
      });

    if (query?.status) {
      qb.andWhere('log.status = :status', { status: query.status });
    }

    if (query?.from) {
      qb.andWhere('log.expected_at >= :from', { from: new Date(query.from) });
    }

    if (query?.to) {
      qb.andWhere('log.expected_at <= :to', { to: new Date(query.to) });
    }

    qb.orderBy('log.expected_at', 'DESC').take(
      Math.min(query?.limit ?? 50, 100),
    );

    return qb.getMany();
  }
}
