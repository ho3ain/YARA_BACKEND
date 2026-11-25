import { Patient } from '../../../entities/user-profiles/patient.entity';
import { policyFromAccount, resolveStreakAnchor } from './intakeTimePolicy';
import { User } from '../../../entities/auth/user.entity';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { createHash } from 'crypto';
import { ApiIdempotencyKey } from '../../../entities/public/idempotency-key.entity';
import { MedicationPlan } from '../../../entities/medication/medication-plan.entity';

import { MedicationInventory } from '../../../entities/medication/medication-inventory.entity';
import {
  MedicationInventoryEvent,
  MedicationInventoryEventType,
} from '../../../entities/medication/medication-inventory-event.entity';
import { MedicationIntakeLog } from '../../../entities/medication/medication-intake-log.entity';
import { PatientInjectionLog } from '../../../entities/medication/patient-injection-log.entity';
import { MedicationIntakeStatus } from '../utils/medicationIntakeStatus.enum';

import { RecordIntakeDto } from '../dto/record-intake.dto';
import { ListIntakeLogsQueryDto } from '../dto/list-intake-logs-query.dto';

import { PatientMedicationService } from './patientMedication.service';
import { MedicationStreakService } from './medicationStreak.service';
import { MedicationDepletionService } from './medicationDepletion.service';
import { MedicationAdherenceSyncService } from '../../medication-adherence/services/medicationAdherence.service';
import { AuditService } from '../../audit/services/audit.service';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';

@Injectable()
export class MedicationIntakeService {
  private readonly logger = new Logger(MedicationIntakeService.name);

  constructor(
    @InjectRepository(MedicationIntakeLog)
    private readonly intakeLogRepo: Repository<MedicationIntakeLog>,

    @InjectRepository(PatientInjectionLog)
    private readonly injectionLogRepo: Repository<PatientInjectionLog>,

    private readonly patientMedicationService: PatientMedicationService,

    private readonly streakService: MedicationStreakService,

    private readonly depletionService: MedicationDepletionService,

    private readonly adherenceSyncService: MedicationAdherenceSyncService,

    private readonly audit: AuditService,
    private readonly patientAccess: PatientAccessService,
  ) {}

