import { MigrationInterface, QueryRunner } from 'typeorm';

/** Maintain a revision for every write, including updates made outside TypeORM. */
export class AddConnectionRevision1799300000000 implements MigrationInterface {
  name = 'AddConnectionRevision1799300000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "connections"
      ADD COLUMN IF NOT EXISTS "updated_at" timestamptz NOT NULL DEFAULT now()
    `);
    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION care_circle_touch_connection_revision()
      RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        NEW.updated_at = clock_timestamp();
        RETURN NEW;
      END $$
    `);
    await queryRunner.query(`
      CREATE TRIGGER care_circle_connection_revision
      BEFORE UPDATE ON "connections"
      FOR EACH ROW EXECUTE FUNCTION care_circle_touch_connection_revision()
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP TRIGGER IF EXISTS care_circle_connection_revision ON "connections"`,
    );
    await queryRunner.query(
      `DROP FUNCTION IF EXISTS care_circle_touch_connection_revision()`,
    );
    await queryRunner.query(
      `ALTER TABLE "connections" DROP COLUMN IF EXISTS "updated_at"`,
    );
  }
}
