import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';

import { AuditService } from '../../audit/services/audit.service';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { MedicationPlan } from '../../../entities/medication/medication-plan.entity';
import { ConnectionType } from '../../connection/enums/connection-type.enum';
import { ConnectionStatus } from '../../connection/enums/connection-status.enum';
import { AuthorizationPolicyService } from '../../authorization/services/authorization-policy.service';
import { HealthAccessLevel } from '../../authorization/health-access-level';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { RlsContextService } from '../../security/services/rls-context.service';

/**
 * OPS-081 — «My Patients»: the ONLY doctor→patient list on the platform.
 *
 * RELATIONSHIP IS THE SOLE SOURCE OF ACCESS. A patient appears here exactly
 * when a `connections` row exists with:
 *   connection_type = 'doctor'      (the generic ConnectionType.DOCTOR —
 *                                    NO new relationship model, NO change
 *                                    to ConnectionTargetType semantics)
 *   acceptor_account_id = actor     (the doctor's USER account accepted)
 *   target_person_id  = patient_id  (the patient profile is the target)
 *   status = 'active'               (revoked rows never match — revocation
 *                                    takes effect on the NEXT read, there
 *                                    is no cache anywhere)
 *
 * Every read derives the scope from the CURRENT authenticated actor — the
 * service never accepts a doctor_id/patient_id ownership parameter.
 *
 * The overview runs through the ONE policy decision point (OPS-015
 * AuthorizationPolicyService.requireView, pinned to the doctor connection
 * type) — allowed AND denied decisions are view-audited there as
 * `health.view`, so the audit row count equals the actual view attempts and
 * exactly one row is written per logical view (no double-audit).
 *
 * MINIMUM PROJECTION (health-data minimization):
 *   list    → L0 identity (name), connected_at, relationship permissions.
 *   overview→ L0 identity + relationship metadata + ONE L1 aggregate
 *             (active medication-plan count). No measurements, symptoms,
 *             clinical notes, org data, or L2+/L3 data — the contractually
 *             required minimum for a V1 workspace, never a raw entity dump.
 *   The roadmap's «last activity / adherence band / follow-up» columns do
 *   NOT exist in the current data model — they are deliberately OMITTED
 *   (never invented).
 */
