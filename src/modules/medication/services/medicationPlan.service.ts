import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { MedicationPlan } from '../../../entities/medication/medication-plan.entity';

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

  async createMedicationPlan(patientId: string, dto: CreateMedicationPlanDto) {
    const pm = await this.patientMedicationService.getPatientMedicationOrFail(
      patientId,
      dto.patient_medication_id,
    );

    const entity = this.medicationPlanRepo.create({
      ...dto,
      patient_medication_id: pm.patient_medication_id,
    });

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

    if (!plan) {
      throw new NotFoundException('Medication plan not found');
    }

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
    }

    Object.assign(plan, dto);

    return this.medicationPlanRepo.save(plan);
  }

  async deleteMedicationPlan(patientId: string, planId: string) {
    const plan = await this.medicationPlanRepo.findOne({
      where: { plan_id: planId },
    });

    if (!plan) {
      throw new NotFoundException('Medication plan not found');
    }

    await this.patientMedicationService.getPatientMedicationOrFail(
      patientId,
      plan.patient_medication_id,
    );

    await this.medicationPlanRepo.delete({ plan_id: planId });

    return { deleted: true };
  }
}
