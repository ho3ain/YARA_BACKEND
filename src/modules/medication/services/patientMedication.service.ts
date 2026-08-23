import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { DrugInteractionService } from './drugInteraction.service';
import { DrugInteractionSeverity } from '../../../entities/medication/drug-interaction.entity';

import { Medication } from '../../../entities/medication/medication.entity';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';
import { MedicationIntakeLog } from '../../../entities/medication/medication-intake-log.entity';
import { MedicationIntakeStatus } from '../utils/medicationIntakeStatus.enum';

import { CreatePatientMedicationDto } from '../dto/create-patient-medication.dto';
import { UpdatePatientMedicationDto } from '../dto/update-patient-medication.dto';

@Injectable()
export class PatientMedicationService {
  constructor(
    @InjectRepository(PatientMedication)
    private readonly patientMedicationRepo: Repository<PatientMedication>,

    @InjectRepository(Medication)
    private readonly medicationRepo: Repository<Medication>,

    @InjectRepository(MedicationIntakeLog)
    private readonly intakeLogRepo: Repository<MedicationIntakeLog>,

    private readonly drugInteractionService: DrugInteractionService,
  ) {}

  private isActiveMedicationUniqueViolation(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === '23505' &&
      (!('constraint' in error) ||
        error.constraint === 'UQ_patient_medications_active')
    );
  }

  private duplicateActiveMedicationError() {
    return new ConflictException(
      'This medication is already active for this patient',
    );
  }

  async getPatientMedicationOrFail(
    patientId: string,
    patientMedicationId: string,
  ): Promise<PatientMedication> {
    const entity = await this.patientMedicationRepo.findOne({
      where: {
        patient_id: patientId,
        patient_medication_id: patientMedicationId,
      },
      relations: ['medication'],
    });

    if (!entity) {
      throw new NotFoundException('Patient medication not found');
    }

    return entity;
  }

  async listPatientMedications(
    patientId: string,
    query: {
      is_active?: boolean;
      limit?: number | string;
      offset?: number | string;
    },
  ): Promise<PatientMedication[]> {
    const rawLimit = query.limit ?? 20;
    const rawOffset = query.offset ?? 0;

    const limit = Math.min(Math.max(Number(rawLimit) || 20, 1), 100);
    const offset = Math.max(Number(rawOffset) || 0, 0);

    const qb = this.patientMedicationRepo
      .createQueryBuilder('pm')
      .leftJoinAndSelect('pm.medication', 'med')
      .where('pm.patient_id = :patientId', { patientId });

    if (query.is_active !== undefined) {
      qb.andWhere('pm.is_active = :active', { active: query.is_active });
    }

    qb.orderBy('pm.created_at', 'DESC').skip(offset).take(limit);

    return qb.getMany();
  }

  async addPatientMedication(
    patientId: string,
    dto: CreatePatientMedicationDto,
  ) {
    const medication = await this.medicationRepo.findOne({
      where: { medication_id: dto.medication_id },
    });

    if (!medication) {
      throw new NotFoundException('Medication not found');
    }

    await this.ensureActiveMedicationIsNotDuplicate(
      patientId,
      dto.medication_id,
    );

    const interactions =
      await this.drugInteractionService.checkInteractionsForNewMedication(
        patientId,
        dto.medication_id,
      );

    const highSeverity = interactions.find(
      (i) => i.severity === DrugInteractionSeverity.HIGH,
    );

    if (highSeverity) {
      throw new ConflictException(
        'This medication has a severe interaction with an existing medication',
      );
    }

    const entity = this.patientMedicationRepo.create({
      patient_id: patientId,
      medication_id: dto.medication_id,
      custom_name: dto.custom_name ?? null,
      is_active: dto.is_active ?? true,
    });

    let saved: PatientMedication;
    try {
      saved = await this.patientMedicationRepo.save(entity);
    } catch (error: unknown) {
      if (this.isActiveMedicationUniqueViolation(error)) {
        throw this.duplicateActiveMedicationError();
      }
      throw error;
    }

    return {
      medication: saved,
      interactionWarnings: interactions.filter(
        (i) => i.severity !== DrugInteractionSeverity.HIGH,
      ),
    };
  }

  async updatePatientMedication(
    patientId: string,
    patientMedicationId: string,
    dto: UpdatePatientMedicationDto,
  ) {
    const entity = await this.getPatientMedicationOrFail(
      patientId,
      patientMedicationId,
    );

    if (
      dto.medication_id !== undefined &&
      dto.medication_id !== entity.medication_id
    ) {
      const medication = await this.medicationRepo.findOne({
        where: { medication_id: dto.medication_id },
      });

      if (!medication) {
        throw new NotFoundException('Medication not found');
      }

      await this.ensureActiveMedicationIsNotDuplicate(
        patientId,
        dto.medication_id,
        patientMedicationId,
      );

      const interactions =
        await this.drugInteractionService.checkInteractionsForNewMedication(
          patientId,
          dto.medication_id,
        );

      const highSeverity = interactions.find(
        (i) => i.severity === DrugInteractionSeverity.HIGH,
      );

      if (highSeverity) {
        throw new ConflictException(
          'This medication has a severe interaction with an existing medication',
        );
      }

      entity.medication_id = dto.medication_id;
    }

    if (dto.custom_name !== undefined) {
      entity.custom_name = dto.custom_name;
    }

    if (dto.is_active !== undefined) {
      if (dto.is_active === true) {
        await this.ensureActiveMedicationIsNotDuplicate(
          patientId,
          entity.medication_id,
          patientMedicationId,
        );
      }

      entity.is_active = dto.is_active;
    }

    try {
      return await this.patientMedicationRepo.save(entity);
    } catch (error: unknown) {
      if (this.isActiveMedicationUniqueViolation(error)) {
        throw this.duplicateActiveMedicationError();
      }
      throw error;
    }
  }

  /**
   * Safe delete
   * به جای حذف واقعی، دارو را غیرفعال می‌کنیم.
   */
  async deletePatientMedication(
    patientId: string,
    patientMedicationId: string,
  ) {
    const entity = await this.getPatientMedicationOrFail(
      patientId,
      patientMedicationId,
    );

    entity.is_active = false;

    await this.patientMedicationRepo.save(entity);

    return { deleted: true };
  }

  /**
   * Simple adherence analytics
   */
  async getMedicationAdherence(
    patientId: string,
    patientMedicationId: string,
    days = 30,
  ) {
    await this.getPatientMedicationOrFail(patientId, patientMedicationId);

    const numericDays = Number(days);

    if (!Number.isFinite(numericDays)) {
      throw new BadRequestException('days must be a valid number');
    }

    const safeDays = Math.min(Math.max(Math.floor(numericDays), 1), 365);
    const since = new Date(Date.now() - safeDays * 24 * 60 * 60 * 1000);

    const logs = await this.intakeLogRepo
      .createQueryBuilder('log')
      .where('log.patient_medication_id = :pm', { pm: patientMedicationId })
      .andWhere('log.expected_at >= :since', { since })
      .orderBy('log.expected_at', 'ASC')
      .getMany();

    const total = logs.length;

    const taken = logs.filter(
      (l) => l.status === MedicationIntakeStatus.TAKEN,
    ).length;

    const missed = logs.filter(
      (l) => l.status === MedicationIntakeStatus.MISSED,
    ).length;

    const skipped = logs.filter(
      (l) => l.status === MedicationIntakeStatus.SKIPPED,
    ).length;

    const adherence_rate =
      total === 0 ? 0 : Number(((taken / total) * 100).toFixed(2));

    let adherence_status: 'EXCELLENT' | 'GOOD' | 'FAIR' | 'POOR';

    if (adherence_rate >= 95) {
      adherence_status = 'EXCELLENT';
    } else if (adherence_rate >= 80) {
      adherence_status = 'GOOD';
    } else if (adherence_rate >= 60) {
      adherence_status = 'FAIR';
    } else {
      adherence_status = 'POOR';
    }

    let risk_level: 'LOW' | 'MEDIUM' | 'HIGH';

    if (adherence_rate >= 80) {
      risk_level = 'LOW';
    } else if (adherence_rate >= 60) {
      risk_level = 'MEDIUM';
    } else {
      risk_level = 'HIGH';
    }

    return {
      period_days: safeDays,
      total_logs: total,
      taken,
      missed,
      skipped,
      adherence_rate,
      adherence_status,
      risk_level,
    };
  }

  async ensureActiveMedicationIsNotDuplicate(
    patientId: string,
    medicationId: string,
    excludePatientMedicationId?: string,
  ): Promise<void> {
    const qb = this.patientMedicationRepo
      .createQueryBuilder('pm')
      .where('pm.patient_id = :patientId', { patientId })
      .andWhere('pm.medication_id = :medicationId', { medicationId })
      .andWhere('pm.is_active = true');

    if (excludePatientMedicationId) {
      qb.andWhere('pm.patient_medication_id != :excludeId', {
        excludeId: excludePatientMedicationId,
      });
    }

    const exists = await qb.getExists();

    if (exists) {
      throw this.duplicateActiveMedicationError();
    }
  }
}
