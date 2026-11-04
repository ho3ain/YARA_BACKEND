import { MigrationInterface, QueryRunner } from 'typeorm';

/** Unknown legacy provenance stays NULL; never infer patient vs device/import. */
export class AddIntakeProvenance1799300000001 implements MigrationInterface {
  name = 'AddIntakeProvenance1799300000001';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE medication.medication_intake_logs
      ADD COLUMN source_type varchar(16),
      ADD COLUMN synced_at timestamptz,
      ADD CONSTRAINT "CHK_intake_source_type" CHECK (
        source_type IS NULL OR source_type IN ('patient', 'caregiver', 'device', 'imported')
      )
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE medication.medication_intake_logs
      DROP CONSTRAINT IF EXISTS "CHK_intake_source_type",
      DROP COLUMN IF EXISTS source_type,
      DROP COLUMN IF EXISTS synced_at
    `);
  }
}
