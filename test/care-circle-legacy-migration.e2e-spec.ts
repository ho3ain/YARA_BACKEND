import { randomUUID } from 'crypto';
import { DataSource, QueryRunner } from 'typeorm';
import { RelationshipConsentAndLegacyBridge1799300000002 } from '../src/migrations/1799300000002-RelationshipConsentAndLegacyBridge';

/** Destructive migration test is permitted only in the dedicated empty local test DB. */
const suite =
  process.env.RUN_CARE_CIRCLE_MIGRATION_TEST === '1' ? describe : describe.skip;
suite('Care Circle legacy migration on isolated PostgreSQL', () => {
  let db: DataSource;
  const migration = new RelationshipConsentAndLegacyBridge1799300000002();
  const patient = randomUUID(),
    patientUser = randomUUID();
  const caregiverUsers = Array.from({ length: 5 }, () => randomUUID());
  const caregivers = Array.from({ length: 5 }, () => randomUUID());
  const existingRevoked = randomUUID(),
    existingActive = randomUUID(),
    oldIdRevoked = randomUUID();
  let migratedId = '';

  async function transaction(work: (runner: QueryRunner) => Promise<void>) {
    const runner = db.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      await work(runner);
      await runner.commitTransaction();
    } catch (error) {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      throw error;
    } finally {
      await runner.release();
    }
  }

  beforeAll(async () => {
    if (
      process.env.NODE_ENV !== 'test' ||
      process.env.DB_HOST !== '127.0.0.1' ||
      process.env.DB_NAME !== 'yara_care_test_legacy' ||
      process.env.RUN_CARE_CIRCLE_MIGRATION_TEST !== '1'
    ) {
      throw new Error(
        'Refusing destructive migration checks outside the dedicated local test database',
      );
    }
    db = new DataSource({
      type: 'postgres',
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT),
      username: process.env.DB_USERNAME,
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
      synchronize: false,
      entities: [],
    });
    await db.initialize();
    const [state] = await db.query(`SELECT
      (SELECT count(*)::int FROM user_profiles.relationship_consents) AS consents,
      (SELECT count(*)::int FROM user_profiles.patient_caregivers) AS legacy`);
    if (state.consents !== 0 || state.legacy !== 0)
      throw new Error('Legacy migration DB must be fresh and empty');
    await transaction((runner) => migration.down(runner));
    const suffix = String(Math.floor(Math.random() * 100000000)).padStart(
      8,
      '0',
    );
    for (const [index, id] of [patientUser, ...caregiverUsers].entries()) {
      await db.query(
        `INSERT INTO auth.users (user_id,phone_number,role,status) VALUES ($1,$2,$3,'active')`,
        [id, `08${suffix}${index}`, index === 0 ? 'patient' : 'caregiver'],
      );
    }
    await db.query(
      `INSERT INTO user_profiles.patients (patient_id,user_id,first_name,last_name)
      VALUES ($1,$2,'Legacy','Patient')`,
      [patient, patientUser],
    );
    for (let i = 0; i < caregivers.length; i++) {
      await db.query(
        `INSERT INTO user_profiles.caregivers (caregiver_id,user_id,first_name,last_name)
        VALUES ($1,$2,'Legacy','Caregiver')`,
        [caregivers[i], caregiverUsers[i]],
      );
      await db.query(
        `INSERT INTO user_profiles.patient_caregivers (patient_id,caregiver_id,permissions,deleted_at)
        VALUES ($1,$2,ARRAY['view_medications'],CASE WHEN $3 THEN now() ELSE NULL END)`,
        [patient, caregivers[i], i === 3],
      );
    }
    await db.query(
      `INSERT INTO connections
      (id,requester_person_id,target_person_id,acceptor_person_id,acceptor_account_id,connection_type,permissions,status,revoked_at)
      VALUES ($1,$2,$2,$3,$4,'caregiver','view_medications','revoked',now()),
             ($5,$2,$2,$6,$7,'caregiver','view_reports','active',NULL),
             ($8,$9,$9,$10,$11,'caregiver','view_medications','revoked',now())`,
      [
        existingRevoked,
        patient,
        caregivers[1],
        caregiverUsers[1],
        existingActive,
        caregivers[2],
        caregiverUsers[2],
        oldIdRevoked,
        patientUser,
        caregivers[4],
        caregiverUsers[4],
      ],
    );
  });

  afterAll(async () => {
    if (db?.isInitialized) {
      try {
        await db.query(
          `DELETE FROM user_profiles.relationship_consents WHERE subject_user_id=$1`,
          [patientUser],
        );
        await db.query(
          `DELETE FROM connections WHERE acceptor_account_id=ANY($1::uuid[])`,
          [caregiverUsers],
        );
        await db.query(
          `DELETE FROM user_profiles.patients WHERE patient_id=$1`,
          [patient],
        );
        await db.query(
          `DELETE FROM user_profiles.caregivers WHERE caregiver_id=ANY($1::uuid[])`,
          [caregivers],
        );
        await db.query(`DELETE FROM auth.users WHERE user_id=ANY($1::uuid[])`, [
          [patientUser, ...caregiverUsers],
        ]);
      } finally {
        await db.destroy();
      }
    }
  });

  it('fails atomically on duplicate active rows rather than choosing a winner', async () => {
    const duplicates = [randomUUID(), randomUUID()];
    for (const id of duplicates)
      await db.query(
        `INSERT INTO connections
      (id,requester_person_id,target_person_id,acceptor_person_id,acceptor_account_id,connection_type,permissions,status)
      VALUES ($1,$2,$2,$3,$4,'caregiver','view_medications','active')`,
        [id, patient, caregivers[3], caregiverUsers[3]],
      );
    await expect(transaction((runner) => migration.up(runner))).rejects.toThrow(
      'Duplicate active caregiver connections',
    );
    const [table] = await db.query(
      `SELECT to_regclass('user_profiles.relationship_consents') AS name`,
    );
    expect(table.name).toBeNull();
    await db.query(`DELETE FROM connections WHERE id=ANY($1::uuid[])`, [
      duplicates,
    ]);
  });

  it('migrates only orphaned active legacy relationships without fabricating consent or reviving revoked rows', async () => {
    await transaction((runner) => migration.up(runner));
    const rows =
      await db.query(`SELECT id,acceptor_account_id,status,permissions,relationship_type
      FROM connections ORDER BY acceptor_account_id`);
    const migrated = rows.find(
      (row: { acceptor_account_id: string }) =>
        row.acceptor_account_id === caregiverUsers[0],
    );
    expect(migrated).toMatchObject({
      status: 'active',
      permissions: 'view_medications',
      relationship_type: 'legacy_migration',
    });
    migratedId = migrated.id;
    expect(
      rows.filter(
        (row: { acceptor_account_id: string }) =>
          row.acceptor_account_id === caregiverUsers[1],
      ),
    ).toMatchObject([{ id: existingRevoked, status: 'revoked' }]);
    expect(
      rows.filter(
        (row: { acceptor_account_id: string }) =>
          row.acceptor_account_id === caregiverUsers[2],
      ),
    ).toMatchObject([
      { id: existingActive, status: 'active', permissions: 'view_reports' },
    ]);
    expect(
      rows.some(
        (row: { acceptor_account_id: string }) =>
          row.acceptor_account_id === caregiverUsers[3],
      ),
    ).toBe(false);
    expect(
      rows.filter(
        (row: { acceptor_account_id: string }) =>
          row.acceptor_account_id === caregiverUsers[4],
      ),
    ).toMatchObject([{ id: oldIdRevoked, status: 'revoked' }]);
    const [consents] = await db.query(
      `SELECT count(*)::int AS n FROM user_profiles.relationship_consents`,
    );
    expect(consents.n).toBe(0);
    await expect(
      db.query(
        `INSERT INTO connections
      (requester_person_id,target_person_id,acceptor_person_id,acceptor_account_id,connection_type,permissions,status)
      VALUES ($1,$1,$2,$3,'caregiver','view_medications','active')`,
        [patient, caregivers[0], caregiverUsers[0]],
      ),
    ).rejects.toMatchObject({ code: '23505' });
  });

  it('refuses destructive rollback when consent evidence exists and retains relationships on a safe rollback', async () => {
    await db.query(
      `INSERT INTO user_profiles.relationship_consents
      (relationship_id,subject_user_id,actor_user_id,revision,policy_version,permission_snapshot,status,granted_at,granted_by)
      VALUES ($1,$2,$3,1,'test',ARRAY['view_medications'],'granted',now(),$2)`,
      [migratedId, patientUser, caregiverUsers[0]],
    );
    await expect(
      transaction((runner) => migration.down(runner)),
    ).rejects.toThrow(
      'Refusing to drop recorded relationship consent evidence',
    );
    const [before] = await db.query(
      `SELECT count(*)::int AS n FROM user_profiles.relationship_consents WHERE relationship_id=$1`,
      [migratedId],
    );
    expect(before.n).toBe(1);
    await db.query(
      `DELETE FROM user_profiles.relationship_consents WHERE relationship_id=$1`,
      [migratedId],
    );
    await transaction((runner) => migration.down(runner));
    const [retained] = await db.query(
      `SELECT id,status FROM connections WHERE id=$1`,
      [migratedId],
    );
    expect(retained).toMatchObject({ id: migratedId, status: 'active' });
    await transaction((runner) => migration.up(runner));
    const [count] = await db.query(
      `SELECT count(*)::int AS n FROM connections WHERE target_person_id=$1
      AND acceptor_account_id=$2 AND status='active'`,
      [patient, caregiverUsers[0]],
    );
    expect(count.n).toBe(1);
  });
});
