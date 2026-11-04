import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';

import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';

import { DrugInteractionService } from './drugInteraction.service';
import { DrugInteractionSeverity } from '../../../entities/medication/drug-interaction.entity';

import { Medication } from '../../../entities/medication/medication.entity';
import { MedicationPlan } from '../../../entities/medication/medication-plan.entity';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';
import { MedicationPlanReminderSyncService } from './medicationPlanReminderSync.service';
import { MedicationAdherenceAnalyticsService } from '../../medication-adherence/services/medicationAdherenceAnalytics.service';
import { RlsContextService } from '../../security/services/rls-context.service';

import { CreatePatientMedicationDto } from '../dto/create-patient-medication.dto';
import { UpdatePatientMedicationDto } from '../dto/update-patient-medication.dto';

@Injectable()
export class PatientMedicationService {
  constructor(
    @InjectRepository(PatientMedication)
    private readonly patientMedicationRepo: Repository<PatientMedication>,

    @InjectRepository(Medication)
    private readonly medicationRepo: Repository<Medication>,

    private readonly drugInteractionService: DrugInteractionService,

    private readonly adherenceAnalytics: MedicationAdherenceAnalyticsService,

    // Optional only to preserve older direct unit-test construction. The
    // production MedicationModule registers both collaborators, so an
    // inactive PatientMedication cannot leave future plan reminders armed.
    @Optional()
    @InjectRepository(MedicationPlan)
    private readonly medicationPlanRepo?: Repository<MedicationPlan>,

    @Optional()
    private readonly reminderSync?: MedicationPlanReminderSyncService,

    /**
     * `medication.patient_medications` is protected by row-level security
     * (1799600000000). Every read/write therefore runs inside a transaction that
     * carries the authenticated actor, and uses that transaction's repository.
     */
    @Optional()
    private readonly rls?: RlsContextService,
  ) {}

  /**
   * Runs `work` with the medication-record repository bound to the caller's RLS
   * actor. When the context service is absent (older unit tests that construct
   * this class directly) the legacy repository is used unchanged.
   */
  private async withActorRepo<T>(
    work: (
      repo: Repository<PatientMedication>,
      manager?: EntityManager,
    ) => Promise<T>,
  ): Promise<T> {
    if (!this.rls) return work(this.patientMedicationRepo, undefined);
    return this.rls.withActor((manager: EntityManager) =>
      work(manager.getRepository(PatientMedication), manager),
    );
  }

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

  private async cancelLinkedPlanReminders(
    patientMedicationId: string,
  ): Promise<void> {
    if (!this.medicationPlanRepo || !this.reminderSync) return;
    const plans = await this.medicationPlanRepo.find({
      where: { patient_medication_id: patientMedicationId },
      select: ['plan_id'],
    });
    for (const plan of plans) {
      await this.reminderSync.cancelForPlan(plan.plan_id);
    }
  }

  private async resyncLinkedPlanReminders(
    patientId: string,
    patientMedicationId: string,
  ): Promise<void> {
    if (!this.medicationPlanRepo || !this.reminderSync) return;
    const plans = await this.medicationPlanRepo.find({
      where: { patient_medication_id: patientMedicationId },
    });
    for (const plan of plans) {
      await this.reminderSync.sync(plan, patientId);
    }
  }

  private async syncLinkedPlanReminderMetadata(
    medication: PatientMedication,
  ): Promise<void> {
    if (
      !this.medicationPlanRepo ||
      !this.reminderSync ||
      typeof this.reminderSync.syncMetadata !== 'function'
    ) {
      return;
    }
    const plans = await this.medicationPlanRepo.find({
      where: { patient_medication_id: medication.patient_medication_id },
    });
    for (const plan of plans) {
      await this.reminderSync.syncMetadata(
        plan,
        medication.critical_reminder_enabled === true,
      );
    }
  }

  private assertExpectedUpdatedAt(
    entity: PatientMedication,
    expectedUpdatedAt?: string,
  ): void {
    if (!expectedUpdatedAt) return;
    const expected = Date.parse(expectedUpdatedAt);
    const actual = new Date(entity.updated_at).getTime();
    if (!Number.isFinite(expected) || expected !== actual) {
      throw new ConflictException(
        'Patient medication changed on the server since it was last read',
      );
    }
  }

