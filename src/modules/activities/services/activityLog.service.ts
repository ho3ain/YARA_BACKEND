import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DateTime } from 'luxon';
import { DataSource, Repository } from 'typeorm';
import { ActivityLog } from '../../../entities/activity/activity-log.entity';
import { ActivityPlan } from '../../../entities/activity/activity-plan.entity';
import { ReminderInteraction } from '../../../entities/activity/reminder-interaction.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { LogActivityDto } from '../dto/logActivity.dto';
import { ActivityLogStatus } from '../enums/activity-log-status.enum';
import { ActivityAggregationService } from '../analytics/activityAggregation.service';
import { ActivitySubjectService } from './activitySubject.service';

@Injectable()
export class ActivityLogService {
  constructor(
    @InjectRepository(ActivityLog)
    private readonly logRepo: Repository<ActivityLog>,
    @InjectRepository(ActivityPlan)
    private readonly planRepo: Repository<ActivityPlan>,
    private readonly dataSource: DataSource,
    private readonly aggregation: ActivityAggregationService,
    private readonly subjectService: ActivitySubjectService,
  ) {}

  async logActivity(
    actor: AuthenticatedUser,
    patient: Patient,
    dto: LogActivityDto,
  ) {
    this.subjectService.validateLegacyProfile(
      patient.patient_id,
      dto.profile_id,
    );
    const plan = await this.planRepo.findOne({
      where: { id: dto.activity_plan_id },
    });
    if (!plan) throw new NotFoundException('Activity plan not found');
    if (plan.patient_id !== patient.patient_id)
      throw new BadRequestException('Activity plan does not match Patient');
    if (!plan.active)
      throw new BadRequestException('Activity plan is inactive');

    const saved = await this.dataSource.transaction(async (manager) => {
      const log = await manager.save(
        manager.create(ActivityLog, {
          activity_plan_id: plan.id,
          patient_id: patient.patient_id,
          recorded_by_user_id: actor.user_id,
          profile_id: dto.profile_id ?? null,
          template_id: plan.template_id,
          value: dto.value ?? null,
          unit: dto.unit ?? null,
          status: dto.status ?? ActivityLogStatus.DONE,
          logged_at: new Date(),
        }),
      );
      const interaction = await manager.findOne(ReminderInteraction, {
        where: {
          activity_plan_id: plan.id,
          patient_id: patient.patient_id,
          completed: false,
        },
        order: { scheduled_at: 'DESC' },
      });
      if (interaction) {
        interaction.completed = true;
        interaction.responded_at = new Date();
        await manager.save(interaction);
      }
      return log;
    });

    const date = DateTime.fromJSDate(saved.logged_at)
      .setZone(patient.timezone)
      .toISODate();
    if (date) await this.aggregation.aggregate(plan, patient, date);
    return saved;
  }
}
