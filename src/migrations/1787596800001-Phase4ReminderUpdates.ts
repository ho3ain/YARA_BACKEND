import { MigrationInterface, QueryRunner } from 'typeorm';

export class Phase4ReminderUpdates1787596800001 implements MigrationInterface {
  name = 'Phase4ReminderUpdates1787596800001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "reminder"."reminder_occurrences" ADD "override_time" TIMESTAMP WITH TIME ZONE`,
    );
    await queryRunner.query(
      `ALTER TABLE "reminder"."reminder_occurrences" ADD "override_dose" character varying(100)`,
    );
    await queryRunner.query(
      `ALTER TABLE "reminder"."reminder_occurrences" ADD "note" character varying(150)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "reminder"."reminder_occurrences" DROP COLUMN "note"`,
    );
    await queryRunner.query(
      `ALTER TABLE "reminder"."reminder_occurrences" DROP COLUMN "override_dose"`,
    );
    await queryRunner.query(
      `ALTER TABLE "reminder"."reminder_occurrences" DROP COLUMN "override_time"`,
    );
  }
}