@Injectable()
export class DoctorPatientsService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(Patient)
    private readonly patients: Repository<Patient>,
    @InjectRepository(MedicationPlan)
    private readonly medicationPlans: Repository<MedicationPlan>,
    private readonly policy: AuthorizationPolicyService,
    private readonly audit: AuditService,
    /**
     * The L1 plan count joins `medication.patient_medications`, which is
     * RLS-protected (1799600000000).
     *
     * A doctor is neither the patient nor a caregiver, and the medication
     * policies model exactly those two subjects plus named background readers.
     * There is no doctor branch, and none is invented here: an admin/doctor RLS
     * read is a product/security decision (open decision DR-13). The consequence
     * is that a `medication_plans_total` computed under enforcement would be a
     * silent zero, i.e. a false clinical statement about a patient who may be on
     * ten medications. So when RLS is actually enforced and the actor cannot see
     * the patient's medication rows, the count is reported as `null` with
     * `plan_count_policy: 'DENIED_BY_RLS'` instead of a number.
     */
    @Optional()
    private readonly rls?: RlsContextService,
  ) {}

  /**
   * Counts medication plans through the RLS-protected medication record.
   *
   * `null` is not "zero": it means the connected role enforces RLS and the
   * doctor's identity matches no policy on `medication.patient_medications`, so
   * the true number is unknowable from this side of the wall. Returning 0 there
   * would be a fabricated clinical fact.
   */
  private async countPlansVisibleToActor(
    actor: AuthenticatedUser,
    patientId: string,
  ): Promise<{
    total: number | null;
    policy: 'VISIBLE' | 'DENIED_BY_RLS' | 'NOT_ENFORCED';
  }> {
    const planCountSql = `SELECT COUNT(*)::int AS count
           FROM medication.medication_plans mp
           JOIN medication.patient_medications pm
             ON pm.patient_medication_id = mp.patient_medication_id
          WHERE pm.patient_id = $1`;

    const countWithoutContext = async () => {
      const rows = await this.medicationPlans.query<Array<{ count: number }>>(
        planCountSql,
        [patientId],
      );
      return rows[0]?.count ?? 0;
    };

    if (!this.rls) {
      return { total: await countWithoutContext(), policy: 'NOT_ENFORCED' };
    }

    const enforcement = await this.rls.enforcementStatus();
    if (enforcement === 'bypassed') {
      // A superuser/owner role does not apply the policies, so the plain count
      // IS the real count — but the response says so instead of implying that
      // isolation was proven.
      return { total: await countWithoutContext(), policy: 'NOT_ENFORCED' };
    }

    // Enforced: only report a number when this actor can actually see the
    // patient's medication rows. Otherwise the count is structurally 0.
    const probe = await this.rls.withActor(
      (manager) =>
        manager.query<Array<{ visible: number }>>(
          `SELECT COUNT(*)::int AS visible
             FROM medication.patient_medications
            WHERE patient_id = $1`,
          [patientId],
        ),
      actor.user_id,
    );
    if ((probe[0]?.visible ?? 0) === 0) {
      return { total: null, policy: 'DENIED_BY_RLS' };
    }

    const rows = await this.rls.withActor(
      (manager) =>
        manager.query<Array<{ count: number }>>(planCountSql, [patientId]),
      actor.user_id,
    );
    return { total: rows[0]?.count ?? 0, policy: 'VISIBLE' };
  }

  /** The live active doctor-connection rows of THIS actor (paginated). */
  async listMyPatients(
    actor: AuthenticatedUser,
    page = 1,
    limit = 20,
  ): Promise<{
    total: number;
    page: number;
    limit: number;
    patients: Array<{
      patient_id: string;
      first_name: string | null;
      last_name: string | null;
      connected_at: Date;
      permissions: string[];
    }>;
  }> {
    const safeLimit = Math.min(Math.max(limit, 1), 100);
    const rows = await this.dataSource.query<
      Array<{
        patient_id: string;
        first_name: string | null;
        last_name: string | null;
        connected_at: Date;
        permissions: string;
      }>
    >(
      `SELECT c.target_person_id AS patient_id,
              p.first_name, p.last_name,
              c.created_at AS connected_at,
              c.permissions
         FROM connections c
         JOIN user_profiles.patients p ON p.patient_id = c.target_person_id
        WHERE c.acceptor_account_id = $1
          AND c.connection_type = $2
          AND c.status = $3
          AND c.revoked_at IS NULL
          AND (c.expires_at IS NULL OR c.expires_at > now())
        ORDER BY c.created_at DESC
        LIMIT $4 OFFSET $5`,
      [
        actor.user_id,
        ConnectionType.DOCTOR,
        ConnectionStatus.ACTIVE,
        safeLimit,
        (page - 1) * safeLimit,
      ],
    );
    const totalRows = await this.dataSource.query<Array<{ count: number }>>(
      `SELECT COUNT(*)::int AS count
         FROM connections
        WHERE acceptor_account_id = $1
          AND connection_type = $2
          AND status = $3
          AND revoked_at IS NULL
          AND (expires_at IS NULL OR expires_at > now())`,
      [actor.user_id, ConnectionType.DOCTOR, ConnectionStatus.ACTIVE],
    );

    return {
      total: totalRows[0]?.count ?? 0,
      page,
      limit: safeLimit,
      patients: rows.map((r) => ({
        patient_id: r.patient_id,
        first_name: r.first_name,
        last_name: r.last_name,
        connected_at: r.connected_at,
        // simple-array storage — the driver returns a comma-joined string
        permissions: r.permissions ? r.permissions.split(',') : [],
      })),
    };
  }

  /** L0 + relationship metadata + one L1 aggregate — never a raw entity. */
  async getPatientOverview(actor: AuthenticatedUser, patientId: string) {
    // The relationship must be a CURRENT, ACTIVE, type='doctor' connection.
    // Enforced through the ONE policy decision point with the doctor type
    // pinned — allowed and denied BOTH write the canonical `health.view`
    // audit row; a deny becomes the stable 403 HEALTH_ACCESS_DENIED.
    await this.policy.requireView({
      actor,
      targetPatientId: patientId,
      level: HealthAccessLevel.L1,
      connectionType: ConnectionType.DOCTOR,
    });

    const patient = await this.patients.findOne({
      where: { patient_id: patientId },
      select: ['patient_id', 'first_name', 'last_name', 'created_at'],
    });
    if (!patient) {
      // The connection row vanished between policy check and read — fail
      // closed with the canonical non-disclosing 404.
      throw new NotFoundException('Patient not found');
    }

    // ONE L1 aggregate: medication plans (the plan table keys by
    // patient_medication_id, so the patient join goes through
    // medication.patient_medications). Total only — there is NO is_active
    // column to invent an "active" filter from. No per-row loads, no other
    // clinical domains, no L2+ data.
    const planCount = await this.countPlansVisibleToActor(actor, patientId);

    const connection = await this.dataSource.query<
      Array<{ created_at: Date; permissions: string }>
    >(
      `SELECT created_at, permissions
         FROM connections
        WHERE acceptor_account_id = $1
          AND target_person_id = $2
          AND connection_type = $3
          AND status = $4
          AND revoked_at IS NULL
          AND (expires_at IS NULL OR expires_at > now())
        ORDER BY created_at DESC
        LIMIT 1`,
      [
        actor.user_id,
        patientId,
        ConnectionType.DOCTOR,
        ConnectionStatus.ACTIVE,
      ],
    );

    // The overview itself is a sensitive context the doctor just viewed —
    // audit it with the established workspace convention (ids only, NO
    // patient content in the payload).
    await this.audit.log({
      entityType: 'patient',
      entityId: patientId,
      action: 'doctor.patient.view',
      userId: actor.user_id,
      result: 'success',
      payload: {
        patient_id: patientId,
        connected_at: connection[0]?.created_at ?? null,
        medication_plans_total: planCount.total,
        medication_plans_policy: planCount.policy,
      },
    });

    return {
      patient: {
        patient_id: patient.patient_id,
        first_name: patient.first_name,
        last_name: patient.last_name,
        patient_since: patient.created_at,
      },
      relationship: {
        type: ConnectionType.DOCTOR,
        status: ConnectionStatus.ACTIVE,
        connected_at: connection[0]?.created_at ?? null,
        permissions: connection[0]?.permissions
          ? connection[0].permissions.split(',')
          : [],
      },
      care_summary: {
        medication_plans: {
          total: planCount.total,
          policy: planCount.policy,
        },
      },
    };
  }
}
