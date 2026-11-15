import * as fs from 'fs';
import * as path from 'path';

import dataSource from '../src/data-source';

/**
 * MIG-01 — migration revert ordering, proven instead of documented.
 *
 * The Care Circle RLS policies reference `user_profiles.relationship_consents`
 * (created by the consent migration), so reverting the chain in the wrong
 * order — consent before RLS — cannot work: the consent `down` drops a table
 * the policies still depend on. TypeORM reverts newest-first, which is the
 * only safe order (least-privilege contexts → phase-2 RLS → medication RLS →
 * refresh-token hash → measurement RLS → consent). This gate proves that
 * order end-to-end on an empty database:
 *
 *   1. the whole chain runs;
 *   2. the newest migrations revert one by one, in that exact order,
 *      and the consent table disappears only after every policy that
 *      references it is gone;
 *   3. the chain re-runs to the head and every RLS policy is back.
 *
 * Env-gated like the migration baseline: it needs an EMPTY database whose
 * name contains `revert` (so it can never be pointed at a shared one).
 */
const READY =
  Boolean(process.env.DB_HOST && process.env.DB_NAME) &&
  /revert/.test(process.env.DB_NAME ?? '');
const describeDb = READY ? describe : describe.skip;

if (!READY) {
  console.warn(
    'BLOCKED_ENVIRONMENT: migration-revert-chain e2e did not run — it needs DB_* env pointing at an empty database whose name contains "revert".',
  );
}

const MIGRATIONS_DIR = path.join(__dirname, '..', 'src', 'migrations');
const EXPECTED_COUNT = fs
  .readdirSync(MIGRATIONS_DIR)
  .filter((f) => /^\d+-\w+\.ts$/.test(f)).length;

describeDb('MIG-01 migration revert chain (empty database)', () => {
  const recorded = async (): Promise<string[]> => {
    const rows = await dataSource.query<Array<{ name: string }>>(
      `SELECT name FROM typeorm_migrations ORDER BY timestamp DESC, name DESC`,
    );
    return rows.map((r) => r.name);
  };

  beforeAll(async () => {
    await dataSource.initialize();
    const existing = await dataSource
      .query<Array<{ n: number }>>(
        `SELECT count(*)::int AS n FROM typeorm_migrations`,
      )
      .catch(() => [{ n: 0 }]); // table absent == nothing recorded yet
    if (existing[0].n !== 0) {
      throw new Error(
        'MIGRATION_REVERT_REQUIRES_EMPTY_DB: typeorm_migrations is not empty; refusing to run the revert chain on a populated database.',
      );
    }
  }, 300_000);

  afterAll(async () => {
    if (dataSource.isInitialized) await dataSource.destroy();
  });

  it('runs the whole chain, reverts the Phase-1 + Care Circle head in order, and re-runs cleanly', async () => {
    await dataSource.runMigrations();
    const atHead = await recorded();
    expect(atHead.length).toBe(EXPECTED_COUNT);
    expect(atHead[0]).toContain('Phase5ConsultationLifecycle');

    const phase2Policies = await dataSource.query<Array<{ n: number }>>(
      `SELECT count(*)::int AS n FROM pg_policies WHERE policyname LIKE '%_caregiver_read_v1'`,
    );
    expect(phase2Policies[0].n).toBeGreaterThan(10);

    // Revert newest-first: Phase-3 / Phase-2.2 / Phase-2.1 / Phase-2 / Phase-1 / provider migrations down to CareCircleLaunch,
    // then the MIG-01 Care Circle RLS/hash/consent chain down to
    // RelationshipConsentAndLegacyBridge so no policy references a dropped consent table.
    const expectedOrder = [
      'Phase5ConsultationLifecycle',
      'Phase4BookingFinance',
      'Phase3GapClosureFinal',
      'Phase31GapClosureAndSafetyControls',
      'Phase3MatchingEngineAndAvailability',
      'Phase3SafetyEngineFoundation',
      'Phase22FinalPolishAndRetentionTemplates',
      'Phase21HardeningRetentionAndClinicalIntegrity',
      'Phase2DataSharingAndPermissions',
      'Phase2IntakeGovernanceFoundation',
      'ProviderAuthorizationReadRls',
      'ProviderAuthorityLockSerialization',
      'ProviderPanelRegistrationAndPublicProfile',
      'ProviderDelegationPermission',
      'ProviderManualActivityPolicy',
      'ProviderDelegationAndActivity',
      'ProviderAuthorityBoundaries',
      'ProviderAuthorizationHistory',
      'ProviderOperationalPolicy',
      'ProviderReferenceHistory',
      'ConsentPolicyApprovalCompatibility',
      'CaseProviderMutationRls',
      'ProviderTrustFoundation',
      'ProfessionalDirectoryOptions',
      'PublicProfessionalProfiles',
      'ConsultationBootstrapIntegrity',
      'SystemActorAuditIntegrity',
      'LaunchReadiness',
      'ConsultationLifecycleConvergence',
      'ConsultationCommerceFreeze',
      'PharmacistIndependentHardening',
      'PharmacistServicesHardening',
      'PharmacistServicesSprint1',
      'CareCircleLaunch',
      'ConnectionRequestDuration',
      'RlsLeastPrivilegeContexts',
      'PatientRecordRlsPhase2',
      'PatientMedicationRls',
      'HashRefreshTokens',
      'CanonicalMeasurementRls',
      'RelationshipConsentAndLegacyBridge',
    ];
    for (const expected of expectedOrder) {
      const before = await recorded();
      await dataSource.undoLastMigration();
      const after = await recorded();
      expect(after.length).toBe(before.length - 1);
      expect(before[0]).toContain(expected);
      expect(after).not.toContain(before[0]);
    }

    // Consent table is gone; the measurement record table (older migration)
    // survives; no caregiver policy may remain anywhere.
    const consentTable = await dataSource.query<Array<{ exists: boolean }>>(
      `SELECT to_regclass('user_profiles.relationship_consents') IS NOT NULL AS exists`,
    );
    expect(consentTable[0].exists).toBe(false);
    const recordsTable = await dataSource.query<Array<{ exists: boolean }>>(
      `SELECT to_regclass('measurement.records') IS NOT NULL AS exists`,
    );
    expect(recordsTable[0].exists).toBe(true);
    const caregiverPolicies = await dataSource.query<Array<{ n: number }>>(
      `SELECT count(*)::int AS n FROM pg_policies WHERE policyname LIKE '%caregiver%'`,
    );
    expect(caregiverPolicies[0].n).toBe(0);

    // And the way back up must be just as clean.
    await dataSource.runMigrations();
    const restored = await recorded();
    expect(restored.length).toBe(EXPECTED_COUNT);
    const restoredPolicies = await dataSource.query<Array<{ n: number }>>(
      `SELECT count(*)::int AS n FROM pg_policies WHERE policyname LIKE '%_caregiver_read_v1'`,
    );
    expect(restoredPolicies[0].n).toBeGreaterThan(10);
    const consentBack = await dataSource.query<Array<{ exists: boolean }>>(
      `SELECT to_regclass('user_profiles.relationship_consents') IS NOT NULL AS exists`,
    );
    expect(consentBack[0].exists).toBe(true);
  }, 600_000);
});
