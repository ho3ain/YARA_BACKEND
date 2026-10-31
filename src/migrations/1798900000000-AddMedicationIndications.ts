import { MigrationInterface, QueryRunner } from 'typeorm';

/** Catalog relationships only. Never seeds or infers clinical indications. */
export class AddMedicationIndications1798900000000 implements MigrationInterface {
  name = 'AddMedicationIndications1798900000000';
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS medication.medication_indications (
      medication_id uuid NOT NULL REFERENCES medication.medications(medication_id) ON DELETE CASCADE,
      condition_id uuid NOT NULL REFERENCES medication.medical_conditions(condition_id) ON DELETE RESTRICT,
      source_reference text NOT NULL CHECK (length(trim(source_reference)) > 0),
      reviewed_by varchar(255) NOT NULL CHECK (length(trim(reviewed_by)) > 0),
      reviewed_at timestamptz NOT NULL,
      PRIMARY KEY (medication_id, condition_id)
    )`);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_medication_indications_condition" ON medication.medication_indications (condition_id)`,
    );
  }
  async down(queryRunner: QueryRunner): Promise<void> {
    // Rollback intentionally refuses to destroy curated clinical data.
    await queryRunner.query(
      `DO $$ BEGIN IF EXISTS (SELECT 1 FROM medication.medication_indications) THEN RAISE EXCEPTION 'Remove or export indication data before rollback'; END IF; END $$`,
    );
    await queryRunner.query(
      `DROP TABLE IF EXISTS medication.medication_indications`,
    );
  }
}
