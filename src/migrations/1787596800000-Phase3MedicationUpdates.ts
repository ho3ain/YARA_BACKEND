import {
  MigrationInterface,
  QueryRunner,
  TableColumn,
  TableForeignKey,
  TableIndex,
  TableCheck,
} from 'typeorm';

export class Phase3MedicationUpdates1787596800000 implements MigrationInterface {
  name = 'Phase3MedicationUpdates1787596800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1. Create medical_conditions table
    await queryRunner.query(`
      CREATE TABLE "medication"."medical_conditions" (
        "condition_id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "name" character varying(255) NOT NULL,
        "category" character varying(100),
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_medical_conditions" PRIMARY KEY ("condition_id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_medical_conditions_name" ON "medication"."medical_conditions" ("name") `,
    );

    // 2. Modify patient_medications
    await queryRunner.query(
      `ALTER TABLE "medication"."patient_medications" ALTER COLUMN "medication_id" DROP NOT NULL`,
    );

    // Drop the old index that assumes medication_id is always present
    await queryRunner.query(
      `DROP INDEX "medication"."UQ_patient_medications_active"`,
    );

    // Add columns for condition
    await queryRunner.query(
      `ALTER TABLE "medication"."patient_medications" ADD "condition_state" character varying(50) NOT NULL DEFAULT 'CATALOG'`,
    );
    await queryRunner.query(
      `ALTER TABLE "medication"."patient_medications" ADD "condition_id" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "medication"."patient_medications" ADD "condition_custom" character varying(255)`,
    );

    // Add Constraints
    await queryRunner.query(
      `ALTER TABLE "medication"."patient_medications" ADD CONSTRAINT "CHK_patient_medications_medication_or_custom" CHECK ("medication_id" IS NOT NULL OR "custom_name" IS NOT NULL)`,
    );

    // Add Foreign Key
    await queryRunner.query(
      `ALTER TABLE "medication"."patient_medications" ADD CONSTRAINT "FK_patient_medications_condition_id" FOREIGN KEY ("condition_id") REFERENCES "medication"."medical_conditions"("condition_id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );

    // Re-create the unique active index only where medication_id IS NOT NULL
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_patient_medications_active" ON "medication"."patient_medications" ("patient_id", "medication_id") WHERE "is_active" = true AND "medication_id" IS NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "medication"."UQ_patient_medications_active"`,
    );
    await queryRunner.query(
      `ALTER TABLE "medication"."patient_medications" DROP CONSTRAINT "FK_patient_medications_condition_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "medication"."patient_medications" DROP CONSTRAINT "CHK_patient_medications_medication_or_custom"`,
    );
    await queryRunner.query(
      `ALTER TABLE "medication"."patient_medications" DROP COLUMN "condition_custom"`,
    );
    await queryRunner.query(
      `ALTER TABLE "medication"."patient_medications" DROP COLUMN "condition_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "medication"."patient_medications" DROP COLUMN "condition_state"`,
    );

    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_patient_medications_active" ON "medication"."patient_medications" ("patient_id", "medication_id") WHERE "is_active" = true`,
    );

    await queryRunner.query(
      `ALTER TABLE "medication"."patient_medications" ALTER COLUMN "medication_id" SET NOT NULL`,
    );

    await queryRunner.query(
      `DROP INDEX "medication"."IDX_medical_conditions_name"`,
    );
    await queryRunner.query(`DROP TABLE "medication"."medical_conditions"`);
  }
}
