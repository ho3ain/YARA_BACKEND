import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DeepPartial, Repository } from 'typeorm';
import { MedicationPlan } from '../../../entities/medication/medication-plan.entity';
import {
  normalizeMedicationIntervalUnit,
  normalizeMedicationPlanType,
  validateMedicationSchedule,
} from '../contracts/medication-plan-schedule.contract';
import { CreateMedicationPlanDto } from '../dto/create-medication-plan.dto';
import { UpdateMedicationPlanDto } from '../dto/update-medication-plan.dto';
import { PatientMedicationService } from './patientMedication.service';

@Injectable()
export class MedicationPlanService {
  constructor(
    @InjectRepository(MedicationPlan)
    private readonly medicationPlanRepo: Repository<MedicationPlan>,
    private readonly patientMedicationService: PatientMedicationService,
  ) {}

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

    const schedule = {
      plan_type: planType,
      frequency_count:
        input.frequency_count ?? existing?.frequency_count ?? null,
      frequency_unit: frequencyUnit,
      specific_days: input.specific_days ?? existing?.specific_days ?? null,
      time_of_day: input.time_of_day ?? existing?.time_of_day ?? null,
      cycle_on_days: input.cycle_on_days ?? existing?.cycle_on_days ?? null,
      cycle_off_days: input.cycle_off_days ?? existing?.cycle_off_days ?? null,
    };
    validateMedicationSchedule(schedule);
    return schedule;
  }

  async createMedicationPlan(patientId: string, dto: CreateMedicationPlanDto) {
    const pm = await this.patientMedicationService.getPatientMedicationOrFail(
      patientId,
      dto.patient_medication_id,
    );
    const schedule = this.normalizeSchedule(dto);
    const entity = this.medicationPlanRepo.create({
      ...dto,
      ...schedule,
      patient_medication_id: pm.patient_medication_id,
      start_date: dto.start_date ? new Date(dto.start_date) : new Date(),
      end_date: dto.end_date ? new Date(dto.end_date) : null,
      condition: dto.condition ?? null,
      quantity_per_dose: dto.quantity_per_dose ?? null,
      expected_at: null,
    } as DeepPartial<MedicationPlan>);
    return this.medicationPlanRepo.save(entity);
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

    const schedule = this.normalizeSchedule(dto, plan);
    Object.assign(plan, schedule, {
      ...(dto.start_date ? { start_date: new Date(dto.start_date) } : {}),
      ...(dto.end_date ? { end_date: new Date(dto.end_date) } : {}),
      ...(dto.condition !== undefined ? { condition: dto.condition } : {}),
      ...(dto.quantity_per_dose !== undefined
        ? { quantity_per_dose: dto.quantity_per_dose }
        : {}),
    });
    return this.medicationPlanRepo.save(plan);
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
    return { deleted: true };
  }
}
