import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { MEASUREMENT_RLS_V3_SQL } from '../../../migrations/1799400000000-CanonicalMeasurementRls';
import {
  PATIENT_RECORD_PHASE2_POLICY_NAMES,
  PATIENT_RECORD_PHASE2_TABLES,
} from '../../../migrations/1799700000000-PatientRecordRlsPhase2';
import { RLS_MEASUREMENT_SERVICE_POLICY_NAMES } from '../../../migrations/1799800000000-RlsLeastPrivilegeContexts';

/**
 * RLS policy bootstrap / verification.
 *
 * Reproduced defect this replaces: the initializer unconditionally executed
 * `ALTER TABLE … ENABLE ROW LEVEL SECURITY` (and `DROP/CREATE POLICY`) on module
 * init. `ALTER TABLE` requires table ownership, so booting the application with
 * a least-privilege runtime role aborted the whole process with
 * `must be owner of table records` — which pushed deployments towards running the
 * API as the table owner/superuser, the exact configuration in which PostgreSQL
 * silently bypasses RLS.
 *
 * Contract now:
 *   - migration/owner credentials: apply the canonical policies (idempotent) and
 *     state plainly that this role bypasses RLS, so the layer is unproven;
 *   - least-privilege runtime credentials: never attempt DDL. Verify that the
 *     canonical policies exist on every protected table (the two measurement
 *     tables and `medication.patient_medications`) and that row security is
 *     enabled;
 *     refuse to start when it is not, because "RLS intended but missing" must
 *     fail closed rather than serve unprotected health data.
 */
@Injectable()
export class RlsInitializerService implements OnModuleInit {
  private readonly logger = new Logger(RlsInitializerService.name);

  constructor(private readonly dataSource: DataSource) {}

  async onModuleInit(): Promise<void> {
    const mode = await this.credentialMode();
    if (mode === 'absent') {
      // Nothing installed yet: the migration owns the DDL. Bootstrapping here
      // would require ownership the runtime role must not have.
      this.logger.warn(
        'Measurement tables are absent; skipping RLS bootstrap and verification',
      );
      return;
    }

    if (mode === 'owner') {
      await this.dataSource.query(MEASUREMENT_RLS_V3_SQL);
      // BOOT-RLS-001: this is a DEPLOYMENT/ENVIRONMENT notice, not a runtime
      // error. The policies are installed correctly; only the *process* role
      // bypasses them. We must never claim isolation is proven here, and we
      // must never disable RLS to silence the message.
      this.logger.warn(
        'RLS_ENFORCEMENT_UNPROVEN (environment, not a runtime error): canonical ' +
          'patient-data policies were applied, but the current database role is a ' +
          'table owner/superuser and therefore BYPASSES row-level security. Run the ' +
          'API with a NOSUPERUSER NOBYPASSRLS runtime role that owns no protected ' +
          'tables (see docs/MASTER_DOCUMENTATION.md §3); the initializer then verifies ' +
          'the policies and refuses to start if any are missing.',
      );
      return;
    }

    const state = await this.readPolicyState();
    const missing = state.policies.filter((policy) => policy.exists !== true);
    if (
      state.recordsRls !== true ||
      state.componentsRls !== true ||
      state.medicationsRls !== true ||
      state.phase2Rls !== true ||
      missing.length > 0
    ) {
      throw new Error(
        'RLS verification failed: patient-data policies/row security are not installed for this ' +
          `runtime role (records_rls=${state.recordsRls}, components_rls=${state.componentsRls}, ` +
          `medications_rls=${state.medicationsRls}, phase2_rls=${state.phase2Rls}, ` +
          `missing=${missing.map((policy) => policy.name).join(',') || 'none'})`,
      );
    }
    if (state.bypassesRls) {
      throw new Error(
        'RLS verification failed: current database role is superuser or has BYPASSRLS',
      );
    }
    this.logger.log(
      `Measurement RLS verified for non-owner role (${state.policies.length} policies, RLS forced=${state.forced})`,
    );
  }

