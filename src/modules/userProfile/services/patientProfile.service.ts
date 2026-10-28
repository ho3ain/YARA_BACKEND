import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';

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

  private isUniqueViolation(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === '23505'
    );
  }

  async getPatientMe(user_id: string) {
    const patient = await this.patientRepo.findOne({
      where: { user_id },
    });

    if (!patient) {
      throw new NotFoundException({
        error_code: 'PATIENT_PROFILE_REQUIRED',
        message: 'Patient profile not found',
      });
    }

    return patient;
  }

  async createSelfPatient(user_id: string, dto: UpdatePatientProfileDto) {
    const existing = await this.patientRepo.findOne({ where: { user_id } });
    if (existing) {
      throw new ConflictException('Self patient profile already exists');
    }

    // B-FIX: the shared DTO made names optional for true-PATCH semantics —
    // CREATE keeps its contract honestly: a self profile starts with a name.
    if (!dto.first_name?.trim() || !dto.last_name?.trim()) {
      throw new BadRequestException(
        'first_name and last_name are required to create the self profile',
      );
    }

    const patient = this.patientRepo.create({
      ...dto,
      user_id,
      is_self: true,
      date_of_birth: dto.date_of_birth ? new Date(dto.date_of_birth) : null,
    });

    try {
      return await this.patientRepo.save(patient);
    } catch (error: unknown) {
      if (this.isUniqueViolation(error)) {
        throw new ConflictException('Self patient profile already exists');
      }
      throw error;
    }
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

    const { date_of_birth, ...profileFields } = dto;
    const updateData: QueryDeepPartialEntity<Patient> = {
      ...profileFields,
      ...(date_of_birth ? { date_of_birth: new Date(date_of_birth) } : {}),
    };

    await this.patientRepo.update(
      { patient_id: patient.patient_id },
      updateData,
    );

    this.profileEvents.emitPatientProfileUpdated({
      patient_id: patient.patient_id,
      updated_fields: Object.keys(dto),
      timestamp: new Date(),
    });

    return this.patientRepo.findOne({
      where: { patient_id: patient.patient_id },
    });
  }
}
