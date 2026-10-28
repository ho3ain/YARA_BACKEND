/**
 * Medication catalog strength capacity.
 *
 * The canonical `medication.medications.strength` column was varchar(100),
 * but legitimate combination products encode every component in that one
 * catalog field. The reviewed medication reference catalog contains 34
 * strengths longer than 100 characters and a maximum of 220. Truncating
 * those values during seeding would silently change medication identity,
 * so the canonical column is widened to the same 255-character bound used
 * by the catalog name fields.
 *
 * This migration intentionally touches only the canonical catalog table.
 * The deprecated `medication_catalog` table is not a seed target and its
 * write path is already disabled.
 */
import { MigrationInterface, QueryRunner } from 'typeorm';

export class ExpandMedicationStrength1798400000000 implements MigrationInterface {
  name = 'ExpandMedicationStrength1798400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE medication.medications ALTER COLUMN strength TYPE character varying(255)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // PostgreSQL rejects the narrower type while any strength exceeds 100
    // characters. That is deliberate: downgrade must not silently truncate
    // medication identity data. Resolve such rows explicitly first.
    await queryRunner.query(
      `ALTER TABLE medication.medications ALTER COLUMN strength TYPE character varying(100)`,
    );
  }
}
