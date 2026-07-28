import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Patient } from '../../../entities/user-profiles/patient.entity';
import { UpdatePatientProfileDto } from '../dto/update-patient-profile.dto';
import { ProfileEventsService } from './profileEvents.service';
import { ProfileCompletionService } from './profileCompletion.service';

@Injectable()
export class PatientProfileService {
  constructor(
    @InjectRepository(Patient)
    private readonly patientRepo: Repository<Patient>,

    private readonly profileEvents: ProfileEventsService,

    private readonly completionService: ProfileCompletionService,
  ) {}

  async getPatientMe(user_id: string) {
    const patient = await this.patientRepo.findOne({
      where: { user_id, is_self: true },
    });

    if (!patient) {
      throw new NotFoundException('Patient profile not found');
    }

    return patient;
  }

  async getPatientProfileWithCompletion(user_id: string) {
    const patient = await this.getPatientMe(user_id);

    const completion = this.completionService.calculate(patient);

    return {
      patient,
      profile_completion: completion,
    };
  }

  async updatePatientMe(user_id: string, dto: UpdatePatientProfileDto) {
    const patient = await this.getPatientMe(user_id);

    const updateData: any = { ...dto };

    if (dto.date_of_birth) {
      updateData.date_of_birth = new Date(dto.date_of_birth);
    }

    await this.patientRepo.update(
      { patient_id: patient.patient_id },
      updateData,
    );

    await this.profileEvents.emitPatientProfileUpdated({
      patient_id: patient.patient_id,
      updated_fields: Object.keys(dto),
      timestamp: new Date(),
    });

    return this.patientRepo.findOne({
      where: { patient_id: patient.patient_id },
    });
  }
}