  async recordIntake(
    patientId: string,
    recordedByUserId: string,
    dto: RecordIntakeDto,
    rawIdempotencyKey?: string,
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

    const key = rawIdempotencyKey?.trim();
    if (rawIdempotencyKey !== undefined && (!key || key.length > 255)) {
      throw new BadRequestException('Invalid Idempotency-Key');
    }
    const keyHash = key
      ? createHash('sha256')
          .update(`${recordedByUserId}:intake:${key}`)
          .digest('hex')
      : null;
    const fingerprint = createHash('sha256')
      .update(
        JSON.stringify({
          patient_id: patientId,
          patient_medication_id: dto.patient_medication_id,
          medication_plan_id: dto.medication_plan_id ?? null,
          scheduled_time: dto.scheduled_time ?? null,
          taken_at: dto.taken_at ?? null,
          expected_at: dto.expected_at ?? null,
          status: mappedStatus,
          dose_taken: dto.dose_taken ?? null,
          note: dto.note ?? null,
        }),
      )
      .digest('hex');
    let replayed = false;
    let adherenceStatus: string | null = null;
    let mayViewAdherence = false;
    let log: MedicationIntakeLog;
    try {
      log = await this.intakeLogRepo.manager.transaction(async (manager) => {
        const sourceType = await this.patientAccess.lockCurrentCaregiverAccess(
          manager,
          patientId,
          recordedByUserId,
          CaregiverPermission.LOG_MEDICATIONS,
        );
        mayViewAdherence = sourceType === 'patient';
        if (!mayViewAdherence) {
          try {
            await this.patientAccess.lockCurrentCaregiverAccess(
              manager,
              patientId,
              recordedByUserId,
              CaregiverPermission.VIEW_ADHERENCE,
            );
            mayViewAdherence = true;
          } catch (error) {
            if (!(error instanceof ForbiddenException)) throw error;
          }
        }
        if (dto.medication_plan_id) {
          const plan = await manager.getRepository(MedicationPlan).findOne({
            where: {
              plan_id: dto.medication_plan_id,
              patient_medication_id: pm.patient_medication_id,
            },
          });
          if (!plan)
            throw new BadRequestException(
              'Medication plan does not match patient medication',
            );
        }
        if (keyHash) {
          await manager.query(
            'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
            [keyHash],
          );
          const existing = await manager
            .getRepository(ApiIdempotencyKey)
            .findOne({ where: { key: keyHash } });
          if (existing) {
            const response = existing.response as {
              log_id?: string;
              fingerprint?: string;
              adherence_status?: string | null;
            } | null;
            if (
              existing.user_id !== recordedByUserId ||
              existing.endpoint !== `POST /medication/my/intake#${patientId}` ||
              response?.fingerprint !== fingerprint ||
              !response.log_id
            ) {
              throw new ConflictException(
                'Idempotency-Key was already used with a different request',
              );
            }
            const original = await manager
              .getRepository(MedicationIntakeLog)
              .findOne({
                where: {
                  log_id: response.log_id,
                  patient_medication_id: pm.patient_medication_id,
                },
              });
            if (!original)
              throw new ConflictException(
                'Original intake is no longer available',
              );
            adherenceStatus = response.adherence_status ?? null;
            replayed = true;
            return original;
          }
        }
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
          source_type: sourceType,
          synced_at: null,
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
            patient_id: patientId,
            recorded_by_user_id: recordedByUserId,
            status: mappedStatus,
            taken_at: takenAt,
            expected_at: expectedAt,
          },
        });

        if (mappedStatus === MedicationIntakeStatus.TAKEN) {
          const inventory = await manager.findOne(MedicationInventory, {
            where: { patient_medication_id: pm.patient_medication_id },
            lock: { mode: 'pessimistic_write' },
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
            const actualDelta = inventory.remaining_count - previousRemaining;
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

        if (
          dto.injection_site &&
          mappedStatus === MedicationIntakeStatus.TAKEN &&
          createdLog.log_id
        ) {
          const injectionLog = manager.create(PatientInjectionLog, {
            patient_id: patientId,
            patient_medication_id: pm.patient_medication_id,
            intake_log_id: createdLog.log_id,
            occurrence_id: dto.occurrence_id ?? null,
            injection_site: dto.injection_site,
            injected_at: createdLog.taken_at ?? takenAt ?? new Date(),
            created_by_user_id: recordedByUserId,
            is_voided: false,
          });
          await manager.save(injectionLog);
        }

        // Keep the projection and replay evidence in the same transaction as
        // the authorized intake; failures cannot leave a false replay result.
        const projection = await this.adherenceSyncService.syncFromIntake(
          createdLog,
          manager,
        );
        adherenceStatus =
          projection.synced && 'status' in projection
            ? (projection.status ?? null)
            : null;
        if (keyHash) {
          await manager.getRepository(ApiIdempotencyKey).save({
            key: keyHash,
            user_id: recordedByUserId,
            endpoint: `POST /medication/my/intake#${patientId}`,
            response: {
              log_id: createdLog.log_id,
              fingerprint,
              adherence_status: adherenceStatus,
            },
          });
        }
        return createdLog;
      });
    } catch (error) {
      if (error instanceof ForbiddenException) {
        const response = error.getResponse();
        const code =
          typeof response === 'object' && 'error_code' in response
            ? String(response.error_code)
            : 'SUBJECT_ACCESS_DENIED';
        // The clinical transaction rolled back; persist the denial separately.
        await this.audit.log({
          entityType: 'patient',
          entityId: patientId,
          action: 'sync.access_denied',
          userId: recordedByUserId,
          payload: {
            reason: code,
            permission: CaregiverPermission.LOG_MEDICATIONS,
          },
        });
      }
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

    if (replayed)
      return {
        ...log,
        adherence_status: mayViewAdherence ? adherenceStatus : null,
      };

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

    return {
      ...log,
      adherence_status: mayViewAdherence ? adherenceStatus : null,
    };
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

  /**
   * Voids / undoes an intake log, reversing the inventory consumption
   * and marking any associated injection history event as voided.
   */
  async voidIntake(patientId: string, actorUserId: string, logId: string) {
    return this.intakeLogRepo.manager.transaction(async (manager) => {
      await this.patientAccess.lockCurrentCaregiverAccess(
        manager,
        patientId,
        actorUserId,
        CaregiverPermission.LOG_MEDICATIONS,
      );

      const log = await manager.findOne(MedicationIntakeLog, {
        where: { log_id: logId },
        relations: ['patient_medication'],
      });

      if (!log || log.patient_medication?.patient_id !== patientId) {
        throw new BadRequestException('Intake log not found for this patient');
      }

      if (log.status === MedicationIntakeStatus.SKIPPED) {
        throw new ConflictException('Intake log is already voided');
      }

      const wasTaken = log.status === MedicationIntakeStatus.TAKEN;
      const patientMedicationId = log.patient_medication_id;
      const doseTaken = log.dose_taken && log.dose_taken > 0 ? log.dose_taken : 1;

      // 1. Revert inventory if it was consumed
      if (wasTaken) {
        const inventory = await manager.findOne(MedicationInventory, {
          where: { patient_medication_id: patientMedicationId },
          lock: { mode: 'pessimistic_write' },
        });

        if (inventory) {
          inventory.remaining_count = inventory.remaining_count + doseTaken;
          await manager.save(inventory);

          await manager.save(MedicationInventoryEvent, {
            inventory_id: inventory.inventory_id,
            patient_medication_id: patientMedicationId,
            client_event_id: `void:${log.log_id}`,
            event_type: MedicationInventoryEventType.MANUAL_ADJUSTMENT,
            quantity_delta: doseTaken,
            resulting_remaining_count: inventory.remaining_count,
            note: 'Intake voided / reversed',
            created_by_user_id: actorUserId,
          });
        }
      }

      // 2. Void any associated injection log
      await manager.update(
        PatientInjectionLog,
        { intake_log_id: log.log_id, is_voided: false },
        { is_voided: true, voided_at: new Date() },
      );

      // 3. Mark intake log as SKIPPED / voided
      log.status = MedicationIntakeStatus.SKIPPED;
      log.note = log.note ? `${log.note} (VOIDED)` : 'VOIDED';
      await manager.save(log);

      // 4. Audit log
      await this.audit.log({
        entityType: 'medication_intake_log',
        entityId: log.log_id,
        action: 'medication.intake_voided',
        userId: actorUserId,
        entityManager: manager,
        payload: {
          patient_id: patientId,
          patient_medication_id: patientMedicationId,
          was_taken: wasTaken,
          reverted_units: wasTaken ? doseTaken : 0,
        },
      });

      return {
        success: true,
        log_id: log.log_id,
        status: 'VOIDED',
      };
    });
  }

  /**
   * Retrieves authoritative patient-level injection history across all
   * injectable medications for a given patient.
   */
  async getPatientInjectionHistory(patientId: string, actorUserId: string) {
    const manager = this.intakeLogRepo.manager;
    await this.patientAccess.lockCurrentCaregiverAccess(
      manager,
      patientId,
      actorUserId,
      CaregiverPermission.VIEW_ADHERENCE,
    );

    const logs = await this.injectionLogRepo
      .createQueryBuilder('inj')
      .leftJoinAndSelect('inj.patient_medication', 'pm')
      .leftJoinAndSelect('pm.medication', 'med')
      .where('inj.patient_id = :patientId', { patientId })
      .andWhere('inj.is_voided = false')
      .orderBy('inj.injected_at', 'DESC')
      .take(100)
      .getMany();

    return logs.map((item) => ({
      id: item.id,
      patient_id: item.patient_id,
      patient_medication_id: item.patient_medication_id,
      medication_name:
        item.patient_medication?.custom_name ??
        item.patient_medication?.medication?.name ??
        'داروی تزریقی',
      occurrence_id: item.occurrence_id,
      intake_log_id: item.intake_log_id,
      injection_site: item.injection_site,
      injected_at: item.injected_at,
      created_at: item.created_at,
    }));
  }
}
