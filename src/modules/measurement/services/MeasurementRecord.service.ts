import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'crypto';
import {
  DataSource,
  EntityManager,
  QueryFailedError,
  Repository,
} from 'typeorm';
import { ApiIdempotencyKey } from '../../../entities/public/idempotency-key.entity';
import { MeasurementDefinition } from '../../../entities/measurement/measurement-definition.entity';
import { MeasurementPlan } from '../../../entities/measurement/measurement-plan.entity';
import { MeasurementRecordComponent } from '../../../entities/measurement/measurement-record-component.entity';
import { MeasurementRecord } from '../../../entities/measurement/measurement-record.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { AuditService } from '../../audit/services/audit.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { CreateMeasurementRecordDto } from '../dto/create-record.dto';
import { MeasurementSubjectService } from './measurementSubject.service';
import { MeasurementUnitConversionService } from './measurementUnitConversion.service';

@Injectable()
export class MeasurementRecordService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly auditService: AuditService,
    @InjectRepository(MeasurementPlan)
    private readonly planRepo: Repository<MeasurementPlan>,
    @InjectRepository(MeasurementDefinition)
    private readonly definitionRepo: Repository<MeasurementDefinition>,
    private readonly unitConversion: MeasurementUnitConversionService,
    private readonly subjectService: MeasurementSubjectService,
    private readonly patientAccess: PatientAccessService,
    private readonly rls: RlsContextService,
  ) {}

  async create(
    actorUserId: string,
    patient: Patient,
    dto: CreateMeasurementRecordDto,
    rawIdempotencyKey?: string,
  ) {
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

    let plan: MeasurementPlan | null = null;
    if (dto.measurement_plan_id) {
      plan = await this.planRepo.findOne({
        where: { id: dto.measurement_plan_id },
      });
      if (!plan) throw new NotFoundException('Measurement plan not found');
      if (
        plan.patient_id !== patient.patient_id ||
        plan.measurement_definition_id !== definition.id
      ) {
        throw new BadRequestException(
          'Measurement plan does not match Patient/Definition',
        );
      }
    }

    const normalized = await this.unitConversion.normalizeComponents(
      definition,
      dto.entered_unit_code,
      dto.components,
    );

    const key = rawIdempotencyKey?.trim();
    if (key && Array.from(key).length > 255)
      throw new BadRequestException('Idempotency-Key is too long');
    const endpoint = 'POST /measurement/records';
    const keyHash = key
      ? createHash('sha256')
          .update(JSON.stringify([actorUserId, endpoint, key]))
          .digest('hex')
      : null;
    const payloadHash = createHash('sha256')
      .update(
        JSON.stringify({
          patient_id: patient.patient_id,
          recipient_id: dto.recipient_id ?? null,
          measurement_definition_id: dto.measurement_definition_id,
          measurement_plan_id: dto.measurement_plan_id ?? null,
          source: dto.source,
          entered_unit_code: dto.entered_unit_code,
          note: dto.note ?? null,
          components: dto.components
            .map(({ component_key, value }) => ({ component_key, value }))
            .sort((a, b) => a.component_key.localeCompare(b.component_key)),
        }),
      )
      .digest('hex');
    const fingerprint = `${endpoint}#${payloadHash}`;
    const replay = async (manager: EntityManager) => {
      if (!keyHash) return null;
      const existing = await this.dataSource
        .getRepository(ApiIdempotencyKey)
        .findOne({ where: { key: keyHash } });
      if (!existing) return null;
      const id = (existing.response as { record_id?: unknown } | undefined)
        ?.record_id;
      if (
        existing.user_id !== actorUserId ||
        existing.endpoint !== fingerprint ||
        typeof id !== 'string'
      ) {
        throw new ConflictException(
          'Idempotency-Key was already used with a different request',
        );
      }
      // Must run on the caller's transaction: MeasurementRecord is protected by
      // RLS, and the actor context only exists on that connection.
      const record = await manager.getRepository(MeasurementRecord).findOne({
        where: { id, patient_id: patient.patient_id },
        relations: ['components'],
      });
      if (!record)
        throw new ConflictException(
          'Original measurement record is unavailable',
        );
      return record;
    };
    const authorizedReplay = () =>
      this.dataSource.transaction(async (manager) => {
        // Transaction-scoped RLS actor first: the lock, the read and every
        // subsequent statement in this unit of work share one connection.
        await this.rls.applyActor(manager, actorUserId);
        await this.patientAccess.lockCurrentCaregiverAccess(
          manager,
          patient.patient_id,
          actorUserId,
          CaregiverPermission.LOG_MEASUREMENTS,
        );
        return replay(manager);
      });
    const prior = keyHash ? await authorizedReplay() : null;
    if (prior) return prior;

    let savedRecord: MeasurementRecord;
    let savedComponents: MeasurementRecordComponent[];
    try {
      const result = await this.dataSource.transaction(async (manager) => {
        await this.rls.applyActor(manager, actorUserId);
        await this.patientAccess.lockCurrentCaregiverAccess(
          manager,
          patient.patient_id,
          actorUserId,
          CaregiverPermission.LOG_MEASUREMENTS,
        );
        const record = await manager.save(
          manager.create(MeasurementRecord, {
            measurement_plan_id: plan?.id ?? null,
            measurement_definition_id: definition.id,
            patient_id: patient.patient_id,
            recorded_by_user_id: actorUserId,
            owner_user_id: actorUserId,
            recipient_id: dto.recipient_id ?? null,
            source: dto.source,
            entered_unit_code: dto.entered_unit_code,
            normalized_unit_code: normalized.normalized_unit_code,
            recorded_at: new Date(),
            note: dto.note ?? null,
            legacy_source: null,
            legacy_source_id: null,
          }),
        );
        const components = normalized.components.map((component) =>
          manager.create(MeasurementRecordComponent, {
            measurement_record_id: record.id,
            component_key: component.component_key,
            value: component.value,
            normalized_value: component.normalized_value,
          }),
        );
        const persisted = await manager.save(
          MeasurementRecordComponent,
          components,
        );
        if (keyHash) {
          await manager.insert(ApiIdempotencyKey, {
            key: keyHash,
            user_id: actorUserId,
            endpoint: fingerprint,
            response: { record_id: record.id } as never,
          });
        }
        await this.auditService.log({
          entityType: 'measurement_record',
          entityId: record.id,
          action: 'create',
          userId: actorUserId,
          entityManager: manager,
          payload: {
            patient_id: patient.patient_id,
            measurement_definition_id: definition.id,
          },
        });
        return { record, components: persisted };
      });
      savedRecord = result.record;
      savedComponents = result.components;
    } catch (error: unknown) {
      const driver =
        error instanceof QueryFailedError
          ? (error.driverError as { code?: string; table?: string })
          : undefined;
      if (
        keyHash &&
        driver?.code === '23505' &&
        driver.table === 'api_idempotency_keys'
      ) {
        const winner = await authorizedReplay();
        if (winner) return winner;
      }
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === '23505'
      ) {
        throw new ConflictException('Duplicate measurement component key');
      }
      throw error;
    }

    return { ...savedRecord, components: savedComponents };
  }

  /**
   * Reads are patient-scoped too: `measurement.records` and
   * `measurement.record_components` are protected by row-level security, so the
   * actor must be bound to the transaction that runs the query. Without it the
   * policies match nothing and a legitimate read would be indistinguishable
   * from an empty history.
   */
  async list(patientId: string, actorUserId: string) {
    return this.rls.withActor(
      (manager) =>
        manager.getRepository(MeasurementRecord).find({
          where: { patient_id: patientId },
          relations: ['measurement_definition', 'components'],
          order: { recorded_at: 'DESC' },
        }),
      actorUserId,
    );
  }

  async getForPatient(
    patientId: string,
    recordId: string,
    actorUserId: string,
  ) {
    const record = await this.rls.withActor(
      (manager) =>
        manager.getRepository(MeasurementRecord).findOne({
          where: { id: recordId, patient_id: patientId },
          relations: ['measurement_definition', 'components'],
        }),
      actorUserId,
    );
    if (!record) throw new NotFoundException('Measurement record not found');
    return record;
  }
}
