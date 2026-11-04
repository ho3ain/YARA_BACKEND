import { DataSource } from 'typeorm';
import { AddMedicationAppearance1799000000000 } from './1799000000000-AddMedicationAppearance';

/** Optional integration suite; requires an explicitly named disposable DB. */
const database = process.env.YARA_APPEARANCE_TEST_DB;
const describeDb =
  database && database.endsWith('_test') ? describe : describe.skip;

describeDb('medication appearance migration on PostgreSQL', () => {
  const db = new DataSource({
    type: 'postgres',
    host: process.env.YARA_TEST_PG_HOST || '/var/run/postgresql',
    port: Number(process.env.YARA_TEST_PG_PORT || 55432),
    username: process.env.YARA_TEST_PG_USER || process.env.USER || 'user',
    database: database || 'unused_test',
  });
  let createdSchema = false;
  beforeAll(async () => {
    await db.initialize();
    const [{ exists }] = await db.query<Array<{ exists: boolean }>>(
      "SELECT EXISTS (SELECT 1 FROM information_schema.schemata WHERE schema_name='medication') AS exists",
    );
    if (exists)
      throw new Error(
        'Refusing to use a database that already contains the medication schema',
      );
    await db.query('CREATE SCHEMA medication');
    createdSchema = true;
    await db.query(
      'CREATE TABLE medication.patient_medications (patient_medication_id uuid PRIMARY KEY)',
    );
    await db.query(
      "INSERT INTO medication.patient_medications VALUES ('00000000-0000-4000-8000-000000000001')",
    );
  });
  afterAll(async () => {
    if (db.isInitialized) {
      if (createdSchema) await db.query('DROP SCHEMA medication CASCADE');
      await db.destroy();
    }
  });
  it('retains legacy rows, enforces tokens and reverts cleanly', async () => {
    const migration = new AddMedicationAppearance1799000000000();
    const runner = db.createQueryRunner();
    await migration.up(runner);
    const [old] = await db.query<
      Array<{ appearance_icon: string | null; appearance_color: string | null }>
    >(
      'SELECT appearance_icon, appearance_color FROM medication.patient_medications',
    );
    expect(old).toEqual({ appearance_icon: null, appearance_color: null });
    await db.query(
      "UPDATE medication.patient_medications SET appearance_icon='Syringe', appearance_color='sky'",
    );
    const [changed] = await db.query<
      Array<{ appearance_icon: string | null; appearance_color: string | null }>
    >(
      'SELECT appearance_icon, appearance_color FROM medication.patient_medications',
    );
    expect(changed).toEqual({
      appearance_icon: 'Syringe',
      appearance_color: 'sky',
    });
    await expect(
      db.query(
        "UPDATE medication.patient_medications SET appearance_color='not-a-token'",
      ),
    ).rejects.toMatchObject({ code: '23514' });
    await migration.down(runner);
    const [count] = await db.query<Array<{ n: number }>>(
      'SELECT count(*)::int AS n FROM medication.patient_medications',
    );
    expect(count.n).toBe(1);
    await runner.release();
  });
});
