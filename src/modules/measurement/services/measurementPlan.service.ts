import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { MeasurementPlan } from 'src/entities/measurement/measurement-plan.entity';
import { ReminderCoreService } from 'src/modules/reminder-core/services/reminderCore.service';
import { Repository } from 'typeorm';
import { CreateMeasurementPlanDto } from '../dto/create-plan.dto';
import { MeasurementValidationService } from './measurementValidation.service';

@Injectable()
export class MeasurementPlanService {
  constructor(
    @InjectRepository(MeasurementPlan)
    private repo: Repository<MeasurementPlan>,

    private validation: MeasurementValidationService,

    private reminderCore: ReminderCoreService,
  ) {}

  async create(userId: string, dto: CreateMeasurementPlanDto) {
    this.validation.validateFrequency(dto);

    const entity = this.repo.create({
      ...dto,
      owner_user_id: userId,
    });

    const saved = await this.repo.save(entity);

    if (saved.reminder_enabled) {
      await this.reminderCore.createReminder({
        user_id: userId, // ✅ required field
        entity_type: 'measurement_plan',
        entity_id: saved.id,
        schedule_config: {
          type: saved.frequency_type,
          times: saved.times_of_day,
          every_x_days: saved.every_x_days,
          week_days: saved.week_days,
        },
        timezone: 'Asia/Tehran',
      });
    }

    return saved;
  }

  async list(userId: string) {
    return this.repo.find({
      where: { owner_user_id: userId },
      order: { created_at: 'DESC' },
    });
  }
}
