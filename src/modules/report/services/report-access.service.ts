import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';

import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { CaregiverPermission } from '../../userProfile/enums/caregiver-permission.enum';
import { AuditService } from '../../audit/services/audit.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import type { ReportQueryDto } from '../dto/report-query.dto';

/**
 * Data source attribution for report rows.
 * Every report record should carry its source so consumers can distinguish
 * patient-self entries from caregiver-logged or device-imported entries.
 */
export type DataSourceType = 'patient' | 'caregiver' | 'device' | 'imported';

/**
 * Attribution as it appears on a report row. `unknown` is a real, disclosable
 * state for historical rows whose origin was never recorded — the alternative
 * (picking a plausible source) would fabricate provenance.
 */
export type ReportedSource = DataSourceType | 'unknown';

export interface DataAttribution {
  source: ReportedSource;
  recordedByUserId: string | null;
  recordedAt: Date;
  eventTime?: Date | null;
  syncedAt?: Date | null;
}

/**
 * ReportAccessService — gate for report and adherence endpoints.
 *
 * Reports are sensitive aggregated data. Every read requires:
 *   1. a resolved subject through `PatientAccessService` (self, or a caregiver
 *      inside a live Connection with a current consent);
 *   2. `VIEW_REPORTS` or `VIEW_ADHERENCE` on that relationship — the two are
 *      independent grants and one never implies the other;
 *   3. scope limited to that subject's rows;
 *   4. an audit `care_report.viewed` event, and a `caregiver.access_denied`
 *      event when a denial happens inside the transaction.
 *
 * The read and the audit share ONE transaction, and that transaction also
 * carries the row-level-security actor: `medication.patient_medications` is
 * RLS-protected (migration 1799600000000), so a query issued on the pool instead
 * of this transaction would silently return zero rows under a least-privilege
 * role. The authorization lock (`lockCurrentCaregiverAccess`) happens on the same
 * connection, which is what makes "revoked while the report is being produced"
 * deterministic.
 */
@Injectable()
export class ReportAccessService {
  constructor(
    private readonly patientAccess: PatientAccessService,
    private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly rls: RlsContextService,
  ) {}

  /** Public authority check, reused by callers that only need the decision. */
  async authorizeReportAccess(
    actor: AuthenticatedUser,
    patientId: string,
    requiredPermission:
      CaregiverPermission.VIEW_REPORTS | CaregiverPermission.VIEW_ADHERENCE,
  ) {
    return this.patientAccess.resolvePatientForActor(
      actor,
      patientId,
      requiredPermission,
    );
  }

  private async withAuthorizedRead<T>(
    actor: AuthenticatedUser,
    patientId: string,
    permission:
      CaregiverPermission.VIEW_REPORTS | CaregiverPermission.VIEW_ADHERENCE,
    work: (manager: EntityManager, subjectId: string) => Promise<T>,
  ): Promise<T> {
    const patient = await this.authorizeReportAccess(
      actor,
      patientId,
      permission,
    );
    try {
      return await this.dataSource.transaction(async (manager) => {
        // RLS actor first: everything below runs on this connection.
        await this.rls.applyActor(manager, actor.user_id);
        await this.patientAccess.lockCurrentCaregiverAccess(
          manager,
          patient.patient_id,
          actor.user_id,
          permission,
        );
        const result = await work(manager, patient.patient_id);
        await this.audit.log({
          entityType: 'patient',
          entityId: patient.patient_id,
          action: 'care_report.viewed',
          userId: actor.user_id,
          entityManager: manager,
          payload: { permission },
        });
        return result;
      });
    } catch (error) {
      if (error instanceof ForbiddenException) {
        const response = error.getResponse();
        const code =
          typeof response === 'object' &&
          response !== null &&
          'error_code' in response
            ? String(response.error_code)
            : 'SUBJECT_ACCESS_DENIED';
        await this.audit.log({
          entityType: 'patient',
          entityId: patient.patient_id,
          action: 'caregiver.access_denied',
          userId: actor.user_id,
          payload: { reason: code, permission },
        });
      }
      throw error;
    }
  }

