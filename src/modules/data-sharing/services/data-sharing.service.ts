import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EntityManager } from 'typeorm';

import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../../auth/enums/user-role.enum';
import { AuditService } from '../../audit/services/audit.service';
import { EncryptionService } from '../../security/services/encryption.service';
import { currentProviderAuthorityWithin } from '../../security/services/provider-authority.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import { ServiceCase } from '../../service-case/entities/service-case.entity';
import { CaseAttachmentService } from '../../service-case/services/attachment.service';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';
import { MedicationPlan } from '../../../entities/medication/medication-plan.entity';
import { MedicationIntakeLog } from '../../../entities/medication/medication-intake-log.entity';
import { MedicationAdherence } from '../../../entities/medication/medication-adherence.entity';
import { Prescription } from '../../../entities/prescription/prescription.entity';
import { HealthObservation } from '../../health-connection/entities/health-observation.entity';
import { IntakeAnswer } from '../../intake/entities/intake.entities';
import { NotificationCreatorService } from '../../notification/services/notificationCreator.service';
import { NotificationChannel } from '../../notification/enums/notification-channel.enum';
import {
  NotificationPriority,
  NotificationType,
} from '../../../entities/notification/notification.entity';
import {
  DATA_SHARING_TYPES,
  type DataSharingType,
} from '../../intake/intake.constants';
import {
  DataAccessLog,
  DataAccessRequest,
  DataSharingGrant,
} from '../entities/data-sharing.entities';
import type {
  CreateDataAccessRequestDto,
  DecideDataAccessRequestDto,
  RevokeDataSharingGrantDto,
} from '../dto/data-sharing.dto';

const TERMINAL_CASE_STATUSES = new Set(['completed', 'cancelled', 'refunded']);

@Injectable()
export class DataSharingService {
  constructor(
    private readonly rls: RlsContextService,
    private readonly encryption: EncryptionService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationCreatorService,
    private readonly attachments: CaseAttachmentService,
  ) {}

  /* ═══════════════════════════════════════════════════════════════════
   * 1. Provider Creates Consultation-Bound Data Access Request
   * ═══════════════════════════════════════════════════════════════════ */

  async createAccessRequest(
    actor: AuthenticatedUser,
    caseId: string,
    dto: CreateDataAccessRequestDto,
    idempotencyKey?: string,
  ) {
    if (actor.role !== UserRole.DOCTOR && actor.role !== UserRole.PHARMACIST) {
      throw new ForbiddenException('ONLY_ASSIGNED_PROVIDER_CAN_REQUEST_DATA');
    }
    const timeFrom = dto.time_range_from ? new Date(dto.time_range_from) : null;
    const timeTo = dto.time_range_to ? new Date(dto.time_range_to) : null;
    if (timeFrom && timeTo && timeTo < timeFrom) {
      throw new BadRequestException('INVALID_TIME_RANGE');
    }

    const created = await this.rls.withActor(async (manager) => {
      const sc = await manager.getRepository(ServiceCase).findOne({
        where: { case_id: caseId },
      });
      if (!sc) throw new NotFoundException('CASE_NOT_FOUND');
      if (sc.assigned_provider_user_id !== actor.user_id) {
        throw new ForbiddenException('PROVIDER_NOT_ASSIGNED_TO_CASE');
      }
      if (TERMINAL_CASE_STATUSES.has(sc.status)) {
        throw new ConflictException('CASE_ALREADY_CLOSED_FOR_DATA_REQUESTS');
      }
      if (
        !(await currentProviderAuthorityWithin(
          manager,
          actor.user_id,
          sc.service_type_id,
        ))
      ) {
        throw new ForbiddenException('CURRENT_SERVICE_AUTHORIZATION_REQUIRED');
      }

      const reqRepo = manager.getRepository(DataAccessRequest);
      if (idempotencyKey) {
        const existing = await reqRepo.findOne({
          where: {
            case_id: caseId,
            requester_provider_user_id: actor.user_id,
            idempotency_key: idempotencyKey,
          },
        });
        if (existing) return existing;
      }

      const now = new Date();
      const expiresAt = new Date(
        now.getTime() + dto.requested_duration_hours * 3_600_000,
      );

      const saved = await reqRepo.save(
        reqRepo.create({
          case_id: sc.case_id,
          requester_provider_user_id: actor.user_id,
          patient_owner_user_id: sc.owner_user_id,
          patient_user_id: sc.patient_user_id,
          actual_patient_id: sc.actual_patient_id,
          requested_data_types: [...new Set(dto.requested_data_types)],
          purpose_code: dto.purpose_code,
          purpose_description: dto.purpose_description.trim(),
          time_range_from: timeFrom,
          time_range_to: timeTo,
          requested_duration_hours: dto.requested_duration_hours,
          status: 'PENDING',
          expires_at: expiresAt,
          idempotency_key: idempotencyKey ?? null,
        }),
      );

      await this.writeAccessLog(manager, {
        requestId: saved.request_id,
        caseId: sc.case_id,
        actor,
        action: 'REQUEST_CREATED',
        dataType: saved.requested_data_types.join(','),
        decision: 'ALLOW',
        reasonCode: 'DATA_ACCESS_REQUEST_CREATED',
        metadata: {
          purpose_code: saved.purpose_code,
          duration_hours: saved.requested_duration_hours,
        },
      });
      return saved;
    }, actor.user_id);

    // Best-effort notification to patient account owner
    await this.notifications
      .create({
        user_id: created.patient_owner_user_id,
        type: NotificationType.SYSTEM,
        priority: NotificationPriority.HIGH,
        channels: [NotificationChannel.IN_APP],
        custom_subject: 'درخواست دسترسی به داده‌های سلامت',
        custom_body:
          'متخصص پرونده شما درخواست مشاهده محدود بخشی از سوابق شما را ثبت کرده است. برای تأیید یا رد به پرونده مراجعه کنید.',
        metadata: {
          case_id: created.case_id,
          request_id: created.request_id,
        },
        idempotency_key: `data_req:${created.request_id}`,
      })
      .catch(() => undefined);

    return created;
  }

