import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DateTime } from 'luxon';
import { createHash } from 'crypto';
import { DataSource, QueryFailedError, Repository } from 'typeorm';
import { ApiIdempotencyKey } from '../../../entities/public/idempotency-key.entity';
import { ActivityLog } from '../../../entities/activity/activity-log.entity';
import { ActivityPlan } from '../../../entities/activity/activity-plan.entity';
import { ReminderInteraction } from '../../../entities/activity/reminder-interaction.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { LogActivityDto } from '../dto/logActivity.dto';
import { ActivityLogStatus } from '../enums/activity-log-status.enum';
import { ActivityAggregationService } from '../analytics/activityAggregation.service';
import { ActivitySubjectService } from './activitySubject.service';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { AuditService } from '../../audit/services/audit.service';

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
    private readonly patientAccess: PatientAccessService,
    private readonly audit: AuditService,
  ) {}

  async logActivity(
    actor: AuthenticatedUser,
    patient: Patient,
    dto: LogActivityDto,
    rawIdempotencyKey?: string,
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

    const key = rawIdempotencyKey?.trim();
    if (key && Array.from(key).length > 255) {
      throw new BadRequestException('Idempotency-Key is too long');
    }
    const endpoint = 'POST /activities/logs';
    const keyHash = key
      ? createHash('sha256')
          .update(JSON.stringify([actor.user_id, endpoint, key]))
          .digest('hex')
      : null;
    const payloadHash = createHash('sha256')
      .update(
        JSON.stringify({
          patient_id: patient.patient_id,
          activity_plan_id: dto.activity_plan_id,
          profile_id: dto.profile_id ?? null,
          reminder_occurrence_id: dto.reminder_occurrence_id ?? null,
          value: dto.value ?? null,
          unit: dto.unit ?? null,
          status: dto.status ?? ActivityLogStatus.DONE,
        }),
      )
      .digest('hex');
    const fingerprint = `${endpoint}#${payloadHash}`;

    const replay = async (): Promise<ActivityLog | null> => {
      if (!keyHash) return null;
      const existing = await this.dataSource
        .getRepository(ApiIdempotencyKey)
        .findOne({ where: { key: keyHash } });
      if (!existing) return null;
      const id = (existing.response as { log_id?: unknown } | undefined)
        ?.log_id;
      if (
        existing.user_id !== actor.user_id ||
        existing.endpoint !== fingerprint ||
        typeof id !== 'string'
      ) {
        throw new ConflictException(
          'Idempotency-Key was already used with a different request',
        );
      }
      const log = await this.logRepo.findOne({
        where: {
          id,
          patient_id: patient.patient_id,
          activity_plan_id: plan.id,
        },
      });
      if (!log)
        throw new ConflictException('Original activity log is unavailable');
      return log;
    };

    const authorizedReplay = () =>
      this.dataSource.transaction(async (manager) => {
        await this.patientAccess.lockCurrentCaregiverAccess(
          manager,
          patient.patient_id,
          actor.user_id,
          CaregiverPermission.LOG_ACTIVITIES,
        );
        return replay();
      });
    let saved = keyHash ? await authorizedReplay() : null;
    try {
      if (!saved)
        saved = await this.dataSource.transaction(async (manager) => {
          await this.patientAccess.lockCurrentCaregiverAccess(
            manager,
            patient.patient_id,
            actor.user_id,
            CaregiverPermission.LOG_ACTIVITIES,
          );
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
              ...(dto.reminder_occurrence_id
                ? { reminder_occurrence_id: dto.reminder_occurrence_id }
                : {}),
            },
            order: { scheduled_at: 'DESC' },
          });
          if (interaction) {
            interaction.completed = true;
            interaction.responded_at = new Date();
            await manager.save(interaction);
          }
          if (keyHash) {
            await manager.insert(ApiIdempotencyKey, {
              key: keyHash,
              user_id: actor.user_id,
              endpoint: fingerprint,
              response: { log_id: log.id } as never,
            });
          }
          await this.audit.log({
            entityType: 'activity_log',
            entityId: log.id,
            action: 'activity.logged',
            userId: actor.user_id,
            entityManager: manager,
            payload: {
              patient_id: patient.patient_id,
              activity_plan_id: plan.id,
            },
          });
          return log;
        });
    } catch (error) {
      const driver =
        error instanceof QueryFailedError
          ? (error.driverError as { code?: string; table?: string })
          : undefined;
      if (
        !keyHash ||
        driver?.code !== '23505' ||
        driver.table !== 'api_idempotency_keys'
      )
        throw error;
      saved = await authorizedReplay();
      if (!saved) throw error;
    }

    const date = DateTime.fromJSDate(saved.logged_at)
      .setZone(patient.timezone)
      .toISODate();
    if (date) await this.aggregation.aggregate(plan, patient, date);
    return saved;
  }
}