  private normalizeIntakeAdvice(
    value: string | null | undefined,
  ): string | null {
    if (value === undefined || value === null) return null;
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
  }

  private isClientIdUniqueViolation(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === '23505' &&
      (!('constraint' in error) ||
        error.constraint === 'UQ_patient_medications_client_id')
    );
  }

  /**
   * Resolve an offline-first retry by its stable client identity. The
   * lookup is deliberately patient-scoped: a client_id minted for another
   * patient is a conflict, never a cross-patient lookup result.
   */
  private async findByClientId(
    repo: Repository<PatientMedication>,
    patientId: string,
    clientId: string,
  ): Promise<PatientMedication | null> {
    const existing = await repo.findOne({
      where: { client_id: clientId },
      relations: ['medication'],
    });
    if (!existing) return null;
    if (existing.patient_id !== patientId) {
      throw new ConflictException(
        'client_id already belongs to another patient medication',
      );
    }
    return existing;
  }

  async getPatientMedicationOrFail(
    patientId: string,
    patientMedicationId: string,
  ): Promise<PatientMedication> {
    return this.withActorRepo((repo) =>
      this.getPatientMedicationOrFailWith(repo, patientId, patientMedicationId),
    );
  }

  private async getPatientMedicationOrFailWith(
    repo: Repository<PatientMedication>,
    patientId: string,
    patientMedicationId: string,
  ): Promise<PatientMedication> {
    const entity = await repo.findOne({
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

    return this.withActorRepo((repo) => buildQuery(repo));

    function buildQuery(repo: Repository<PatientMedication>) {
      const qb = repo
        .createQueryBuilder('pm')
        .leftJoinAndSelect('pm.medication', 'med')
        .where('pm.patient_id = :patientId', { patientId });

      if (query.is_active !== undefined) {
        qb.andWhere('pm.is_active = :active', { active: query.is_active });
      }

      qb.orderBy('pm.created_at', 'DESC').skip(offset).take(limit);

      return qb.getMany();
    }
  }

  async addPatientMedication(
    patientId: string,
    dto: CreatePatientMedicationDto,
  ) {
    return this.withActorRepo((repo, manager) =>
      this.addPatientMedicationWith(repo, patientId, dto, manager),
    );
  }

  private async addPatientMedicationWith(
    repo: Repository<PatientMedication>,
    patientId: string,
    dto: CreatePatientMedicationDto,
    manager?: EntityManager,
  ) {
    if (dto.client_id) {
      const existing = await this.findByClientId(
        repo,
        patientId,
        dto.client_id,
      );
      if (existing) {
        return { medication: existing, interactionWarnings: [] };
      }
    }

    if (dto.medication_id) {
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
          manager,
        );

      const highSeverity = interactions.find(
        (i) => i.severity === DrugInteractionSeverity.HIGH,
      );

      if (highSeverity) {
        throw new ConflictException(
          'This medication has a severe interaction with an existing medication',
        );
      }
    } else if (dto.custom_name) {
      // Check duplicate custom medication
      const existing = await repo
        .createQueryBuilder('pm')
        .where('pm.patient_id = :patientId', { patientId })
        .andWhere('pm.is_active = true')
        .andWhere('pm.medication_id IS NULL')
        .andWhere('LOWER(pm.custom_name) = LOWER(:custom_name)', {
          custom_name: dto.custom_name,
        })
        .getOne();

      if (existing) {
        throw new ConflictException(
          'Patient already has an active custom medication with this name',
        );
      }
    } else {
      throw new ConflictException(
        'Either medication_id or custom_name must be provided',
      );
    }

    const entity = repo.create({
      patient_id: patientId,
      client_id: dto.client_id || null,
      medication_id: dto.medication_id || null,
      custom_name: dto.custom_name ?? null,
      is_active: dto.is_active ?? true,
      condition_state: dto.condition_state || 'CATALOG',
      condition_id: dto.condition_id || null,
      condition_custom: dto.condition_custom || null,
      intake_advice: this.normalizeIntakeAdvice(dto.intake_advice),
      appearance_icon: dto.appearance_icon ?? null,
      appearance_color: dto.appearance_color ?? null,
      critical_reminder_enabled: dto.critical_reminder_enabled ?? false,
    });

    let saved: PatientMedication;
    try {
      saved = await repo.save(entity);
    } catch (error: unknown) {
      if (dto.client_id && this.isClientIdUniqueViolation(error)) {
        const existing = await this.findByClientId(
          repo,
          patientId,
          dto.client_id,
        );
        if (existing) {
          return { medication: existing, interactionWarnings: [] };
        }
      }
      if (this.isActiveMedicationUniqueViolation(error)) {
        throw this.duplicateActiveMedicationError();
      }
      throw error;
    }

    return {
      medication: saved,
      interactionWarnings: [],
    };
  }

  async updatePatientMedication(
    patientId: string,
    patientMedicationId: string,
    dto: UpdatePatientMedicationDto,
  ) {
    return this.withActorRepo((repo) =>
      this.updatePatientMedicationWith(
        repo,
        patientId,
        patientMedicationId,
        dto,
      ),
    );
  }

  private async updatePatientMedicationWith(
    repo: Repository<PatientMedication>,
    patientId: string,
    patientMedicationId: string,
    dto: UpdatePatientMedicationDto,
  ) {
    const entity = await this.getPatientMedicationOrFailWith(
      repo,
      patientId,
      patientMedicationId,
    );
    this.assertExpectedUpdatedAt(entity, dto.expected_updated_at);
    const wasActive = entity.is_active;
    const previousCritical = entity.critical_reminder_enabled === true;

    if (
      dto.medication_id !== undefined &&
      dto.medication_id !== entity.medication_id
    ) {
      if (dto.medication_id) {
        const medication = await this.medicationRepo.findOne({
          where: { medication_id: dto.medication_id },
        });

        if (!medication) {
          throw new NotFoundException('Medication not found');
        }

        await this.ensureActiveMedicationIsNotDuplicateWith(
          repo,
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
      }
      entity.medication_id = dto.medication_id || null;
    }

    if (dto.custom_name !== undefined) {
      entity.custom_name = dto.custom_name || null;
    }

    if (dto.condition_state !== undefined) {
      entity.condition_state = dto.condition_state;
    }
    if (dto.condition_id !== undefined) {
      entity.condition_id = dto.condition_id || null;
    }
    if (dto.condition_custom !== undefined) {
      entity.condition_custom = dto.condition_custom || null;
    }
    if (dto.intake_advice !== undefined) {
      entity.intake_advice = this.normalizeIntakeAdvice(dto.intake_advice);
    }
    if (dto.appearance_icon !== undefined) {
      entity.appearance_icon = dto.appearance_icon;
    }
    if (dto.appearance_color !== undefined) {
      entity.appearance_color = dto.appearance_color;
    }
    if (dto.critical_reminder_enabled !== undefined) {
      entity.critical_reminder_enabled = dto.critical_reminder_enabled;
    }

    if (dto.is_active !== undefined) {
      if (dto.is_active === true) {
        if (entity.medication_id) {
          await this.ensureActiveMedicationIsNotDuplicateWith(
            repo,
            patientId,
            entity.medication_id,
            patientMedicationId,
          );
        } else if (entity.custom_name) {
          const existing = await repo
            .createQueryBuilder('pm')
            .where('pm.patient_id = :patientId', { patientId })
            .andWhere('pm.is_active = true')
            .andWhere('pm.medication_id IS NULL')
            .andWhere('LOWER(pm.custom_name) = LOWER(:custom_name)', {
              custom_name: entity.custom_name,
            })
            .andWhere('pm.patient_medication_id != :id', {
              id: patientMedicationId,
            })
            .getOne();

          if (existing) {
            throw new ConflictException(
              'Patient already has an active custom medication with this name',
            );
          }
        }
      }

      entity.is_active = dto.is_active;
    }

    let saved: PatientMedication;
    try {
      if (dto.expected_updated_at) {
        // The preceding read is not a concurrency guard by itself: another
        // device can save between that read and repo.save(). Use a single
        // patient-scoped compare-and-swap and write only requested fields.
        // Postgres timestamps have microseconds but JS Dates carry milliseconds;
        // compare at JS precision, and advance by at least 1ms so even two
        // writes inside one millisecond get distinct version tokens.
        const changes: Record<string, unknown> = {};
        for (const field of [
          'medication_id',
          'custom_name',
          'condition_state',
          'condition_id',
          'condition_custom',
          'intake_advice',
          'appearance_icon',
          'appearance_color',
          'critical_reminder_enabled',
          'is_active',
        ] as const) {
          if (dto[field] !== undefined) changes[field] = entity[field];
        }
        const result = await repo
          .createQueryBuilder()
          .update(PatientMedication)
          .set({
            ...changes,
            updated_at: () =>
              `GREATEST(date_trunc('milliseconds', clock_timestamp()), date_trunc('milliseconds', "updated_at") + interval '1 millisecond')`,
          })
          .where('patient_medication_id = :id AND patient_id = :patientId', {
            id: patientMedicationId,
            patientId,
          })
          .andWhere(
            `date_trunc('milliseconds', "updated_at") = date_trunc('milliseconds', CAST(:expected AS timestamptz))`,
            {
              expected: dto.expected_updated_at,
            },
          )
          .returning('*')
          .execute();
        const rows: Partial<PatientMedication>[] = Array.isArray(result.raw)
          ? (result.raw as Partial<PatientMedication>[])
          : [];
        if (result.affected !== 1 || !rows[0]) {
          throw new ConflictException(
            'Patient medication changed on the server since it was last read',
          );
        }
        saved = Object.assign(entity, rows[0]);
      } else {
        // Legacy clients without a version retain their established behaviour.
        saved = await repo.save(entity);
      }
    } catch (error: unknown) {
      if (this.isActiveMedicationUniqueViolation(error)) {
        throw this.duplicateActiveMedicationError();
      }
      throw error;
    }

    // A deactivated medication must not keep producing future doses just
    // because its plans remain rows for history. Reactivation restores the
    // same plans through the canonical reminder sync (PRN stays unscheduled).
    if (dto.is_active === false) {
      await this.cancelLinkedPlanReminders(patientMedicationId);
    } else if (dto.is_active === true && !wasActive) {
      await this.resyncLinkedPlanReminders(patientId, patientMedicationId);
    } else if (
      saved.is_active &&
      previousCritical !== (saved.critical_reminder_enabled === true)
    ) {
      // A presentation-only preference must update future notifications
      // without cancelling/regenerating the medication occurrences.
      await this.syncLinkedPlanReminderMetadata(saved);
    }
    return saved;
  }

  /**
   * Safe delete
   * به جای حذف واقعی، دارو را غیرفعال می‌کنیم.
   */
  async deletePatientMedication(
    patientId: string,
    patientMedicationId: string,
  ) {
    return this.withActorRepo((repo) =>
      this.deletePatientMedicationWith(repo, patientId, patientMedicationId),
    );
  }

  private async deletePatientMedicationWith(
    repo: Repository<PatientMedication>,
    patientId: string,
    patientMedicationId: string,
  ) {
    const entity = await this.getPatientMedicationOrFailWith(
      repo,
      patientId,
      patientMedicationId,
    );

    entity.is_active = false;

    await repo.save(entity);
    // Retry-safe: deleting an already inactive medication still re-runs
    // this idempotent sweep in case a previous cancellation attempt failed
    // after the soft-delete had already been persisted.
    await this.cancelLinkedPlanReminders(patientMedicationId);

    return { deleted: true };
  }

  /** Canonical adherence analytics delegated to MedicationAdherence projection. */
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
    const to = new Date();
    const from = new Date(to.getTime() - safeDays * 24 * 60 * 60 * 1000);
    const summary = await this.adherenceAnalytics.getPeriodSummary(
      patientMedicationId,
      from,
      to,
    );
    const risk_level =
      summary.score >= 80 ? 'LOW' : summary.score >= 60 ? 'MEDIUM' : 'HIGH';

    return {
      period_days: safeDays,
      total_logs: summary.total,
      taken: summary.taken,
      late: summary.late,
      missed: summary.missed,
      skipped: summary.skipped,
      pending: summary.pending,
      adherence_rate: summary.score,
      adherence_status: summary.level,
      risk_level,
    };
  }

  async ensureActiveMedicationIsNotDuplicate(
    patientId: string,
    medicationId: string,
    excludePatientMedicationId?: string,
  ): Promise<void> {
    return this.withActorRepo((repo) =>
      this.ensureActiveMedicationIsNotDuplicateWith(
        repo,
        patientId,
        medicationId,
        excludePatientMedicationId,
      ),
    );
  }

  private async ensureActiveMedicationIsNotDuplicateWith(
    repo: Repository<PatientMedication>,
    patientId: string,
    medicationId: string,
    excludePatientMedicationId?: string,
  ): Promise<void> {
    const qb = repo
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