  /* ═══════════════════════════════════════════════════════════════════
   * 2. Patient / Representative Approves or Rejects Request
   * ═══════════════════════════════════════════════════════════════════ */

  decideAccessRequest(
    actor: AuthenticatedUser,
    caseId: string,
    requestId: string,
    dto: DecideDataAccessRequestDto,
  ) {
    return this.rls.withActor(async (manager) => {
      const reqRepo = manager.getRepository(DataAccessRequest);
      const grantRepo = manager.getRepository(DataSharingGrant);

      const req = await reqRepo.findOne({
        where: { request_id: requestId, case_id: caseId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!req) throw new NotFoundException('DATA_ACCESS_REQUEST_NOT_FOUND');

      if (
        req.patient_owner_user_id !== actor.user_id &&
        req.patient_user_id !== actor.user_id
      ) {
        throw new ForbiddenException('ONLY_PATIENT_OR_OWNER_CAN_DECIDE');
      }
      if (req.status !== 'PENDING') {
        throw new ConflictException(`REQUEST_ALREADY_DECIDED:${req.status}`);
      }
      if (req.requester_provider_user_id === actor.user_id) {
        throw new ForbiddenException('PROVIDER_CANNOT_SELF_APPROVE_DATA_GRANT');
      }

      const now = new Date();
      req.decided_by = actor.user_id;
      req.decided_at = now;
      req.decision_note = dto.note?.trim() ?? null;

      if (dto.decision === 'REJECT') {
        req.status = 'REJECTED';
        await reqRepo.save(req);
        await this.writeAccessLog(manager, {
          requestId: req.request_id,
          caseId: req.case_id,
          actor,
          action: 'GRANT_REJECTED',
          dataType: req.requested_data_types.join(','),
          decision: 'DENY',
          reasonCode: 'PATIENT_REJECTED_DATA_ACCESS',
        });
        return { request: req, grant: null };
      }

      const allowedTypes = dto.approved_data_types?.length
        ? dto.approved_data_types.filter((t) =>
            req.requested_data_types.includes(t),
          )
        : req.requested_data_types;
      if (allowedTypes.length === 0) {
        throw new BadRequestException('APPROVED_DATA_TYPES_MUST_BE_SUBSET');
      }

      const hours = Math.min(
        dto.approved_duration_hours ?? req.requested_duration_hours,
        req.requested_duration_hours,
      );
      const expiresAt = new Date(now.getTime() + hours * 3_600_000);
      req.status =
        dto.decision === 'PARTIALLY_APPROVED' ||
        allowedTypes.length < req.requested_data_types.length
          ? 'PARTIALLY_APPROVED'
          : 'APPROVED';
      await reqRepo.save(req);

      const grant = await grantRepo.save(
        grantRepo.create({
          request_id: req.request_id,
          case_id: req.case_id,
          patient_owner_user_id: req.patient_owner_user_id,
          patient_user_id: req.patient_user_id,
          actual_patient_id: req.actual_patient_id,
          provider_user_id: req.requester_provider_user_id,
          allowed_data_types: [...new Set(allowedTypes)],
          purpose_code: req.purpose_code,
          access_mode: 'READ_ONLY',
          time_range_from: req.time_range_from,
          time_range_to: req.time_range_to,
          status: 'ACTIVE',
          granted_by: actor.user_id,
          granted_at: now,
          expires_at: expiresAt,
          consent_snapshot: {
            request_id: req.request_id,
            purpose_code: req.purpose_code,
            purpose_description: req.purpose_description,
            requested_data_types: req.requested_data_types,
            allowed_data_types: allowedTypes,
            access_mode: 'READ_ONLY',
            duration_hours: hours,
            granted_at: now.toISOString(),
            expires_at: expiresAt.toISOString(),
          },
          row_version: 1,
        }),
      );

      await this.writeAccessLog(manager, {
        grantId: grant.grant_id,
        requestId: req.request_id,
        caseId: req.case_id,
        actor,
        action: 'GRANT_APPROVED',
        dataType: grant.allowed_data_types.join(','),
        decision: 'ALLOW',
        reasonCode: 'EXPLICIT_DATA_SHARING_GRANTED',
        metadata: {
          access_mode: 'READ_ONLY',
          expires_at: grant.expires_at.toISOString(),
        },
      });

      return { request: req, grant };
    }, actor.user_id);
  }

  /* ═══════════════════════════════════════════════════════════════════
   * 3. Immediate Revocation
   * ═══════════════════════════════════════════════════════════════════ */

  revokeGrant(
    actor: AuthenticatedUser,
    grantId: string,
    dto: RevokeDataSharingGrantDto,
  ) {
    return this.rls.withActor(async (manager) => {
      const repo = manager.getRepository(DataSharingGrant);
      const grant = await repo.findOne({
        where: { grant_id: grantId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!grant) throw new NotFoundException('DATA_SHARING_GRANT_NOT_FOUND');
      if (
        grant.patient_owner_user_id !== actor.user_id &&
        grant.patient_user_id !== actor.user_id
      ) {
        throw new ForbiddenException('ONLY_PATIENT_OR_OWNER_CAN_REVOKE');
      }
      if (grant.status === 'REVOKED') return grant;

      const now = new Date();
      grant.status = 'REVOKED';
      grant.revoked_at = now;
      grant.revoked_by = actor.user_id;
      grant.revoke_reason = dto.reason?.trim() ?? 'revoked_by_patient';
      grant.row_version += 1;
      const saved = await repo.save(grant);

      await this.writeAccessLog(manager, {
        grantId: saved.grant_id,
        requestId: saved.request_id,
        caseId: saved.case_id,
        actor,
        action: 'GRANT_REVOKED',
        dataType: saved.allowed_data_types.join(','),
        decision: 'DENY',
        reasonCode: 'REVOKED_BY_PATIENT',
        metadata: { reason: saved.revoke_reason },
      });

      return saved;
    }, actor.user_id);
  }

  /* ═══════════════════════════════════════════════════════════════════
   * 4. Case Requests/Grants Listing & Scoped Read-Only Clinical View
   * ═══════════════════════════════════════════════════════════════════ */

  readCaseIntakeSummary(actor: AuthenticatedUser, caseId: string) {
    return this.rls.withActor(async (manager) => {
      const sc = await manager
        .getRepository(ServiceCase)
        .findOne({ where: { case_id: caseId } });
      if (!sc) throw new NotFoundException('CASE_NOT_FOUND');
      const allowed =
        sc.owner_user_id === actor.user_id ||
        sc.patient_user_id === actor.user_id ||
        sc.assigned_provider_user_id === actor.user_id;
      if (!allowed) throw new ForbiddenException('CASE_ACCESS_DENIED');
      if (
        (actor.role === UserRole.DOCTOR ||
          actor.role === UserRole.PHARMACIST) &&
        !(await currentProviderAuthorityWithin(
          manager,
          actor.user_id,
          sc.service_type_id,
        ))
      ) {
        throw new ForbiddenException('CURRENT_SERVICE_AUTHORIZATION_REQUIRED');
      }

      const answers = sc.intake_session_id
        ? await manager.getRepository(IntakeAnswer).find({
            where: { session_id: sc.intake_session_id },
            order: { created_at: 'ASC' },
          })
        : [];

      return {
        case_id: sc.case_id,
        case_number: sc.case_number,
        requester_type: sc.requester_type,
        physical_country_code: sc.physical_country_code,
        intake_session_id: sc.intake_session_id,
        safety_disposition: sc.safety_disposition,
        answers: answers.map((a) => ({
          question_id: a.question_id,
          question_key: a.question_key,
          question_version: a.question_version,
          answer_status: a.answer_status,
          value: a.value_encrypted
            ? (JSON.parse(
                this.encryption.decrypt(a.value_encrypted),
              ) as unknown)
            : null,
          provenance_type: a.provenance_type,
          current_revision_no: a.current_revision_no,
        })),
      };
    }, actor.user_id);
  }

  listCaseDataSharing(actor: AuthenticatedUser, caseId: string) {
    return this.rls.withActor(async (manager) => {
      const sc = await manager
        .getRepository(ServiceCase)
        .findOne({ where: { case_id: caseId } });
      if (!sc) throw new NotFoundException('CASE_NOT_FOUND');
      const allowed =
        sc.owner_user_id === actor.user_id ||
        sc.patient_user_id === actor.user_id ||
        sc.assigned_provider_user_id === actor.user_id;
      if (!allowed) throw new ForbiddenException('CASE_ACCESS_DENIED');

      const [requests, grants, logs] = await Promise.all([
        manager.getRepository(DataAccessRequest).find({
          where: { case_id: caseId },
          order: { created_at: 'DESC' },
        }),
        manager.getRepository(DataSharingGrant).find({
          where: { case_id: caseId },
          order: { created_at: 'DESC' },
        }),
        manager.getRepository(DataAccessLog).find({
          where: { case_id: caseId },
          order: { created_at: 'DESC' },
          take: 100,
        }),
      ]);
      return { requests, grants, logs };
    }, actor.user_id);
  }

  listPatientGrantsAndLogs(actor: AuthenticatedUser) {
    return this.rls.withActor(async (manager) => {
      const grants = await manager
        .getRepository(DataSharingGrant)
        .createQueryBuilder('g')
        .where('g.patient_owner_user_id = :uid OR g.patient_user_id = :uid', {
          uid: actor.user_id,
        })
        .orderBy('g.created_at', 'DESC')
        .getMany();
      const requests = await manager
        .getRepository(DataAccessRequest)
        .createQueryBuilder('r')
        .where('r.patient_owner_user_id = :uid OR r.patient_user_id = :uid', {
          uid: actor.user_id,
        })
        .orderBy('r.created_at', 'DESC')
        .getMany();
      const logs = await manager
        .getRepository(DataAccessLog)
        .createQueryBuilder('l')
        .where(
          'l.case_id IN (SELECT sc.case_id FROM service_case.service_cases sc WHERE sc.owner_user_id = :uid OR sc.patient_user_id = :uid)',
          {
            uid: actor.user_id,
          },
        )
        .orderBy('l.created_at', 'DESC')
        .take(200)
        .getMany();
      return { requests, grants, logs };
    }, actor.user_id);
  }

  listAdminGovernanceAudit(actor: AuthenticatedUser, caseId?: string) {
    return this.rls.withAdmin(actor, async (manager) => {
      const logs = await manager.getRepository(DataAccessLog).find({
        where: caseId ? { case_id: caseId } : {},
        order: { created_at: 'DESC' },
        take: 250,
      });
      const grants = await manager.getRepository(DataSharingGrant).find({
        where: caseId ? { case_id: caseId } : {},
        order: { created_at: 'DESC' },
        take: 150,
      });
      const requests = await manager.getRepository(DataAccessRequest).find({
        where: caseId ? { case_id: caseId } : {},
        order: { created_at: 'DESC' },
        take: 150,
      });
      return { requests, grants, logs };
    });
  }

  async readSharedClinicalData(
    actor: AuthenticatedUser,
    caseId: string,
    rawType: string,
  ) {
    const dataType = rawType.toUpperCase() as DataSharingType;
    if (!DATA_SHARING_TYPES.includes(dataType)) {
      throw new BadRequestException(`INVALID_DATA_SHARING_TYPE:${rawType}`);
    }

    try {
      return await this.rls.withActor(async (manager) => {
        const sc = await manager.getRepository(ServiceCase).findOne({
          where: { case_id: caseId },
        });
        if (!sc) throw new NotFoundException('CASE_NOT_FOUND');
        if (sc.assigned_provider_user_id !== actor.user_id) {
          throw new ForbiddenException('PROVIDER_NOT_ASSIGNED_TO_CASE');
        }
        if (TERMINAL_CASE_STATUSES.has(sc.status)) {
          throw new ForbiddenException('CASE_CLOSED_DATA_SHARING_ENDED');
        }
        if (
          !(await currentProviderAuthorityWithin(
            manager,
            actor.user_id,
            sc.service_type_id,
          ))
        ) {
          throw new ForbiddenException(
            'CURRENT_SERVICE_AUTHORIZATION_REQUIRED',
          );
        }

        const now = new Date();
        const grants = await manager.getRepository(DataSharingGrant).find({
          where: {
            case_id: sc.case_id,
            provider_user_id: actor.user_id,
            status: 'ACTIVE',
          },
          order: { granted_at: 'DESC' },
        });

        const activeGrant = grants.find(
          (g) =>
            !g.revoked_at &&
            g.expires_at > now &&
            g.access_mode === 'READ_ONLY' &&
            g.allowed_data_types.includes(dataType),
        );

        if (!activeGrant) {
          throw new ForbiddenException(
            'DATA_SHARING_GRANT_REQUIRED_OR_EXPIRED',
          );
        }

        const subjectPatientId = await this.resolveSubjectPatientId(
          manager,
          sc,
          activeGrant,
        );
        const subjectUserId =
          activeGrant.patient_user_id ?? sc.patient_user_id ?? sc.owner_user_id;

        const from = activeGrant.time_range_from;
        const to = activeGrant.time_range_to;

        let payload: Record<string, unknown>;
        let recordCount = 0;

        if (dataType === 'MEDICATIONS') {
          const meds = subjectPatientId
            ? await manager.getRepository(PatientMedication).find({
                where: { patient_id: subjectPatientId },
                relations: { medication: true },
              })
            : [];
          const medIds = meds.map((m) => m.patient_medication_id);
          const plans = medIds.length
            ? await manager
                .getRepository(MedicationPlan)
                .createQueryBuilder('pl')
                .where('pl.patient_medication_id IN (:...ids)', { ids: medIds })
                .getMany()
            : [];
          recordCount = meds.length;
          payload = {
            access_mode: 'READ_ONLY',
            data_type: 'MEDICATIONS',
            medications: meds.map((m) => ({
              patient_medication_id: m.patient_medication_id,
              name: m.medication?.generic_name ?? m.custom_name ?? 'Unknown',
              is_active: m.is_active,
              provenance: 'prescribed_or_planned',
              plans: plans
                .filter(
                  (p) => p.patient_medication_id === m.patient_medication_id,
                )
                .map((p) => ({
                  plan_id: p.plan_id,
                  plan_type: p.plan_type,
                  frequency_count: p.frequency_count,
                  frequency_unit: p.frequency_unit,
                  start_date: p.start_date,
                  end_date: p.end_date,
                })),
            })),
          };
        } else if (dataType === 'MEDICATION_ADHERENCE') {
          const meds = subjectPatientId
            ? await manager.getRepository(PatientMedication).find({
                where: { patient_id: subjectPatientId },
                relations: { medication: true },
              })
            : [];
          const medIds = meds.map((m) => m.patient_medication_id);
          const plans = medIds.length
            ? await manager
                .getRepository(MedicationPlan)
                .createQueryBuilder('pl')
                .where('pl.patient_medication_id IN (:...ids)', { ids: medIds })
                .getMany()
            : [];
          const logQb = manager
            .getRepository(MedicationIntakeLog)
            .createQueryBuilder('lg');
          let logs: MedicationIntakeLog[] = [];
          if (medIds.length) {
            logQb.where('lg.patient_medication_id IN (:...ids)', {
              ids: medIds,
            });
            if (from) logQb.andWhere('lg.expected_at >= :from', { from });
            if (to) logQb.andWhere('lg.expected_at <= :to', { to });
            logs = await logQb
              .orderBy('lg.expected_at', 'DESC')
              .take(250)
              .getMany();
          }
          const adhQb = manager
            .getRepository(MedicationAdherence)
            .createQueryBuilder('ad');
          let adherenceRows: MedicationAdherence[] = [];
          if (medIds.length) {
            adhQb.where('ad.patient_medication_id IN (:...ids)', {
              ids: medIds,
            });
            if (from) adhQb.andWhere('ad.expected_at >= :from', { from });
            if (to) adhQb.andWhere('ad.expected_at <= :to', { to });
            adherenceRows = await adhQb
              .orderBy('ad.expected_at', 'DESC')
              .take(250)
              .getMany();
          }

          // Strict 3-source clinical provenance separation (P2-07)
          const prescribedOrPlanned = plans.map((p) => ({
            plan_id: p.plan_id,
            patient_medication_id: p.patient_medication_id,
            plan_type: p.plan_type,
            frequency_count: p.frequency_count,
            frequency_unit: p.frequency_unit,
            start_date: p.start_date,
            end_date: p.end_date,
            provenance: 'prescribed_or_planned' as const,
          }));
          const patientReportedIntake = logs
            .filter(
              (l) =>
                !l.source_type ||
                l.source_type === 'patient' ||
                l.source_type === 'caregiver',
            )
            .map((l) => ({
              log_id: l.log_id,
              patient_medication_id: l.patient_medication_id,
              status: l.status,
              expected_at: l.expected_at,
              taken_at: l.taken_at,
              dose_taken: l.dose_taken,
              source_type: l.source_type ?? 'patient',
              provenance: 'patient_reported_intake' as const,
            }));
          const deviceGeneratedData = logs
            .filter(
              (l) => l.source_type === 'device' || l.source_type === 'imported',
            )
            .map((l) => ({
              log_id: l.log_id,
              patient_medication_id: l.patient_medication_id,
              status: l.status,
              expected_at: l.expected_at,
              taken_at: l.taken_at,
              synced_at: l.synced_at,
              source_type: l.source_type,
              provenance: 'device_generated_data' as const,
            }));

          recordCount =
            prescribedOrPlanned.length +
            patientReportedIntake.length +
            deviceGeneratedData.length;
          payload = {
            access_mode: 'READ_ONLY',
            data_type: 'MEDICATION_ADHERENCE',
            prescribed_or_planned: prescribedOrPlanned,
            patient_reported_intake: patientReportedIntake,
            device_generated_data: deviceGeneratedData,
            adherence_summary: adherenceRows.map((a) => ({
              adherence_id: a.adherence_id,
              patient_medication_id: a.patient_medication_id,
              expected_at: a.expected_at,
              taken_at: a.taken_at,
              status: a.status,
              provenance: 'computed_adherence_metric' as const,
            })),
          };
        } else if (dataType === 'PRESCRIPTIONS') {
          const qb = manager
            .getRepository(Prescription)
            .createQueryBuilder('rx')
            .leftJoinAndSelect('rx.items', 'item');
          let prescriptions: Prescription[] = [];
          if (subjectPatientId) {
            qb.where('rx.patient_id = :pid', { pid: subjectPatientId });
            if (from) qb.andWhere('rx.created_at >= :from', { from });
            if (to) qb.andWhere('rx.created_at <= :to', { to });
            prescriptions = await qb
              .orderBy('rx.prescription_date', 'DESC')
              .take(100)
              .getMany();
          }
          recordCount = prescriptions.length;
          payload = {
            access_mode: 'READ_ONLY',
            data_type: 'PRESCRIPTIONS',
            prescriptions: prescriptions.map((rx) => ({
              prescription_id: rx.prescription_id,
              prescription_date: rx.prescription_date,
              doctor_name: rx.doctor_name,
              status: rx.status,
              provenance: 'prescribed_or_planned',
              items: rx.items?.map((it) => ({
                prescription_item_id: it.prescription_item_id,
                custom_name: it.custom_name,
                quantity: it.quantity,
                dosage: it.dosage,
                duration: it.duration,
                instructions: it.instructions,
              })),
            })),
          };
        } else if (dataType === 'HEALTH_OBSERVATIONS') {
          const qb = manager
            .getRepository(HealthObservation)
            .createQueryBuilder('ho')
            .where('ho.user_id = :uid', { uid: subjectUserId });
          if (from) qb.andWhere('ho.recorded_at >= :from', { from });
          if (to) qb.andWhere('ho.recorded_at <= :to', { to });
          const observations = await qb
            .orderBy('ho.recorded_at', 'DESC')
            .take(200)
            .getMany();
          recordCount = observations.length;
          payload = {
            access_mode: 'READ_ONLY',
            data_type: 'HEALTH_OBSERVATIONS',
            observations: observations.map((o) => ({
              observation_id: o.observation_id,
              data_type: o.data_type,
              recorded_at: o.recorded_at,
              source_unit: o.source_unit,
              payload: o.payload,
              provenance: 'device_generated_data',
            })),
          };
        } else if (dataType === 'CLINICAL_HISTORY') {
          const answers = sc.intake_session_id
            ? await manager.getRepository(IntakeAnswer).find({
                where: { session_id: sc.intake_session_id },
              })
            : [];
          recordCount = answers.length;
          payload = {
            access_mode: 'READ_ONLY',
            data_type: 'CLINICAL_HISTORY',
            intake_session_id: sc.intake_session_id,
            answers: answers.map((a) => {
              const decrypted = a.value_encrypted
                ? (JSON.parse(
                    this.encryption.decrypt(a.value_encrypted),
                  ) as unknown)
                : null;
              return {
                question_id: a.question_id,
                question_key: a.question_key,
                question_version: a.question_version,
                answer_status: a.answer_status,
                value: a.answer_status === 'INVALIDATED' ? null : decrypted,
                prior_value:
                  a.answer_status === 'INVALIDATED' ? decrypted : null,
                invalidated_at: a.invalidated_at,
                invalidation_reason: a.invalidation_reason,
                invalidated_by_question_key: a.invalidated_by_question_key,
                provenance: a.provenance_type,
                current_revision_no: a.current_revision_no,
              };
            }),
          };
        } else {
          // ATTACHMENTS / LAB_RESULTS scoped to this consultation
          const attachments = await manager.query<
            Array<{
              attachment_id: string;
              detected_mime_type: string;
              declared_mime_type: string;
              size_bytes: number;
              scan_status: string;
              scan_state: string;
              document_type: string | null;
              intake_session_id: string | null;
              question_id: string | null;
              created_at: Date;
            }>
          >(
            `SELECT attachment_id, detected_mime_type, declared_mime_type, size_bytes, scan_status, scan_state, document_type, intake_session_id, question_id, created_at
             FROM service_case.attachments
             WHERE case_id = $1 AND deleted_at IS NULL AND archived_at IS NULL
             ORDER BY created_at DESC`,
            [sc.case_id],
          );
          recordCount = attachments.length;
          payload = {
            access_mode: 'READ_ONLY',
            data_type: dataType,
            attachments,
          };
        }

        await this.writeAccessLog(manager, {
          grantId: activeGrant.grant_id,
          requestId: activeGrant.request_id,
          caseId: sc.case_id,
          actor,
          action:
            dataType === 'MEDICATION_ADHERENCE'
              ? 'ADHERENCE_SUMMARY_VIEWED'
              : 'DATA_VIEWED',
          dataType,
          recordCount,
          decision: 'ALLOW',
          reasonCode: 'ACTIVE_GRANT_READ_ONLY',
        });

        return {
          grant_id: activeGrant.grant_id,
          expires_at: activeGrant.expires_at,
          ...payload,
        };
      }, actor.user_id);
    } catch (err) {
      if (err instanceof ForbiddenException) {
        await this.rls
          .withActor(
            (m) =>
              this.writeAccessLog(m, {
                caseId,
                actor,
                action: 'ACCESS_DENIED',
                dataType,
                decision: 'DENY',
                reasonCode: err.message || 'FORBIDDEN',
              }),
            actor.user_id,
          )
          .catch(() => undefined);
      }
      throw err;
    }
  }

  async getSharedAttachmentSignedUrl(
    actor: AuthenticatedUser,
    caseId: string,
    attachmentId: string,
  ): Promise<{ url: string; expires_at: string; grant_id: string }> {
    return this.executeGrantScopedAttachmentOp(
      actor,
      caseId,
      attachmentId,
      async (manager, activeGrant) => {
        const res = await this.attachments.issueGrantScopedSignedUrl(
          manager,
          caseId,
          attachmentId,
          actor,
          {
            from: activeGrant.time_range_from,
            to: activeGrant.time_range_to,
          },
        );
        await this.writeAccessLog(manager, {
          grantId: activeGrant.grant_id,
          requestId: activeGrant.request_id,
          caseId,
          actor,
          action: 'DATA_VIEWED',
          dataType: 'ATTACHMENTS',
          recordCount: 1,
          decision: 'ALLOW',
          reasonCode: 'GRANT_SCOPED_ATTACHMENT_URL_ISSUED',
          metadata: { attachment_id: attachmentId },
        });
        return {
          url: res.url,
          expires_at: res.expires_at,
          grant_id: activeGrant.grant_id,
        };
      },
    );
  }

  async downloadSharedAttachmentContent(
    actor: AuthenticatedUser,
    caseId: string,
    attachmentId: string,
    token: string,
  ): Promise<{ bytes: Buffer; mimeType: string }> {
    return this.executeGrantScopedAttachmentOp(
      actor,
      caseId,
      attachmentId,
      async (manager, activeGrant) => {
        const file = await this.attachments.downloadGrantScopedAttachment(
          manager,
          caseId,
          attachmentId,
          actor,
          token,
          {
            from: activeGrant.time_range_from,
            to: activeGrant.time_range_to,
          },
        );
        await this.writeAccessLog(manager, {
          grantId: activeGrant.grant_id,
          requestId: activeGrant.request_id,
          caseId,
          actor,
          action: 'DATA_DOWNLOADED',
          dataType: 'ATTACHMENTS',
          recordCount: 1,
          decision: 'ALLOW',
          reasonCode: 'GRANT_SCOPED_ATTACHMENT_DOWNLOADED',
          metadata: { attachment_id: attachmentId },
        });
        return file;
      },
    );
  }

  private async executeGrantScopedAttachmentOp<T>(
    actor: AuthenticatedUser,
    caseId: string,
    attachmentId: string,
    op: (manager: EntityManager, grant: DataSharingGrant) => Promise<T>,
  ): Promise<T> {
    try {
      return await this.rls.withActor(async (manager) => {
        const sc = await manager
          .getRepository(ServiceCase)
          .findOne({ where: { case_id: caseId } });
        if (!sc) throw new NotFoundException('CASE_NOT_FOUND');
        if (sc.assigned_provider_user_id !== actor.user_id) {
          throw new ForbiddenException('PROVIDER_NOT_ASSIGNED_TO_CASE');
        }
        if (TERMINAL_CASE_STATUSES.has(sc.status)) {
          throw new ForbiddenException('CASE_CLOSED_DATA_SHARING_ENDED');
        }
        if (
          !(await currentProviderAuthorityWithin(
            manager,
            actor.user_id,
            sc.service_type_id,
          ))
        ) {
          throw new ForbiddenException(
            'CURRENT_SERVICE_AUTHORIZATION_REQUIRED',
          );
        }

        const now = new Date();
        const grants = await manager.getRepository(DataSharingGrant).find({
          where: {
            case_id: sc.case_id,
            provider_user_id: actor.user_id,
            status: 'ACTIVE',
          },
          order: { granted_at: 'DESC' },
        });
        const activeGrant = grants.find(
          (g) =>
            !g.revoked_at &&
            g.expires_at > now &&
            g.access_mode === 'READ_ONLY' &&
            (g.allowed_data_types.includes('ATTACHMENTS') ||
              g.allowed_data_types.includes('LAB_RESULTS')),
        );
        if (!activeGrant) {
          throw new ForbiddenException(
            'DATA_SHARING_GRANT_REQUIRED_OR_EXPIRED',
          );
        }
        return op(manager, activeGrant);
      }, actor.user_id);
    } catch (err) {
      if (err instanceof ForbiddenException) {
        await this.rls
          .withActor(
            (m) =>
              this.writeAccessLog(m, {
                caseId,
                actor,
                action: 'EXPORT_DENIED',
                dataType: 'ATTACHMENTS',
                decision: 'DENY',
                reasonCode: err.message || 'EXPORT_FORBIDDEN',
                metadata: { attachment_id: attachmentId },
              }),
            actor.user_id,
          )
          .catch(() => undefined);
      }
      throw err;
    }
  }

  /* ═══════════════════════════════════════════════════════════════════
   * Helpers
   * ═══════════════════════════════════════════════════════════════════ */

  private async resolveSubjectPatientId(
    manager: EntityManager,
    sc: ServiceCase,
    grant: DataSharingGrant,
  ): Promise<string | null> {
    if (grant.actual_patient_id) return grant.actual_patient_id;
    if (sc.actual_patient_id) return sc.actual_patient_id;
    const uid = grant.patient_user_id ?? sc.patient_user_id;
    if (!uid) return null;
    const p = await manager
      .getRepository(Patient)
      .findOne({ where: { user_id: uid } });
    return p?.patient_id ?? null;
  }

  private async writeAccessLog(
    manager: EntityManager,
    params: {
      grantId?: string | null;
      requestId?: string | null;
      caseId: string;
      actor: AuthenticatedUser;
      action: DataAccessLog['action'];
      dataType?: string | null;
      recordCount?: number;
      decision: 'ALLOW' | 'DENY';
      reasonCode: string;
      metadata?: Record<string, unknown>;
    },
  ): Promise<void> {
    await manager.getRepository(DataAccessLog).save({
      grant_id: params.grantId ?? null,
      request_id: params.requestId ?? null,
      case_id: params.caseId,
      actor_user_id: params.actor.user_id,
      actor_role: params.actor.role,
      action: params.action,
      data_type: params.dataType ?? null,
      record_count: params.recordCount ?? 0,
      decision: params.decision,
      reason_code: params.reasonCode,
      metadata: params.metadata ?? {},
    });
    await this.audit.log({
      entityType: 'data_sharing',
      entityId: params.grantId ?? params.requestId ?? params.caseId,
      action: `data_sharing.${params.action.toLowerCase()}`,
      userId: params.actor.user_id,
      result: params.decision === 'ALLOW' ? 'allowed' : 'denied',
      payload: {
        case_id: params.caseId,
        data_type: params.dataType ?? null,
        reason_code: params.reasonCode,
      },
      entityManager: manager,
    });
  }
}
