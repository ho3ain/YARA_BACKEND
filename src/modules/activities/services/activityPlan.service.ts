import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ActivityPlan } from '../../../entities/activity/activity-plan.entity';
import { ActivityReminderLink } from '../../../entities/activity/activity-reminder-link.entity';
import { ActivityTemplate } from '../../../entities/activity/activity-template.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { ReminderCoreService } from '../../reminder-core/services/reminderCore.service';
import { ReminderScheduleUtil } from '../../reminder-core/utils/reminderSchedule.util';
import {
  intervalPlanStartAt,
  planDateOnly,
  planStartAt,
} from '../../reminder-core/utils/planDate.util';
import { CreateActivityPlanDto } from '../dto/createActivityPlan.dto';
import { UpdateActivityPlanDto } from '../dto/updateActivityPlan.dto';
import { ActivityFrequencyType } from '../enums/activity-frequency-type.enum';
import { ActivitySubjectService } from './activitySubject.service';

@Injectable()
export class ActivityPlanService {
  constructor(
    @InjectRepository(ActivityPlan)
    private readonly planRepo: Repository<ActivityPlan>,
    @InjectRepository(ActivityReminderLink)
    private readonly linkRepo: Repository<ActivityReminderLink>,
    @InjectRepository(ActivityTemplate)
    private readonly templateRepo: Repository<ActivityTemplate>,
    private readonly reminderCore: ReminderCoreService,
    private readonly subjectService: ActivitySubjectService,
  ) {}

  async createPlan(
    actor: AuthenticatedUser,
    patient: Patient,
    dto: CreateActivityPlanDto,
  ) {
    this.subjectService.validateLegacyProfile(
      patient.patient_id,
      dto.profile_id,
    );
    const customName = dto.custom_name?.trim();
    if (!dto.template_id && !customName) {
      throw new BadRequestException(
        'A template or a non-empty custom name is required',
      );
    }
    if (
      dto.template_id &&
      !(await this.templateRepo.exist({ where: { id: dto.template_id } }))
    ) {
      throw new NotFoundException('Activity template not found');
    }
    const startDate = dto.start_date ? planDateOnly(dto.start_date) : null;
    if (dto.start_date && !startDate)
      throw new BadRequestException('start_date must use YYYY-MM-DD format');
    const candidate = this.planRepo.create({
      patient_id: patient.patient_id,
      created_by_user_id: actor.user_id,
      user_id: actor.user_id,
      profile_id: dto.profile_id ?? null,
      template_id: dto.template_id ?? null,
      custom_name: customName || null,
      frequency_type: dto.frequency_type,
      frequency_config: dto.frequency_config ?? null,
      start_date: startDate,
      active: true,
    });
    // Reject unsupported or malformed reminder schedules before persisting a
    // plan. Do not leave a plan behind for a predictable validation error.
    if (candidate.frequency_type !== ActivityFrequencyType.AS_NEEDED) {
      ReminderScheduleUtil.normalize(
        this.toReminderSchedule(candidate, patient.timezone),
      );
    }
    const plan = await this.planRepo.save(candidate);
    await this.ensureReminder(actor, patient, plan);
    return plan;
  }

  async updatePlan(
    actor: AuthenticatedUser,
    patient: Patient,
    planId: string,
    dto: UpdateActivityPlanDto,
  ) {
    const plan = await this.getOwnedPlan(patient.patient_id, planId);
    if (dto.frequency_type) plan.frequency_type = dto.frequency_type;
    if (dto.frequency_config) plan.frequency_config = dto.frequency_config;
    if (dto.active !== undefined) plan.active = dto.active;
    if (dto.start_date !== undefined) {
      const startDate = planDateOnly(dto.start_date);
      if (!startDate)
        throw new BadRequestException('start_date must use YYYY-MM-DD format');
      plan.start_date = startDate;
    }
    // An invalid update must not be persisted while the old reminder keeps
    // running. Pausing a legacy invalid plan must still remain possible.
    if (
      plan.active &&
      plan.frequency_type !== ActivityFrequencyType.AS_NEEDED &&
      (dto.frequency_type ||
        dto.frequency_config ||
        dto.start_date ||
        dto.active === true)
    ) {
      ReminderScheduleUtil.normalize(
        this.toReminderSchedule(plan, patient.timezone),
      );
    }
    const saved = await this.planRepo.save(plan);
    const link = await this.linkRepo.findOne({
      where: { activity_plan_id: planId },
    });

    if (link) {
      if (dto.active === false)
        await this.reminderCore.pauseForActor(actor, link.reminder_id);
      else if (dto.active === true)
        await this.reminderCore.resumeForActor(actor, link.reminder_id);
      if (dto.frequency_type || dto.frequency_config || dto.start_date) {
        await this.reminderCore.updateForActor(actor, link.reminder_id, {
          schedule_config: this.toReminderSchedule(saved, patient.timezone),
        });
      }
    } else if (saved.active) {
      await this.ensureReminder(actor, patient, saved);
    }
    return saved;
  }

