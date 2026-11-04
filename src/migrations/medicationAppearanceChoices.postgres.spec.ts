import { DataSource } from 'typeorm';
import {
  MEDICATION_APPEARANCE_COLORS,
  MEDICATION_APPEARANCE_ICONS,
} from '../modules/medication/contracts/medication-appearance.contract';
import { AddMedicationAppearance1799000000000 } from './1799000000000-AddMedicationAppearance';
import { ExpandMedicationAppearanceChoices1799100000000 } from './1799100000000-ExpandMedicationAppearanceChoices';

// Safety gate: never use an unnamed/non-disposable database or existing schema.
const database = process.env.YARA_APPEARANCE_TEST_DB;
const describeDb =
  database && database.endsWith('_test') ? describe : describe.skip;

describeDb('expanded medication appearance on PostgreSQL', () => {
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
    const setupRunner = db.createQueryRunner();
    await new AddMedicationAppearance1799000000000().up(setupRunner);
    await setupRunner.release();
    await db.query(
      "UPDATE medication.patient_medications SET appearance_icon='Syringe', appearance_color='sky'",
    );
  });
  afterAll(async () => {
    if (db.isInitialized) {
      if (createdSchema) await db.query('DROP SCHEMA medication CASCADE');
      await db.destroy();
    }
  });

  it('preserves existing choices, accepts every token, rejects unknowns and prevents lossy rollback', async () => {
    const migration = new ExpandMedicationAppearanceChoices1799100000000();
    const runner = db.createQueryRunner();
    await migration.up(runner);
    const read = async () =>
      (
        await db.query<
          Array<{
            appearance_icon: string | null;
            appearance_color: string | null;
          }>
        >(
          'SELECT appearance_icon, appearance_color FROM medication.patient_medications',
        )
      )[0];
    expect(await read()).toEqual({
      appearance_icon: 'Syringe',
      appearance_color: 'sky',
    });
    for (const icon of MEDICATION_APPEARANCE_ICONS) {
      await db.query(
        'UPDATE medication.patient_medications SET appearance_icon=$1',
        [icon],
      );
      expect((await read()).appearance_icon).toBe(icon);
    }
    for (const color of MEDICATION_APPEARANCE_COLORS) {
      await db.query(
        'UPDATE medication.patient_medications SET appearance_color=$1',
        [color],
      );
      expect((await read()).appearance_color).toBe(color);
    }
    await expect(
      db.query(
        "UPDATE medication.patient_medications SET appearance_icon='unknown'",
      ),
    ).rejects.toMatchObject({ code: '23514' });
    await expect(
      db.query(
        "UPDATE medication.patient_medications SET appearance_color='unknown'",
      ),
    ).rejects.toMatchObject({ code: '23514' });
    // The last loop left new choices in the row. Rollback must fail before
    // dropping any constraints or silently clearing the user's preferences.
    await expect(migration.down(runner)).rejects.toThrow(
      'new choices are in use',
    );
    expect(await read()).toEqual({
      appearance_icon: 'other_leaf',
      appearance_color: 'graphite',
    });
    await db.query(
      "UPDATE medication.patient_medications SET appearance_icon='tablet_heart', appearance_color='no_color'",
    );
    expect(await read()).toEqual({
      appearance_icon: 'tablet_heart',
      appearance_color: 'no_color',
    });
    await db.query(
      "UPDATE medication.patient_medications SET appearance_icon='Syringe', appearance_color='sky'",
    );
    await migration.down(runner);
    expect(await read()).toEqual({
      appearance_icon: 'Syringe',
      appearance_color: 'sky',
    });
    await expect(
      db.query(
        "UPDATE medication.patient_medications SET appearance_icon='tablet_heart'",
      ),
    ).rejects.toMatchObject({ code: '23514' });
    await db.query(
      'UPDATE medication.patient_medications SET appearance_icon=NULL, appearance_color=NULL',
    );
    expect(await read()).toEqual({
      appearance_icon: null,
      appearance_color: null,
    });
    await runner.release();
  });
});
