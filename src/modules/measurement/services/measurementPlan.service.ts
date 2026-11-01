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
import { ReminderScheduleUtil } from '../../reminder-core/utils/reminderSchedule.util';
import {
  intervalPlanStartAt,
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

    const candidate = this.planRepo.create({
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
    });
    if (
      reminderEnabled &&
      dto.frequency_type === MeasurementFrequencyType.EVERY_X_DAYS &&
      dto.times_of_day?.length !== 1
    ) {
      throw new BadRequestException(
        'every_x_days requires exactly one explicit reminder time',
      );
    }
    // The public measurement API uses JS weekdays (0=Sunday); reminder-core
    // uses ISO weekdays (7=Sunday). Preserve the persisted API representation.
    const schedule = {
      type: candidate.frequency_type,
      times: candidate.times_of_day ?? undefined,
      every_x_days: candidate.every_x_days ?? undefined,
      week_days: candidate.week_days?.map((day) => (day === 0 ? 7 : day)),
      start_at:
        candidate.frequency_type === MeasurementFrequencyType.EVERY_X_DAYS &&
        reminderEnabled
          ? intervalPlanStartAt(
              candidate.start_date,
              candidate.times_of_day?.[0],
              patient.timezone,
            )
          : planStartAt(candidate.start_date),
    };
    if (candidate.reminder_enabled) ReminderScheduleUtil.normalize(schedule);
    const saved = await this.planRepo.save(candidate);

    if (saved.reminder_enabled) {
      await this.reminderCore.createReminder({
        patient_id: patient.patient_id,
        created_by_user_id: actorUserId,
        entity_type: 'measurement_plan',
        entity_id: saved.id,
        schedule_config: schedule,
        timezone: patient.timezone,
        metadata: {
          title: definition.display_name,
          value_type: definition.value_type,
          definition_id: definition.id,
          unit_code: dto.selected_unit_code,
        },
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