  async getStats(patientId: string, id: string) {
    const plan = await this.getOwnedPlan(patientId, id);
    return { plan_id: id, active: plan.active, frequency: plan.frequency_type };
  }

  async getOwnedPlan(patientId: string, planId: string) {
    const plan = await this.planRepo.findOne({
      where: { id: planId, patient_id: patientId },
    });
    if (!plan) throw new NotFoundException('Activity plan not found');
    return plan;
  }

  private async ensureReminder(
    actor: AuthenticatedUser,
    patient: Patient,
    plan: ActivityPlan,
  ) {
    if (plan.frequency_type === ActivityFrequencyType.AS_NEEDED) return null;
    const existing = await this.linkRepo.findOne({
      where: { activity_plan_id: plan.id },
    });
    if (existing) return existing;

    // Fetch template to embed metadata for offline execution in the frontend
    let metadata: Record<string, unknown> | undefined;
    if (plan.template_id) {
      const template = await this.templateRepo.findOne({
        where: { id: plan.template_id },
      });
      if (template) {
        metadata = {
          title: plan.custom_name || template.name,
          metric_type: template.metric_type,
          unit: template.default_unit,
          template_id: template.id,
        };
      }
    } else if (plan.custom_name) {
      metadata = {
        title: plan.custom_name,
        metric_type: 'completion', // fallback
      };
    }

    const reminder = await this.reminderCore.createForActor(actor, {
      patient_id: patient.patient_id,
      created_by_user_id: actor.user_id,
      entity_type: 'activity_plan',
      entity_id: plan.id,
      schedule_config: this.toReminderSchedule(plan, patient.timezone),
      metadata,
      timezone: patient.timezone,
    });
    return this.linkRepo.save(
      this.linkRepo.create({
        activity_plan_id: plan.id,
        reminder_id: reminder.reminder_id,
      }),
    );
  }

  private toReminderSchedule(
    plan: ActivityPlan,
    timezone: string,
  ): Record<string, unknown> {
    const config = plan.frequency_config ?? {};
    const times = Array.isArray(config.reminder_times)
      ? config.reminder_times.filter(
          (value): value is string => typeof value === 'string',
        )
      : [];
    const startAt = planStartAt(plan.start_date);
    const bounds = startAt ? { start_at: startAt } : {};
    switch (plan.frequency_type) {
      case ActivityFrequencyType.DAILY:
        return { ...bounds, type: 'daily', times };
      case ActivityFrequencyType.WEEKLY_DAYS:
        return {
          ...bounds,
          type: 'specific_days',
          specific_days: config.days_of_week,
          times,
        };
      case ActivityFrequencyType.EVERY_X_DAYS: {
        // Version 2 represents multiple wall-clock times on each interval day.
        // Keep legacy single-instant schedules unchanged for existing clients.
        if (config.schedule_version === 2) {
          return {
            start_at: intervalPlanStartAt(
              plan.start_date,
              '00:00',
              timezone,
              plan.created_at ?? new Date(),
            ),
            type: 'interval',
            interval_count: config.interval_days,
            interval_unit: 'day',
            interval_times: times,
          };
        }
        if (times.length !== 1)
          throw new BadRequestException(
            'every_x_days requires exactly one explicit reminder time',
          );
        const intervalStartAt = intervalPlanStartAt(
          plan.start_date,
          times[0],
          timezone,
          plan.created_at ?? new Date(),
        );
        return {
          ...(intervalStartAt ? { start_at: intervalStartAt } : {}),
          type: 'interval',
          interval_count: config.interval_days,
          interval_unit: 'day',
        };
      }
      case ActivityFrequencyType.X_TIMES_PER_DAY:
        if (!times.length)
          throw new BadRequestException(
            'reminder_times required for x_times_per_day',
          );
        return { ...bounds, type: 'multiple_times_daily', times };
      case ActivityFrequencyType.AS_NEEDED:
        return { ...bounds, type: 'as_needed' };
    }
  }
}
