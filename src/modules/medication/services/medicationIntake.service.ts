import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { MedicationInventory } from '../../../entities/medication/medication-inventory.entity';
import { MedicationIntakeLog } from '../../../entities/medication/medication-intake-log.entity';
import { MedicationIntakeStatus } from '../utils/medicationIntakeStatus.enum';

import { RecordIntakeDto } from '../dto/record-intake.dto';
import { ListIntakeLogsQueryDto } from '../dto/list-intake-logs-query.dto';

import { PatientMedicationService } from './patientMedication.service';
import { MedicationStreakService } from './medicationStreak.service';
import { MedicationDepletionService } from './medicationDepletion.service';
import { MedicationAdherenceSyncService } from '../../medication-adherence/services/medicationAdherence.service';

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
  ) {}

  async recordIntake(patientId: string, dto: RecordIntakeDto) {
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

    const log = await this.intakeLogRepo.manager.transaction(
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
          taken_at: takenAt,
          expected_at: expectedAt,
          scheduled_time: scheduledTime,
          status: mappedStatus,
          dose_taken: dto.dose_taken ?? null,
          note: dto.note ?? null,
        });

        await manager.save(createdLog);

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

            inventory.remaining_count = Math.max(
              0,
              inventory.remaining_count - decrementAmount,
            );

            inventory.last_taken_at = createdLog.taken_at ?? takenAt;

            await manager.save(inventory);
          }
        }

        return createdLog;
      },
    );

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
        await this.streakService.recordDose(
          pm.patient_medication_id,
          log.taken_at,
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
