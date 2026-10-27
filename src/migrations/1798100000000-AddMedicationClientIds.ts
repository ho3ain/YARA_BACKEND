/**
 * Add stable offline-first client identities to the two server records a
 * medication wizard submission creates.
 *
 * `client_id` is nullable for every pre-existing row and for clients that do
 * not send one. Partial unique indexes enforce the reconciliation contract
 * only where a client identity exists:
 *   - a patient cannot reuse one client_id for two PatientMedications;
 *   - one client_id cannot identify two MedicationPlans.
 *
 * The statements are additive and idempotent, matching the surrounding
 * migration chain's synchronize-built-database tolerance.
 */
import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddMedicationClientIds1798100000000 implements MigrationInterface {
  name = 'AddMedicationClientIds1798100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE medication.patient_medications ADD COLUMN IF NOT EXISTS client_id uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE medication.medication_plans ADD COLUMN IF NOT EXISTS client_id uuid`,
    );
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_patient_medications_client_id"
        ON medication.patient_medications (patient_id, client_id)
        WHERE client_id IS NOT NULL
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_medication_plans_client_id"
        ON medication.medication_plans (client_id)
        WHERE client_id IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS medication."UQ_medication_plans_client_id"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS medication."UQ_patient_medications_client_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE medication.medication_plans DROP COLUMN IF EXISTS client_id`,
    );
    await queryRunner.query(
      `ALTER TABLE medication.patient_medications DROP COLUMN IF EXISTS client_id`,
    );
  }
}
