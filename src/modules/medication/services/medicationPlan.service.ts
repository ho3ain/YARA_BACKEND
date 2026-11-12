import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DeepPartial, Repository } from 'typeorm';
import { MedicationPlan } from '../../../entities/medication/medication-plan.entity';
import { DateTime } from 'luxon';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import {
  MedicationPlanType,
  normalizeMedicationIntervalUnit,
  normalizeMedicationPlanType,
  normalizeSpecificDays,
  validateMedicationSchedule,
} from '../contracts/medication-plan-schedule.contract';
import {
  normalizeTimeOfDay,
  validateDoseQuantity,
} from '../contracts/medication-plan-reminder.mapper';
import { CreateMedicationPlanDto } from '../dto/create-medication-plan.dto';
import { UpdateMedicationPlanDto } from '../dto/update-medication-plan.dto';
import { PatientMedicationService } from './patientMedication.service';
import { MedicationPlanReminderSyncService } from './medicationPlanReminderSync.service';

@Injectable()
export class MedicationPlanService {
  constructor(
    @InjectRepository(MedicationPlan)
    private readonly medicationPlanRepo: Repository<MedicationPlan>,
    @InjectRepository(Patient)
    private readonly patientRepo: Repository<Patient>,
    private readonly patientMedicationService: PatientMedicationService,
    private readonly reminderSync: MedicationPlanReminderSyncService,
  ) {}

  /**
   * Canonical schedule normalization (backend = source of truth):
   *  - weekday values -> ISO '1'..'7'
   *  - times -> strict HH:mm (400 otherwise)
   *  - dose -> positive quantity + unit (400 otherwise)
   *  - full per-mode validation via validateMedicationSchedule
   */
  private normalizeSchedule(
    input: CreateMedicationPlanDto | UpdateMedicationPlanDto,
    existing?: MedicationPlan,
  ) {
    const planType = normalizeMedicationPlanType(
      input.plan_type ?? existing?.plan_type,
    );
    if (!planType)
      throw new BadRequestException('Unsupported medication plan type');

    const rawUnit = input.frequency_unit ?? existing?.frequency_unit;
    const frequencyUnit = rawUnit
      ? normalizeMedicationIntervalUnit(rawUnit)
      : null;
    if (rawUnit && !frequencyUnit) {
      throw new BadRequestException('Unsupported medication interval unit');
    }

    const rawDays = input.specific_days ?? existing?.specific_days ?? null;
    const specificDays = rawDays ? normalizeSpecificDays(rawDays) : null;
    if (rawDays && !specificDays) {
      throw new BadRequestException(
        "specific_days must be ISO weekdays '1'..'7' or mon..sun",
      );
    }

    const rawTimes = input.time_of_day ?? existing?.time_of_day ?? null;
    const times = rawTimes
      ? rawTimes.map((t) => normalizeTimeOfDay(t).slice(0, 5)).sort()
      : null;

    const weekendExplicit =
      input.weekend_days !== undefined ||
      input.weekend_time_of_day !== undefined;
    const rawWeekendDays =
      input.weekend_days === null
        ? null
        : (input.weekend_days ?? existing?.weekend_days ?? null);
    const weekendDays = rawWeekendDays
      ? normalizeSpecificDays(rawWeekendDays)
      : null;
    if (rawWeekendDays && !weekendDays) {
      throw new BadRequestException(
        "weekend_days must be ISO weekdays '1'..'7' or mon..sun",
      );
    }
    const rawWeekendTimes =
      input.weekend_time_of_day === null
        ? null
        : (input.weekend_time_of_day ?? existing?.weekend_time_of_day ?? null);
    const weekendTimes = rawWeekendTimes
      ? rawWeekendTimes.map((t) => normalizeTimeOfDay(t).slice(0, 5)).sort()
      : null;

    const dose =
      input.quantity_per_dose !== undefined
        ? input.quantity_per_dose
        : (existing?.quantity_per_dose ?? null);
    validateDoseQuantity(dose);

    const schedule = {
      plan_type: planType,
      frequency_count:
        input.frequency_count ?? existing?.frequency_count ?? null,
      frequency_unit: frequencyUnit,
      specific_days: specificDays,
      time_of_day: times,
      weekend_days: weekendDays,
      weekend_time_of_day: weekendTimes,
      cycle_on_days: input.cycle_on_days ?? existing?.cycle_on_days ?? null,
      cycle_off_days: input.cycle_off_days ?? existing?.cycle_off_days ?? null,
    };
    // Switching to a plan type that cannot use weekend times clears a merely
    // inherited override. An explicitly supplied override is rejected by
    // validation below rather than silently ignored.
    if (
      !weekendExplicit &&
      (planType === MedicationPlanType.INTERVAL ||
        planType === MedicationPlanType.AS_NEEDED)
    ) {
      schedule.weekend_days = null;
      schedule.weekend_time_of_day = null;
    }
    validateMedicationSchedule(schedule);

    // Persist only fields belonging to the selected plan type. Without this
    // step, an update that changes type would retain frequency/weekday/cycle
    // values from the previous schedule even though they no longer apply.
    if (planType !== MedicationPlanType.INTERVAL) {
      schedule.frequency_count = null;
      schedule.frequency_unit = null;
    }
    if (planType !== MedicationPlanType.SPECIFIC_DAYS) {
      schedule.specific_days = null;
    }
    if (planType !== MedicationPlanType.CYCLIC) {
      schedule.cycle_on_days = null;
      schedule.cycle_off_days = null;
    }
    if (planType === MedicationPlanType.AS_NEEDED) {
      schedule.time_of_day = null;
    }
    if (
      planType === MedicationPlanType.INTERVAL ||
      planType === MedicationPlanType.AS_NEEDED
    ) {
      schedule.weekend_days = null;
      schedule.weekend_time_of_day = null;
    }

    return { ...schedule, quantity_per_dose: dose };
  }

