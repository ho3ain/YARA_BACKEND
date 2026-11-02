import { MigrationInterface, QueryRunner } from 'typeorm';

/** Optional appearance is patient-medication data, shared across devices. */
export class AddMedicationAppearance1799000000000 implements MigrationInterface {
  name = 'AddMedicationAppearance1799000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE medication.patient_medications
      ADD COLUMN IF NOT EXISTS appearance_icon varchar(32),
      ADD COLUMN IF NOT EXISTS appearance_color varchar(32)`);
    await queryRunner.query(`ALTER TABLE medication.patient_medications
      ADD CONSTRAINT "CHK_medication_appearance_icon" CHECK
        (appearance_icon IS NULL OR appearance_icon IN ('Pill', 'Syringe', 'TubeLotion', 'Droplet', 'SprayCan', 'FlaskConical', 'Package')),
      ADD CONSTRAINT "CHK_medication_appearance_color" CHECK
        (appearance_color IS NULL OR appearance_color IN ('mint', 'sky', 'peach', 'lavender', 'sand', 'face'))`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE medication.patient_medications
      DROP CONSTRAINT IF EXISTS "CHK_medication_appearance_icon",
      DROP CONSTRAINT IF EXISTS "CHK_medication_appearance_color",
      DROP COLUMN IF EXISTS appearance_icon,
      DROP COLUMN IF EXISTS appearance_color`);
  }
}