  /** Which policy path this credential must take: DDL, verification, or none. */
  private async credentialMode(): Promise<'owner' | 'restricted' | 'absent'> {
    const [row] = await this.dataSource.query<
      Array<{
        privileged: boolean | null;
        owns: boolean | null;
        missing: boolean;
      }>
    >(
      `SELECT (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user) AS privileged,
              (SELECT bool_or(pg_has_role(current_user, c.relowner, 'USAGE'))
                 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                WHERE n.nspname = 'measurement' AND c.relname IN ('records','record_components')) AS owns,
              to_regclass('measurement.records') IS NULL AS missing`,
    );
    if (!row || row.missing) return 'absent';
    return row.privileged === true || row.owns === true
      ? 'owner'
      : 'restricted';
  }

  private async readPolicyState(): Promise<{
    recordsRls: boolean | null;
    componentsRls: boolean | null;
    medicationsRls: boolean | null;
    phase2Rls: boolean | null;
    forced: boolean;
    bypassesRls: boolean;
    policies: Array<{ name: string; exists: boolean }>;
  }> {
    const expected = [
      'measurement_patient_all_v3',
      'measurement_caregiver_read_v3',
      'measurement_caregiver_insert_v3',
      'measurement_component_read_v3',
      'measurement_component_patient_write_v3',
      'measurement_component_caregiver_insert_v3',
      // The medication record joined the same model in 1799600000000. A missing
      // policy here is not a warning: it means the most identifying clinical
      // table would be served unfiltered to the runtime role.
      'patient_medication_patient_all_v1',
      'patient_medication_caregiver_read_v1',
      'patient_medication_caregiver_write_v1',
      'patient_medication_service_read_v1',
      // Phase 2 (1799700000000): the rest of the patient record. The list is
      // generated by the migration itself so the two can never drift apart.
      ...PATIENT_RECORD_PHASE2_POLICY_NAMES,
      // DR-11: the measurement alert worker's dedicated read identity.
      ...RLS_MEASUREMENT_SERVICE_POLICY_NAMES,
    ];
    const tables = await this.dataSource.query<
      Array<{
        relname: string;
        relrowsecurity: boolean;
        relforcerowsecurity: boolean;
      }>
    >(
      `SELECT n.nspname || '.' || c.relname AS relname, c.relrowsecurity, c.relforcerowsecurity
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE (n.nspname = 'measurement' AND c.relname IN ('records','record_components'))
           OR (n.nspname = 'medication' AND c.relname = 'patient_medications')
           OR (n.nspname || '.' || c.relname) IN (${PATIENT_RECORD_PHASE2_TABLES.map(
             (table) => `'${table}'`,
           ).join(',')})
           OR (n.nspname = 'communication' AND c.relname IN ('chat_conversations','conversation_participants','chat_messages'))`,
    );
    const policies = await this.dataSource.query<Array<{ policyname: string }>>(
      `SELECT policyname FROM pg_policies
        WHERE (schemaname = 'measurement' AND tablename IN ('records','record_components'))
           OR (schemaname = 'medication' AND tablename = 'patient_medications')
           OR (schemaname IN ('medication','symptom','activity','routine','public','health','communication')
               AND tablename IN (${[
                 ...PATIENT_RECORD_PHASE2_TABLES.map((t) => t.split('.')[1]),
                 'chat_conversations',
                 'conversation_participants',
                 'chat_messages',
               ]
                 .map((table) => `'${table}'`)
                 .join(',')}))`,
    );
    const [role] = await this.dataSource.query<Array<{ bypasses: boolean }>>(
      `SELECT rolsuper OR rolbypassrls AS bypasses FROM pg_roles WHERE rolname = current_user`,
    );

    const installed = new Set(policies.map((policy) => policy.policyname));
    return {
      recordsRls:
        tables.find((table) => table.relname === 'measurement.records')
          ?.relrowsecurity ?? null,
      componentsRls:
        tables.find(
          (table) => table.relname === 'measurement.record_components',
        )?.relrowsecurity ?? null,
      medicationsRls:
        tables.find(
          (table) => table.relname === 'medication.patient_medications',
        )?.relrowsecurity ?? null,
      phase2Rls:
        tables.length > 0 &&
        [
          ...PATIENT_RECORD_PHASE2_TABLES,
          'communication.chat_conversations',
          'communication.conversation_participants',
          'communication.chat_messages',
        ].every(
          (name) =>
            tables.find((table) => table.relname === name)?.relrowsecurity ===
            true,
        ),
      forced:
        tables.length > 0 && tables.every((table) => table.relforcerowsecurity),
      bypassesRls: role?.bypasses === true,
      policies: expected.map((name) => ({ name, exists: installed.has(name) })),
    };
  }
}
