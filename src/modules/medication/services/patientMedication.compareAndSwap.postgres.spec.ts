import 'reflect-metadata';
import { ConflictException } from '@nestjs/common';
import { DataSource, EntitySchema, Repository } from 'typeorm';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';
import { Medication } from '../../../entities/medication/medication.entity';
import { PatientMedicationService } from './patientMedication.service';
import { DrugInteractionService } from './drugInteraction.service';
import { MedicationAdherenceAnalyticsService } from '../../medication-adherence/services/medicationAdherenceAnalytics.service';
import { AddMedicationAppearance1799000000000 } from '../../../migrations/1799000000000-AddMedicationAppearance';
import { ExpandMedicationAppearanceChoices1799100000000 } from '../../../migrations/1799100000000-ExpandMedicationAppearanceChoices';

const database = process.env.YARA_APPEARANCE_TEST_DB;
const describeDb =
  database && database.endsWith('_test') ? describe : describe.skip;
const ID = '00000000-0000-4000-8000-000000000011';
const PATIENT = '00000000-0000-4000-8000-000000000012';

/** A tiny schema mapping exercises the production service's real SQL on PostgreSQL. */
const MedicationSchema = new EntitySchema<PatientMedication>({
  name: 'PatientMedication',
  target: PatientMedication,
  schema: 'medication',
  tableName: 'patient_medications',
  columns: {
    patient_medication_id: { type: 'uuid', primary: true },
    patient_id: { type: 'uuid' },
    medication_id: { type: 'uuid', nullable: true },
    custom_name: { type: 'varchar', nullable: true },
    condition_state: { type: 'varchar' },
    condition_id: { type: 'uuid', nullable: true },
    condition_custom: { type: 'varchar', nullable: true },
    is_active: { type: 'boolean' },
    intake_advice: { type: 'text', nullable: true },
    appearance_icon: { type: 'varchar', nullable: true },
    appearance_color: { type: 'varchar', nullable: true },
    critical_reminder_enabled: { type: 'boolean' },
    updated_at: { type: 'timestamptz' },
  },
});

describeDb('patient medication atomic version guard (PostgreSQL)', () => {
  const db = new DataSource({
    type: 'postgres',
    host: process.env.YARA_TEST_PG_HOST || '/var/run/postgresql',
    port: Number(process.env.YARA_TEST_PG_PORT || 55432),
    username: process.env.YARA_TEST_PG_USER || process.env.USER || 'user',
    database: database || 'unused_test',
    entities: [MedicationSchema],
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
    await db.query(`CREATE TABLE medication.patient_medications (
      patient_medication_id uuid PRIMARY KEY, patient_id uuid NOT NULL,
      medication_id uuid, custom_name varchar, condition_state varchar NOT NULL,
      condition_id uuid, condition_custom varchar, is_active boolean NOT NULL,
      intake_advice text, appearance_icon varchar, appearance_color varchar,
      critical_reminder_enabled boolean NOT NULL, updated_at timestamptz NOT NULL
    )`);
    const runner = db.createQueryRunner();
    await new AddMedicationAppearance1799000000000().up(runner);
    await new ExpandMedicationAppearanceChoices1799100000000().up(runner);
    await runner.release();
  });
  afterAll(async () => {
    if (db.isInitialized) {
      if (createdSchema) await db.query('DROP SCHEMA medication CASCADE');
      await db.destroy();
    }
  });

  it('persists a new shape and explicit no-color through the real versioned service and a fresh read', async () => {
    const id = '00000000-0000-4000-8000-000000000013';
    await db.query(
      `INSERT INTO medication.patient_medications
      (patient_medication_id, patient_id, condition_state, is_active, critical_reminder_enabled, updated_at)
      VALUES ($1,$2,'PREFER_NOT_TO_SAY',true,false,'2026-09-01T00:00:00.000Z')`,
      [id, PATIENT],
    );
    const repo = db.getRepository(PatientMedication);
    const adapter = {
      findOne: async () =>
        repo.findOneBy({ patient_medication_id: id, patient_id: PATIENT }),
      createQueryBuilder: () => repo.createQueryBuilder(),
    } as unknown as Repository<PatientMedication>;
    const service = new PatientMedicationService(
      adapter,
      {} as Repository<Medication>,
      {} as DrugInteractionService,
      {} as MedicationAdherenceAnalyticsService,
    );
    await service.updatePatientMedication(PATIENT, id, {
      appearance_icon: 'tablet_heart',
      appearance_color: 'no_color',
      expected_updated_at: '2026-09-01T00:00:00.000Z',
    });
    // A new read models the response used by a second installation.
    const fetched = await repo.findOneByOrFail({
      patient_medication_id: id,
      patient_id: PATIENT,
    });
    expect(fetched).toMatchObject({
      appearance_icon: 'tablet_heart',
      appearance_color: 'no_color',
    });
  });

  it('allows exactly one of two simultaneous writes with the same millisecond token', async () => {
    await db.query(
      `INSERT INTO medication.patient_medications
      (patient_medication_id, patient_id, condition_state, is_active, critical_reminder_enabled, updated_at)
      VALUES ($1,$2,'PREFER_NOT_TO_SAY',true,false,'2026-09-01T00:00:00.000789Z')`,
      [ID, PATIENT],
    );
    const repo = db.getRepository(PatientMedication);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reads = 0;
    const adapter = {
      findOne: async () => {
        const value = await repo.findOneByOrFail({ patient_medication_id: ID });
        reads += 1;
        if (reads === 2) release();
        await gate;
        return value;
      },
      createQueryBuilder: () => repo.createQueryBuilder(),
    } as unknown as Repository<PatientMedication>;
    const service = new PatientMedicationService(
      adapter,
      {} as Repository<Medication>,
      {} as DrugInteractionService,
      {} as MedicationAdherenceAnalyticsService,
    );
    const expected_updated_at = '2026-09-01T00:00:00.000Z';
    const results = await Promise.allSettled([
      service.updatePatientMedication(PATIENT, ID, {
        appearance_icon: 'Pill',
        expected_updated_at,
      }),
      service.updatePatientMedication(PATIENT, ID, {
        appearance_color: 'sky',
        expected_updated_at,
      }),
    ]);
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    const failed = results.find(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    );
    expect(failed?.reason).toBeInstanceOf(ConflictException);
    const current = await repo.findOneByOrFail({ patient_medication_id: ID });
    expect(current.patient_id).toBe(PATIENT);
    expect(current.updated_at.getTime()).toBeGreaterThan(
      Date.parse(expected_updated_at),
    );
    expect(
      [current.appearance_icon, current.appearance_color].filter(Boolean),
    ).toHaveLength(1);
  });
});
