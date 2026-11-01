import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';

import {
  SymptomPlan,
  SymptomFrequencyType,
} from '../../../entities/symptom/symptomPlan.entity';
import { SymptomPlanItem } from '../../../entities/symptom/symptomPlanItem.entity';
import { SymptomReminderLink } from '../../../entities/symptom/symptom-reminder-link.entity';
import { CreateSymptomPlanDto } from '../dto/createSymptomPlan.dto';
import { UpdateSymptomPlanDto } from '../dto/updateSymptomPlan.dto';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { SymptomSubjectService } from './symptomSubject.service';
import { ReminderCoreService } from '../../reminder-core/services/reminderCore.service';
import { ReminderScheduleUtil } from '../../reminder-core/utils/reminderSchedule.util';
import {
  intervalPlanStartAt,
  planDateOnly,
  planEndAt,
  planStartAt,
} from '../../reminder-core/utils/planDate.util';

@Injectable()
export class SymptomPlanService {
  constructor(
    @InjectRepository(SymptomPlan)
    private readonly planRepo: Repository<SymptomPlan>,
    @InjectRepository(SymptomPlanItem)
    private readonly itemRepo: Repository<SymptomPlanItem>,
    @InjectRepository(SymptomReminderLink)
    private readonly linkRepo: Repository<SymptomReminderLink>,
    private readonly dataSource: DataSource,
    private readonly subjectService: SymptomSubjectService,
    private readonly reminderCore: ReminderCoreService,
  ) {}

  /**
   * Creates a Symptom Plan with canonical Patient/Actor ownership and
   * delegates scheduling to Reminder Core via SymptomReminderLink.
   */
  async createPlan(
    actor: AuthenticatedUser,
    patient: Patient,
    dto: CreateSymptomPlanDto,
  ): Promise<SymptomPlan> {
    this.subjectService.validateLegacyProfile(
      patient.patient_id,
      dto.profile_id,
    );

    if (!Array.isArray(dto.symptoms)) {
      throw new BadRequestException('symptoms must be an array');
    }

    const startDate = planDateOnly(dto.start_date);
    if (!startDate) {
      throw new BadRequestException('start_date must use YYYY-MM-DD format');
    }
    const endDate = dto.end_date ? planDateOnly(dto.end_date) : null;
    if (dto.end_date && !endDate) {
      throw new BadRequestException('end_date must use YYYY-MM-DD format');
    }
    if (endDate && endDate < startDate) {
      throw new BadRequestException('end_date must not be before start_date');
    }

    if (dto.frequency_type !== SymptomFrequencyType.AS_NEEDED) {
      ReminderScheduleUtil.normalize(
        this.toReminderSchedule({
          frequency_type: dto.frequency_type,
          frequency_config: dto.frequency_config ?? null,
          start_date: startDate,
          end_date: endDate ?? null,
          timezone: patient.timezone ?? 'UTC',
        } as SymptomPlan),
      );
    }

    const queryRunner = this.dataSource.createQueryRunner();
    await queryRunner.connect();
    await queryRunner.startTransaction();
    let savedPlan: SymptomPlan | null = null;
    try {
      const plan = queryRunner.manager.create(SymptomPlan, {
        patient_id: patient.patient_id,
        created_by_user_id: actor.user_id,
        user_id: actor.user_id, // legacy compatibility, nullable
        profile_id: dto.profile_id ?? patient.patient_id,
        frequency_type: dto.frequency_type,
        frequency_config: dto.frequency_config ?? null,
        default_baseline:
          typeof dto.default_baseline === 'number'
            ? dto.default_baseline
            : null,
        timezone: patient.timezone ?? 'UTC',
        start_date: startDate,
        end_date: endDate,
        active: true,
      });

      savedPlan = await queryRunner.manager.save(plan);

      const items = dto.symptoms.map((s) =>
        queryRunner.manager.create(SymptomPlanItem, {
          plan_id: savedPlan!.plan_id,
          symptom_id: s.symptom_id,
          baseline: s.baseline ?? null,
        }),
      );
      await queryRunner.manager.save(SymptomPlanItem, items);

      await queryRunner.commitTransaction();
    } catch (err) {
      await queryRunner.rollbackTransaction();
      throw err;
    } finally {
      await queryRunner.release();
    }

    // Reminder Core integration (canonical, no parallel scheduler)
    await this.ensureReminder(actor, patient, savedPlan);
    return this.findOne(savedPlan.plan_id);
  }

  async updatePlan(
    actor: AuthenticatedUser,
    patient: Patient,
    planId: string,
    dto: UpdateSymptomPlanDto,
  ): Promise<SymptomPlan> {
    const plan = await this.getOwnedPlan(patient.patient_id, planId);
    if (dto.frequency_type) {
      plan.frequency_type = dto.frequency_type;
    }
    if (dto.frequency_config !== undefined) {
      plan.frequency_config = dto.frequency_config;
    }
    if (dto.default_baseline !== undefined) {
      plan.default_baseline = dto.default_baseline;
    }
    if (dto.active !== undefined) {
      plan.active = dto.active;
    }
    const saved = await this.planRepo.save(plan);

    const link = await this.linkRepo.findOne({
      where: { plan_id: planId },
    });
    if (link) {
      if (dto.active === false) {
        await this.reminderCore.pauseForActor(actor, link.reminder_id);
      } else if (dto.active === true) {
        await this.reminderCore.resumeForActor(actor, link.reminder_id);
      }
      if (dto.frequency_type || dto.frequency_config) {
        await this.reminderCore.updateForActor(actor, link.reminder_id, {
          schedule_config: this.toReminderSchedule(saved),
        });
      }
    } else if (saved.active) {
      await this.ensureReminder(actor, patient, saved);
    }
    return saved;
  }