  private isClientIdUniqueViolation(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === '23505' &&
      (!('constraint' in error) ||
        error.constraint === 'UQ_medication_plans_client_id')
    );
  }

  /**
   * Resolve a retried offline creation without creating a second plan.
   * Ownership is proven through the existing plan's PatientMedication;
   * a client_id attached to another medication/patient is a conflict.
   */
  private async findByClientId(
    patientId: string,
    patientMedicationId: string,
    clientId: string,
  ): Promise<MedicationPlan | null> {
    const existing = await this.medicationPlanRepo.findOne({
      where: { client_id: clientId },
    });
    if (!existing) return null;
    await this.patientMedicationService.getPatientMedicationOrFail(
      patientId,
      existing.patient_medication_id,
    );
    if (existing.patient_medication_id !== patientMedicationId) {
      throw new ConflictException(
        'client_id already belongs to another medication plan',
      );
    }
    return existing;
  }

  private assertPlanDateRange(start: Date, end: Date | null): void {
    if (!end) return;
    const startDay = start.toISOString().slice(0, 10);
    const endDay = end.toISOString().slice(0, 10);
    if (endDay < startDay) {
      throw new BadRequestException('end_date must not be before start_date');
    }
  }

  /** Default start date = today in the patient's timezone. */
  private async defaultStartDate(patientId: string): Promise<Date> {
    const patient = await this.patientRepo.findOne({
      where: { patient_id: patientId },
      select: ['patient_id', 'timezone'],
    });
    const tz = patient?.timezone?.trim() || 'Asia/Tehran';
    return new Date(
      DateTime.now().setZone(tz).toFormat('yyyy-MM-dd') + 'T00:00:00Z',
    );
  }

  async createMedicationPlan(patientId: string, dto: CreateMedicationPlanDto) {
    const pm = await this.patientMedicationService.getPatientMedicationOrFail(
      patientId,
      dto.patient_medication_id,
    );
    if (dto.client_id) {
      const existing = await this.findByClientId(
        patientId,
        pm.patient_medication_id,
        dto.client_id,
      );
      if (existing) {
        // A prior attempt may have persisted the plan but failed before its
        // reminder horizon was generated. Reminder sync is idempotent, so
        // replaying it repairs that partial state without duplicating rows.
        await this.reminderSync.sync(
          existing,
          patientId,
          pm.critical_reminder_enabled === true,
        );
        return existing;
      }
    }
    const schedule = this.normalizeSchedule(dto);
    const startDate = dto.start_date
      ? new Date(dto.start_date)
      : await this.defaultStartDate(patientId);
    const endDate = dto.end_date ? new Date(dto.end_date) : null;
    this.assertPlanDateRange(startDate, endDate);
    const entity = this.medicationPlanRepo.create({
      ...dto,
      ...schedule,
      client_id: dto.client_id ?? null,
      patient_medication_id: pm.patient_medication_id,
      start_date: startDate,
      end_date: endDate,
      condition: dto.condition ?? null,
      expected_at: null,
    } as DeepPartial<MedicationPlan>);
    let saved: MedicationPlan;
    try {
      saved = await this.medicationPlanRepo.save(entity);
    } catch (error: unknown) {
      if (dto.client_id && this.isClientIdUniqueViolation(error)) {
        const existing = await this.findByClientId(
          patientId,
          pm.patient_medication_id,
          dto.client_id,
        );
        if (existing) {
          await this.reminderSync.sync(
            existing,
            patientId,
            pm.critical_reminder_enabled === true,
          );
          return existing;
        }
      }
      throw error;
    }

    // The persisted schedule is the source of truth: link it to the
    // canonical reminder engine (creates Reminder + occurrences).
    await this.reminderSync.sync(
      saved,
      patientId,
      pm.critical_reminder_enabled === true,
    );
    return saved;
  }

  async listMedicationPlans(patientId: string) {
    return this.medicationPlanRepo
      .createQueryBuilder('plan')
      .leftJoinAndSelect('plan.patient_medication', 'pm')
      .leftJoinAndSelect('pm.medication', 'med')
      .where('pm.patient_id = :patientId', { patientId })
      .orderBy('plan.created_at', 'DESC')
      .getMany();
  }

  async updateMedicationPlan(
    patientId: string,
    planId: string,
    dto: UpdateMedicationPlanDto,
  ) {
    const plan = await this.medicationPlanRepo.findOne({
      where: { plan_id: planId },
    });
    if (!plan) throw new NotFoundException('Medication plan not found');

    await this.patientMedicationService.getPatientMedicationOrFail(
      patientId,
      plan.patient_medication_id,
    );
    if (dto.expected_updated_at) {
      const expected = Date.parse(dto.expected_updated_at);
      const actual = new Date(plan.updated_at).getTime();
      if (!Number.isFinite(expected) || expected !== actual) {
        throw new ConflictException(
          'Medication plan changed on the server since it was last read',
        );
      }
    }
    if (
      dto.patient_medication_id &&
      dto.patient_medication_id !== plan.patient_medication_id
    ) {
      await this.patientMedicationService.getPatientMedicationOrFail(
        patientId,
        dto.patient_medication_id,
      );
      plan.patient_medication_id = dto.patient_medication_id;
    }

    const { expected_updated_at: _expectedUpdatedAt, ...planDto } = dto;
    const schedule = this.normalizeSchedule(planDto, plan);
    const effectiveStart = dto.start_date
      ? new Date(dto.start_date)
      : new Date(plan.start_date);
    const hasEndDate = Object.prototype.hasOwnProperty.call(dto, 'end_date');
    const effectiveEnd = hasEndDate
      ? dto.end_date
        ? new Date(dto.end_date)
        : null
      : plan.end_date
        ? new Date(plan.end_date)
        : null;
    this.assertPlanDateRange(effectiveStart, effectiveEnd);
    Object.assign(plan, schedule, {
      ...(dto.start_date ? { start_date: new Date(dto.start_date) } : {}),
      ...(hasEndDate
        ? { end_date: dto.end_date ? new Date(dto.end_date) : null }
        : {}),
      ...(dto.condition !== undefined ? { condition: dto.condition } : {}),
    });
    const saved = await this.medicationPlanRepo.save(plan);

    // Re-sync the reminder: stale future occurrences are cancelled and the
    // horizon is regenerated from the new schedule (idempotent).
    const ownerMedication =
      await this.patientMedicationService.getPatientMedicationOrFail(
        patientId,
        saved.patient_medication_id,
      );
    await this.reminderSync.sync(
      saved,
      patientId,
      ownerMedication.critical_reminder_enabled === true,
    );
    return saved;
  }

  async deleteMedicationPlan(patientId: string, planId: string) {
    const plan = await this.medicationPlanRepo.findOne({
      where: { plan_id: planId },
    });
    if (!plan) throw new NotFoundException('Medication plan not found');
    await this.patientMedicationService.getPatientMedicationOrFail(
      patientId,
      plan.patient_medication_id,
    );
    await this.medicationPlanRepo.delete({ plan_id: planId });
    // No future notifications after deletion.
    await this.reminderSync.cancelForPlan(planId);
    return { deleted: true };
  }
}
