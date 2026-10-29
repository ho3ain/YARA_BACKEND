import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { MeasurementDefinition } from '../../../entities/measurement/measurement-definition.entity';
import { MeasurementPlan } from '../../../entities/measurement/measurement-plan.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { ReminderCoreService } from '../../reminder-core/services/reminderCore.service';
import {
  planDateOnly,
  planStartAt,
} from '../../reminder-core/utils/planDate.util';
import { MeasurementFrequencyType } from '../enums/measurement-frequency-type.enum';
import { CreateMeasurementPlanDto } from '../dto/create-plan.dto';
import { MeasurementSubjectService } from './measurementSubject.service';
import { MeasurementUnitConversionService } from './measurementUnitConversion.service';
import { MeasurementValidationService } from './measurementValidation.service';

@Injectable()
export class MeasurementPlanService {
  constructor(
    @InjectRepository(MeasurementPlan)
    private readonly planRepo: Repository<MeasurementPlan>,
    @InjectRepository(MeasurementDefinition)
    private readonly definitionRepo: Repository<MeasurementDefinition>,
    private readonly validation: MeasurementValidationService,
    private readonly unitConversion: MeasurementUnitConversionService,
    private readonly subjectService: MeasurementSubjectService,
    private readonly reminderCore: ReminderCoreService,
  ) {}

  async create(
    actorUserId: string,
    patient: Patient,
    dto: CreateMeasurementPlanDto,
  ) {
    this.validation.validateFrequency(dto);
    await this.subjectService.validateLegacyRecipient(
      actorUserId,
      patient.patient_id,
      dto.recipient_id,
    );
    const definition = await this.definitionRepo.findOne({
      where: { id: dto.measurement_definition_id, is_active: true },
    });
    if (!definition)
      throw new NotFoundException('Measurement definition not found');
    const reminderEnabled = dto.reminder_enabled ?? true;
    if (!definition.supports_reminder && reminderEnabled) {
      throw new BadRequestException('Definition does not support reminders');
    }
    await this.unitConversion.assertUnitAllowed(
      definition,
      dto.selected_unit_code,
    );
    const startDate = dto.start_date ? planDateOnly(dto.start_date) : null;
    if (dto.start_date && !startDate) {
      throw new BadRequestException('start_date must use YYYY-MM-DD format');
    }

    const saved = await this.planRepo.save(
      this.planRepo.create({
        created_by_user_id: actorUserId,
        patient_id: patient.patient_id,
        owner_user_id: actorUserId,
        recipient_id: dto.recipient_id ?? null,
        measurement_definition_id: definition.id,
        frequency_type: dto.frequency_type,
        every_x_days: dto.every_x_days ?? null,
        week_days: dto.week_days ?? null,
        times_of_day: dto.times_of_day ?? null,
        selected_unit_code: dto.selected_unit_code,
        target_config: dto.target_config ?? null,
        reminder_enabled: reminderEnabled,
        start_date: startDate,
      }),
    );

    if (saved.reminder_enabled) {
      await this.reminderCore.createReminder({
        patient_id: patient.patient_id,
        created_by_user_id: actorUserId,
        entity_type: 'measurement_plan',
        entity_id: saved.id,
        schedule_config: {
          type: saved.frequency_type,
          times: saved.times_of_day ?? undefined,
          every_x_days: saved.every_x_days ?? undefined,
          week_days: saved.week_days ?? undefined,
          start_at: planStartAt(
            saved.start_date,
            saved.frequency_type === MeasurementFrequencyType.EVERY_X_DAYS
              ? [...(saved.times_of_day ?? [])].sort()[0]
              : undefined,
          ),
        },
        timezone: patient.timezone,
        metadata: {
          title: definition.display_name,
          value_type: definition.value_type,
          definition_id: definition.id,
          unit_code: dto.selected_unit_code
        }
      });
    }
    return saved;
  }

  async list(patientId: string) {
    return this.planRepo.find({
      where: { patient_id: patientId },
      relations: ['measurement_definition'],
      order: { created_at: 'DESC' },
    });
  }
}