  async findOne(planId: string): Promise<SymptomPlan> {
    const plan = await this.planRepo.findOne({
      where: { plan_id: planId },
      relations: ['items', 'items.symptom'],
    });
    if (!plan) {
      throw new NotFoundException('Symptom Plan not found');
    }
    return plan;
  }

  async findById(planId: string): Promise<SymptomPlan | null> {
    return this.planRepo.findOne({
      where: { plan_id: planId },
      relations: ['items', 'items.symptom'],
    });
  }

  async getOwnedPlan(patientId: string, planId: string) {
    const plan = await this.planRepo.findOne({
      where: { plan_id: planId, patient_id: patientId },
    });
    if (!plan) throw new NotFoundException('Symptom Plan not found');
    return plan;
  }

  async findByPatient(patientId: string): Promise<SymptomPlan[]> {
    return this.planRepo.find({
      where: { patient_id: patientId, active: true },
      relations: ['items', 'items.symptom'],
      order: { created_at: 'DESC' },
    });
  }

  async deactivate(actor: AuthenticatedUser, planId: string): Promise<void> {
    const plan = await this.planRepo.findOne({ where: { plan_id: planId } });
    if (!plan) throw new NotFoundException('Symptom Plan not found');
    const result = await this.planRepo.update(planId, { active: false });
    if (result.affected === 0) {
      throw new NotFoundException('Symptom Plan not found');
    }
    const link = await this.linkRepo.findOne({ where: { plan_id: planId } });
    if (link) {
      try {
        await this.reminderCore.cancelForActor(actor, link.reminder_id);
      } catch {
        // Reminder may already be cancelled; not a plan-level error.
      }
    }
  }

  private async ensureReminder(
    actor: AuthenticatedUser,
    patient: Patient,
    plan: SymptomPlan,
  ) {
    if (plan.frequency_type === SymptomFrequencyType.AS_NEEDED) return null;
    const existing = await this.linkRepo.findOne({
      where: { plan_id: plan.plan_id },
    });
    if (existing) return existing;

    const items = await this.itemRepo.find({
      where: { plan_id: plan.plan_id },
      relations: ['symptom'],
    });

    const symptomsMetadata = items.map((item) => ({
      id: item.symptom_id,
      name: item.symptom.name,
    }));

    const reminder = await this.reminderCore.createForActor(actor, {
      patient_id: patient.patient_id,
      created_by_user_id: actor.user_id,
      entity_type: 'symptom_plan',
      entity_id: plan.plan_id,
      schedule_config: this.toReminderSchedule(plan),
      // Reminder presentation metadata belongs on Reminder.metadata — the
      // field Today and the local-notification scheduler actually read — not
      // nested inside schedule_config, where pre-selection was invisible.
      metadata: {
        title: renderMessage(null, 'notification.symptom.subject'),
        symptoms: symptomsMetadata,
      },
      timezone: patient.timezone ?? 'UTC',
    });
    return this.linkRepo.save(
      this.linkRepo.create({
        plan_id: plan.plan_id,
        reminder_id: reminder.reminder_id,
      }),
    );
  }

  private toReminderSchedule(plan: SymptomPlan): Record<string, unknown> {
    const config = (plan.frequency_config ?? {}) as Record<string, unknown>;
    const timesRaw = Array.isArray(config.reminder_times)
      ? (config.reminder_times as unknown[])
      : [];
    const times = timesRaw.filter(
      (value): value is string => typeof value === 'string',
    );
    const startAt = planStartAt(plan.start_date);
    const endAt = planEndAt(plan.end_date);
    const bounds = {
      ...(startAt ? { start_at: startAt } : {}),
      ...(endAt ? { end_at: endAt } : {}),
    };
    switch (plan.frequency_type) {
      case SymptomFrequencyType.DAILY:
        return { ...bounds, type: 'daily', times };
      case SymptomFrequencyType.WEEKLY_DAYS: {
        const days = Array.isArray(config.days_of_week)
          ? (config.days_of_week as number[]).filter(
              (v) => typeof v === 'number',
            )
          : [];
        return {
          ...bounds,
          type: 'specific_days',
          specific_days: days,
          times,
        };
      }
      case SymptomFrequencyType.EVERY_X_DAYS: {
        const interval = Number(config.interval_days);
        if (config.schedule_version === 2) {
          return {
            ...(endAt ? { end_at: endAt } : {}),
            start_at: intervalPlanStartAt(
              plan.start_date,
              '00:00',
              plan.timezone ?? 'UTC',
            ),
            type: 'interval',
            interval_count: interval,
            interval_unit: 'day',
            interval_times: times,
          };
        }
        const intervalStartAt = planStartAt(
          plan.start_date,
          [...times].sort()[0],
        );
        return {
          ...(endAt ? { end_at: endAt } : {}),
          ...(intervalStartAt ? { start_at: intervalStartAt } : {}),
          type: 'interval',
          interval_count: interval,
          interval_unit: 'day',
        };
      }
      case SymptomFrequencyType.AS_NEEDED:
        return { ...bounds, type: 'as_needed' };
      default:
        throw new BadRequestException(
          `Unsupported symptom frequency_type: ${String(plan.frequency_type)}`,
        );
    }
  }
}
import { renderMessage } from 'src/common/i18n/message-catalog';
