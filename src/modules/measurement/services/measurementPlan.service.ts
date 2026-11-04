import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'crypto';
import { DataSource, Repository } from 'typeorm';
import { ApiIdempotencyKey } from '../../../entities/public/idempotency-key.entity';
import { AuditService } from '../../audit/services/audit.service';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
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
    private readonly dataSource: DataSource,
    private readonly patientAccess: PatientAccessService,
    private readonly audit: AuditService,
  ) {}

  async create(
    actorUserId: string,
    patient: Patient,
    dto: CreateMeasurementPlanDto,
    rawIdempotencyKey?: string,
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
    // The public measurement API uses JS weekdays (0=Sunday); reminder-core
    // uses ISO weekdays (7=Sunday). Preserve the persisted API representation.
    const schedule = {
      type: candidate.frequency_type,
      times: candidate.times_of_day ?? undefined,
      interval_times:
        candidate.frequency_type === MeasurementFrequencyType.EVERY_X_DAYS &&
        reminderEnabled
          ? (candidate.times_of_day ?? [])
          : undefined,
      every_x_days: candidate.every_x_days ?? undefined,
      week_days: candidate.week_days?.map((day) => (day === 0 ? 7 : day)),
      start_at:
        candidate.frequency_type === MeasurementFrequencyType.EVERY_X_DAYS &&
        reminderEnabled
          ? intervalPlanStartAt(candidate.start_date, '00:00', patient.timezone)
          : planStartAt(candidate.start_date),
    };
    if (candidate.reminder_enabled) ReminderScheduleUtil.normalize(schedule);
    const key = rawIdempotencyKey?.trim();
    if (key && Array.from(key).length > 255) {
      throw new BadRequestException('Idempotency-Key is too long');
    }
    const endpoint = 'POST /measurement/plans';
    const keyHash = key
      ? createHash('sha256')
          .update(JSON.stringify([actorUserId, endpoint, key]))
          .digest('hex')
      : null;
    const fingerprint = `${endpoint}#${createHash('sha256')
      .update(
        JSON.stringify({
          patient_id: patient.patient_id,
          recipient_id: dto.recipient_id ?? null,
          measurement_definition_id: dto.measurement_definition_id,
          frequency_type: dto.frequency_type,
          every_x_days: dto.every_x_days ?? null,
          week_days: dto.week_days ?? null,
          times_of_day: dto.times_of_day ?? null,
          selected_unit_code: dto.selected_unit_code,
          target_config: dto.target_config ?? null,
          reminder_enabled: reminderEnabled,
          start_date: startDate,
        }),
      )
      .digest('hex')}`;
    try {
      return await this.dataSource.transaction(async (manager) => {
        // Lock order: live Connection and consent, idempotency key, domain rows.
        // The same transaction writes plan, reminder, occurrences and audit.
        await this.patientAccess.lockCurrentCaregiverAccess(
          manager,
          patient.patient_id,
          actorUserId,
          CaregiverPermission.MANAGE_MEASUREMENT_PLAN,
        );
        if (keyHash) {
          await manager.query(
            'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
            [keyHash],
          );
          const prior = await manager
            .getRepository(ApiIdempotencyKey)
            .findOne({ where: { key: keyHash } });
          if (prior) {
            const response: unknown = prior.response;
            const planId =
              response && typeof response === 'object' && 'plan_id' in response
                ? response.plan_id
                : undefined;
            if (
              prior.user_id !== actorUserId ||
              prior.endpoint !== fingerprint ||
              typeof planId !== 'string'
            ) {
              throw new ConflictException(
                'Idempotency-Key was already used with a different request',
              );
            }
            const original = await manager
              .getRepository(MeasurementPlan)
              .findOne({
                where: { id: planId, patient_id: patient.patient_id },
              });
            if (!original)
              throw new ConflictException(
                'Original measurement plan is unavailable',
              );
            return original;
          }
        }
        const saved = await manager
          .getRepository(MeasurementPlan)
          .save(candidate);
        if (saved.reminder_enabled) {
          await this.reminderCore.createReminder(
            {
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
            },
            manager,
          );
        }
        if (keyHash) {
          await manager.getRepository(ApiIdempotencyKey).save({
            key: keyHash,
            user_id: actorUserId,
            endpoint: fingerprint,
            response: { plan_id: saved.id },
          });
        }
        await this.audit.log({
          entityType: 'measurement_plan',
          entityId: saved.id,
          action: 'measurement_plan.created',
          userId: actorUserId,
          entityManager: manager,
          payload: {
            patient_id: patient.patient_id,
            measurement_definition_id: definition.id,
          },
        });
        return saved;
      });
    } catch (error) {
      if (error instanceof ForbiddenException) {
        const response = error.getResponse();
        const reason =
          typeof response === 'object' && 'error_code' in response
            ? String(response.error_code)
            : 'SUBJECT_ACCESS_DENIED';
        await this.audit.log({
          entityType: 'patient',
          entityId: patient.patient_id,
          action: 'caregiver.access_denied',
          userId: actorUserId,
          payload: {
            reason,
            permission: CaregiverPermission.MANAGE_MEASUREMENT_PLAN,
          },
        });
      }
      throw error;
    }
  }

  async list(patientId: string) {
    return this.planRepo.find({
      where: { patient_id: patientId },
      relations: ['measurement_definition'],
      order: { created_at: 'DESC' },
    });
  }
}