  private range(query: ReportQueryDto): { from: Date | null; to: Date | null } {
    const from = query.from ? new Date(query.from) : null;
    const to = query.to ? new Date(query.to) : null;
    if (from && to && from > to) {
      throw new BadRequestException('from must not be after to');
    }
    return { from, to };
  }

  /** Intake history for one subject. Requires VIEW_REPORTS. */
  async listIntakes(
    actor: AuthenticatedUser,
    patientId: string,
    query: ReportQueryDto,
  ) {
    const { from, to } = this.range(query);
    return this.withAuthorizedRead(
      actor,
      patientId,
      CaregiverPermission.VIEW_REPORTS,
      async (manager, subjectId) => {
        const rows = await manager.query<
          Array<{
            log_id: string;
            patient_medication_id: string;
            status: string;
            expected_at: Date;
            taken_at: Date | null;
            created_at: Date;
            synced_at: Date | null;
            recorded_by_user_id: string | null;
            source_type: DataSourceType | null;
          }>
        >(
          `SELECT l.log_id, l.patient_medication_id, l.status, l.expected_at,
              l.taken_at, l.created_at, l.synced_at, l.recorded_by_user_id, l.source_type
         FROM medication.medication_intake_logs l
         JOIN medication.patient_medications pm
           ON pm.patient_medication_id = l.patient_medication_id
        WHERE pm.patient_id = $1
          AND ($2::timestamptz IS NULL OR l.expected_at >= $2)
          AND ($3::timestamptz IS NULL OR l.expected_at <= $3)
          AND ($4::uuid IS NULL OR pm.patient_medication_id = $4)
        ORDER BY l.expected_at DESC, l.log_id DESC LIMIT $5`,
          [
            subjectId,
            from,
            to,
            query.patient_medication_id ?? null,
            query.limit ?? 100,
          ],
        );

        return {
          patient_id: subjectId,
          items: rows.map((row) => ({
            id: row.log_id,
            patient_medication_id: row.patient_medication_id,
            status: row.status,
            expected_at: row.expected_at,
            attribution: this.buildAttribution({
              source: row.source_type ?? 'unknown',
              recordedByUserId: row.recorded_by_user_id,
              recordedAt: row.created_at,
              eventTime: row.taken_at,
              syncedAt: row.synced_at,
            }),
          })),
        };
      },
    );
  }

  /** Adherence summary for one subject. Requires VIEW_ADHERENCE (not reports). */
  async adherenceSummary(
    actor: AuthenticatedUser,
    patientId: string,
    query: ReportQueryDto,
  ) {
    const { from, to } = this.range(query);
    return this.withAuthorizedRead(
      actor,
      patientId,
      CaregiverPermission.VIEW_ADHERENCE,
      async (manager, subjectId) => {
        const rows = await manager.query<
          Array<{ status: string; count: string }>
        >(
          `SELECT a.status, count(*)::text AS count
         FROM medication.medication_adherence a
         JOIN medication.patient_medications pm
           ON pm.patient_medication_id = a.patient_medication_id
        WHERE pm.patient_id = $1
          AND ($2::timestamptz IS NULL OR a.expected_at >= $2)
          AND ($3::timestamptz IS NULL OR a.expected_at <= $3)
          AND ($4::uuid IS NULL OR pm.patient_medication_id = $4)
        GROUP BY a.status ORDER BY a.status`,
          [subjectId, from, to, query.patient_medication_id ?? null],
        );

        return {
          patient_id: subjectId,
          counts: rows.map((row) => ({
            status: row.status,
            count: Number(row.count),
          })),
        };
      },
    );
  }

  /**
   * Build data attribution metadata for a report row.
   *
   * An unknown origin stays `unknown`: historical rows are never back-filled
   * with a guessed source, and `eventTime`/`syncedAt`/`recordedAt` remain three
   * distinct timestamps so synchronization time can never impersonate clinical
   * event time.
   */
  buildAttribution(input: DataAttribution): DataAttribution {
    return input;
  }
}
