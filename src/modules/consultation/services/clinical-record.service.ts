import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

import {
  CLINICAL_OPS_SERVICE,
  assertCaseReadAccess,
  assertClinicalRecordTransition,
  assertClinicalScope,
  unwrapRow,
} from '../consultation.constants';
import { RlsContextService } from '../../security/services/rls-context.service';
import { AuditService } from '../../audit/services/audit.service';
import { ConsultationEventsService } from './consultation-events.service';

/**
 * ClinicalRecord service — versioned, scoped, append-only.
 *
 * Doctor and Pharmacist have different clinical scopes.
 * PrescriptionReference is a reference, not a prescribing engine.
 * Finalized records are amended via new versions, never overwritten.
 */
@Injectable()
export class ClinicalRecordService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly rls: RlsContextService,
    private readonly audit: AuditService,
    private readonly events: ConsultationEventsService,
  ) {}

  /**
   * Runs work with BOTH the RLS actor and the clinical service context.
   * clinical.* tables are service-context scoped; service_cases (read for
   * authorization) is actor-scoped. Both settings are required.
   */
  private async withActor<T>(
    actorUserId: string,
    fn: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.dataSource.transaction(async (manager) => {
      await manager.query<Record<string, unknown>[]>(
        `SELECT set_config('app.user_id', $1, true),
                set_config('app.rls_service', $2, true)`,
        [actorUserId, CLINICAL_OPS_SERVICE],
      );
      return fn(manager);
    });
  }

  async createDraft(input: {
    serviceCaseId: string;
    careRequestId?: string;
    careAssignmentId?: string;
    authorUserId: string;
    authorRole: string;
    fields: Record<string, unknown>;
  }): Promise<Record<string, unknown>> {
    // Scope validation (Doctor vs Pharmacist)
    assertClinicalScope(input.authorRole, input.fields);

    return this.withActor(input.authorUserId, async (manager) => {
      // Verify service case exists and author is assigned provider
      const caseRows = await manager.query<Record<string, unknown>[]>(
        `SELECT case_id, assigned_provider_user_id, status
         FROM service_case.service_cases WHERE case_id = $1`,
        [input.serviceCaseId],
      );
      if (caseRows.length === 0) {
        throw new NotFoundException('SERVICE_CASE_NOT_FOUND');
      }
      const serviceCase = caseRows[0];
      if (
        serviceCase.assigned_provider_user_id &&
        serviceCase.assigned_provider_user_id !== input.authorUserId
      ) {
        throw new ForbiddenException('NOT_ASSIGNED_PROVIDER');
      }

      const rows = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO clinical.clinical_records
           (service_case_id, care_request_id, care_assignment_id,
            author_user_id, author_role, version, status,
            reason_for_visit, confirmed_history, patient_shared_info,
            provider_findings, provider_assessment, recommendations,
            care_plan, prescription_reference_id, need_follow_up,
            referral_specialty)
         VALUES ($1, $2, $3, $4, $5, 1, 'DRAFT',
                 $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
         RETURNING *`,
        [
          input.serviceCaseId,
          input.careRequestId ?? null,
          input.careAssignmentId ?? null,
          input.authorUserId,
          input.authorRole,
          input.fields.reason_for_visit ?? null,
          input.fields.confirmed_history ?? null,
          input.fields.patient_shared_info ?? null,
          input.fields.provider_findings ?? null,
          input.fields.provider_assessment ?? null,
          input.fields.recommendations ?? null,
          input.fields.care_plan ?? null,
          input.fields.prescription_reference_id ?? null,
          input.fields.need_follow_up ?? false,
          input.fields.referral_specialty ?? null,
        ],
      );
      const record = unwrapRow(rows);

      // Audit
      await this.audit.log({
        entityType: 'clinical_record',
        entityId: record.record_id as string,
        action: 'clinical_record.created',
        userId: input.authorUserId,
        payload: { service_case_id: input.serviceCaseId, version: 1 },
        entityManager: manager,
      });

      // Event
      await this.events.clinicalRecordCreated(manager, {
        caseId: input.serviceCaseId,
        recipientUserId: input.authorUserId,
        recordId: record.record_id as string,
        version: 1,
      });

      return record;
    });
  }

  async updateDraft(input: {
    recordId: string;
    authorUserId: string;
    fields: Record<string, unknown>;
  }): Promise<Record<string, unknown>> {
    return this.withActor(input.authorUserId, async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM clinical.clinical_records WHERE record_id = $1 FOR UPDATE`,
        [input.recordId],
      );
      if (rows.length === 0) {
        throw new NotFoundException('CLINICAL_RECORD_NOT_FOUND');
      }
      const record = unwrapRow(rows);
      if (record.author_user_id !== input.authorUserId) {
        throw new ForbiddenException('NOT_RECORD_AUTHOR');
      }
      if (record.status !== 'DRAFT') {
        throw new ConflictException('RECORD_NOT_DRAFT');
      }

      // Scope validation
      assertClinicalScope(record.author_role as string, input.fields);

      const setClauses: string[] = [];
      const params: unknown[] = [];
      let idx = 1;
      const allowedFields = [
        'reason_for_visit',
        'confirmed_history',
        'patient_shared_info',
        'provider_findings',
        'provider_assessment',
        'recommendations',
        'care_plan',
        'prescription_reference_id',
        'need_follow_up',
        'referral_specialty',
      ];
      for (const field of allowedFields) {
        if (input.fields[field] !== undefined) {
          setClauses.push(`${field} = $${idx++}`);
          params.push(input.fields[field]);
        }
      }
      if (setClauses.length === 0) {
        return record;
      }
      setClauses.push(`updated_at = now()`);
      params.push(input.recordId);

      const updated = await manager.query<Record<string, unknown>[]>(
        `UPDATE clinical.clinical_records
         SET ${setClauses.join(', ')}
         WHERE record_id = $${idx}
         RETURNING *`,
        params,
      );

      // Audit
      await this.audit.log({
        entityType: 'clinical_record',
        entityId: input.recordId,
        action: 'clinical_record.updated',
        userId: input.authorUserId,
        entityManager: manager,
      });

      return unwrapRow(updated);
    });
  }

  async finalize(input: {
    recordId: string;
    authorUserId: string;
    authorRole?: string;
  }): Promise<Record<string, unknown>> {
    return this.withActor(input.authorUserId, async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM clinical.clinical_records WHERE record_id = $1 FOR UPDATE`,
        [input.recordId],
      );
      if (rows.length === 0) {
        throw new NotFoundException('CLINICAL_RECORD_NOT_FOUND');
      }
      const record = unwrapRow(rows);
      if (record.author_user_id !== input.authorUserId) {
        throw new ForbiddenException('NOT_RECORD_AUTHOR');
      }
      assertClinicalRecordTransition(
        record.status as 'DRAFT' | 'FINALIZED' | 'AMENDED' | 'SUPERSEDED',
        'FINALIZED',
      );

      const updated = await manager.query<Record<string, unknown>[]>(
        `UPDATE clinical.clinical_records
         SET status = 'FINALIZED', finalized_at = now(), finalized_by = $2,
             updated_at = now()
         WHERE record_id = $1
         RETURNING *`,
        [input.recordId, input.authorUserId],
      );

      // Audit
      await this.audit.log({
        entityType: 'clinical_record',
        entityId: input.recordId,
        action: 'clinical_record.finalized',
        userId: input.authorUserId,
        entityManager: manager,
      });

      // Event — CONSULTATION_SUMMARY_RECORDED
      await this.events.consultationSummaryRecorded(manager, {
        caseId: record.service_case_id as string,
        recipientUserId: input.authorUserId,
        recordId: input.recordId,
        version: record.version as number,
      });

      return unwrapRow(updated);
    });
  }

  async amend(input: {
    recordId: string;
    authorUserId: string;
    fields: Record<string, unknown>;
  }): Promise<Record<string, unknown>> {
    return this.withActor(input.authorUserId, async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM clinical.clinical_records WHERE record_id = $1 FOR UPDATE`,
        [input.recordId],
      );
      if (rows.length === 0) {
        throw new NotFoundException('CLINICAL_RECORD_NOT_FOUND');
      }
      const record = unwrapRow(rows);
      if (record.author_user_id !== input.authorUserId) {
        throw new ForbiddenException('NOT_RECORD_AUTHOR');
      }
      assertClinicalRecordTransition(
        record.status as 'DRAFT' | 'FINALIZED' | 'AMENDED' | 'SUPERSEDED',
        'AMENDED',
      );

      // Mark old as SUPERSEDED
      await manager.query(
        `UPDATE clinical.clinical_records
         SET status = 'SUPERSEDED', updated_at = now()
         WHERE record_id = $1`,
        [input.recordId],
      );

      // Create new version
      const newVersion = (record.version as number) + 1;
      const newRows = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO clinical.clinical_records
           (service_case_id, care_request_id, care_assignment_id,
            author_user_id, author_role, version, status,
            reason_for_visit, confirmed_history, patient_shared_info,
            provider_findings, provider_assessment, recommendations,
            care_plan, prescription_reference_id, need_follow_up,
            referral_specialty)
         VALUES ($1, $2, $3, $4, $5, $6, 'DRAFT',
                 $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
         RETURNING *`,
        [
          record.service_case_id,
          record.care_request_id,
          record.care_assignment_id,
          input.authorUserId,
          record.author_role,
          newVersion,
          input.fields.reason_for_visit ?? record.reason_for_visit,
          input.fields.confirmed_history ?? record.confirmed_history,
          input.fields.patient_shared_info ?? record.patient_shared_info,
          input.fields.provider_findings ?? record.provider_findings,
          input.fields.provider_assessment ?? record.provider_assessment,
          input.fields.recommendations ?? record.recommendations,
          input.fields.care_plan ?? record.care_plan,
          input.fields.prescription_reference_id ??
            record.prescription_reference_id,
          input.fields.need_follow_up ?? record.need_follow_up,
          input.fields.referral_specialty ?? record.referral_specialty,
        ],
      );
      const newRecord = newRows[0];

      // Audit
      await this.audit.log({
        entityType: 'clinical_record',
        entityId: newRecord.record_id as string,
        action: 'clinical_record.amended',
        userId: input.authorUserId,
        payload: {
          superseded_record_id: input.recordId,
          new_version: newVersion,
        },
        entityManager: manager,
      });

      // Event
      await this.events.clinicalRecordAmended(manager, {
        caseId: record.service_case_id as string,
        recipientUserId: input.authorUserId,
        recordId: newRecord.record_id as string,
        version: newVersion,
      });

      return newRecord;
    });
  }

  /**
   * Loads the owning service case and verifies the requester may read it.
   * Admins bypass; everyone else must be the case patient or the assigned
   * provider. This prevents cross-patient clinical record access (IDOR).
   */
  private async assertRecordReadAccess(
    manager: EntityManager,
    serviceCaseId: string,
    requesterUserId: string,
    requesterRole: string,
  ): Promise<void> {
    const caseRows = await manager.query<Record<string, unknown>[]>(
      `SELECT patient_user_id, assigned_provider_user_id
       FROM service_case.service_cases WHERE case_id = $1`,
      [serviceCaseId],
    );
    if (caseRows.length === 0) {
      throw new NotFoundException('SERVICE_CASE_NOT_FOUND');
    }
    assertCaseReadAccess(caseRows[0], requesterUserId, requesterRole);
  }

  async getById(
    recordId: string,
    requesterUserId: string,
    requesterRole: string,
  ): Promise<Record<string, unknown>> {
    return this.withActor(requesterUserId, async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM clinical.clinical_records WHERE record_id = $1`,
        [recordId],
      );
      if (rows.length === 0) {
        throw new NotFoundException('CLINICAL_RECORD_NOT_FOUND');
      }
      await this.assertRecordReadAccess(
        manager,
        rows[0].service_case_id as string,
        requesterUserId,
        requesterRole,
      );
      return unwrapRow(rows);
    });
  }

  async listVersions(
    recordId: string,
    requesterUserId: string,
    requesterRole: string,
  ): Promise<Record<string, unknown>[]> {
    return this.withActor(requesterUserId, async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM clinical.clinical_records
         WHERE service_case_id = (SELECT service_case_id FROM clinical.clinical_records WHERE record_id = $1)
         ORDER BY version ASC`,
        [recordId],
      );
      if (rows.length > 0) {
        await this.assertRecordReadAccess(
          manager,
          rows[0].service_case_id as string,
          requesterUserId,
          requesterRole,
        );
      }
      return rows;
    });
  }

  async listForCase(
    serviceCaseId: string,
    requesterUserId: string,
    requesterRole: string,
  ): Promise<Record<string, unknown>[]> {
    return this.withActor(requesterUserId, async (manager) => {
      await this.assertRecordReadAccess(
        manager,
        serviceCaseId,
        requesterUserId,
        requesterRole,
      );
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM clinical.clinical_records
         WHERE service_case_id = $1
         ORDER BY version DESC`,
        [serviceCaseId],
      );
      return rows;
    });
  }

  // ── ClinicalFinding ────────────────────────────────────────────────

  async createFinding(input: {
    recordId: string;
    authorUserId: string;
    authorRole?: string;
    findingType: string;
    description: string;
    source?: string;
  }): Promise<Record<string, unknown>> {
    return this.withActor(input.authorUserId, async (manager) => {
      // Verify record exists and author is record author
      const recordRows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM clinical.clinical_records WHERE record_id = $1`,
        [input.recordId],
      );
      if (recordRows.length === 0) {
        throw new NotFoundException('CLINICAL_RECORD_NOT_FOUND');
      }
      const record = recordRows[0];
      if (record.author_user_id !== input.authorUserId) {
        throw new ForbiddenException('NOT_RECORD_AUTHOR');
      }

      const rows = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO clinical.clinical_findings
           (record_id, finding_type, description, source, recorded_by)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [
          input.recordId,
          input.findingType,
          input.description,
          input.source ?? 'PROVIDER_OBSERVED',
          input.authorUserId,
        ],
      );

      // Audit
      await this.audit.log({
        entityType: 'clinical_finding',
        entityId: rows[0].finding_id as string,
        action: 'clinical_finding.created',
        userId: input.authorUserId,
        payload: { record_id: input.recordId, finding_type: input.findingType },
        entityManager: manager,
      });

      return unwrapRow(rows);
    });
  }

  async listFindings(
    recordId: string,
    requesterUserId: string,
    requesterRole: string,
  ): Promise<Record<string, unknown>[]> {
    return this.withActor(requesterUserId, async (manager) => {
      const recordRows = await manager.query<Record<string, unknown>[]>(
        `SELECT service_case_id FROM clinical.clinical_records WHERE record_id = $1`,
        [recordId],
      );
      if (recordRows.length === 0) {
        throw new NotFoundException('CLINICAL_RECORD_NOT_FOUND');
      }
      await this.assertRecordReadAccess(
        manager,
        recordRows[0].service_case_id as string,
        requesterUserId,
        requesterRole,
      );
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM clinical.clinical_findings
         WHERE record_id = $1
         ORDER BY created_at ASC`,
        [recordId],
      );
      return rows;
    });
  }

  // ── CarePlan ───────────────────────────────────────────────────────

  async createCarePlanItem(input: {
    recordId: string;
    authorUserId: string;
    authorRole?: string;
    itemType: string;
    description: string;
  }): Promise<Record<string, unknown>> {
    return this.withActor(input.authorUserId, async (manager) => {
      // Verify record exists and author is record author
      const recordRows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM clinical.clinical_records WHERE record_id = $1`,
        [input.recordId],
      );
      if (recordRows.length === 0) {
        throw new NotFoundException('CLINICAL_RECORD_NOT_FOUND');
      }
      const record = recordRows[0];
      if (record.author_user_id !== input.authorUserId) {
        throw new ForbiddenException('NOT_RECORD_AUTHOR');
      }

      const rows = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO clinical.care_plans
           (record_id, item_type, description, created_by)
         VALUES ($1, $2, $3, $4)
         RETURNING *`,
        [input.recordId, input.itemType, input.description, input.authorUserId],
      );

      // Audit
      await this.audit.log({
        entityType: 'care_plan',
        entityId: rows[0].plan_id as string,
        action: 'care_plan.created',
        userId: input.authorUserId,
        payload: { record_id: input.recordId, item_type: input.itemType },
        entityManager: manager,
      });

      return unwrapRow(rows);
    });
  }

  async listCarePlanItems(
    recordId: string,
    requesterUserId: string,
    requesterRole: string,
  ): Promise<Record<string, unknown>[]> {
    return this.withActor(requesterUserId, async (manager) => {
      const recordRows = await manager.query<Record<string, unknown>[]>(
        `SELECT service_case_id FROM clinical.clinical_records WHERE record_id = $1`,
        [recordId],
      );
      if (recordRows.length === 0) {
        throw new NotFoundException('CLINICAL_RECORD_NOT_FOUND');
      }
      await this.assertRecordReadAccess(
        manager,
        recordRows[0].service_case_id as string,
        requesterUserId,
        requesterRole,
      );
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM clinical.care_plans
         WHERE record_id = $1
         ORDER BY created_at ASC`,
        [recordId],
      );
      return rows;
    });
  }
}
