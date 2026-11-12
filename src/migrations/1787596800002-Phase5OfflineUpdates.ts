import { MigrationInterface, QueryRunner } from 'typeorm';

export class Phase5OfflineUpdates1787596800002 implements MigrationInterface {
  name = 'Phase5OfflineUpdates1787596800002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "auth"."user_devices" (
        "device_id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "user_id" uuid NOT NULL,
        "device_token" character varying(255) NOT NULL,
        "platform" character varying(50) NOT NULL,
        "is_active" boolean NOT NULL DEFAULT true,
        "last_used_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_user_devices" PRIMARY KEY ("device_id")
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "IDX_user_devices_user_id" ON "auth"."user_devices" ("user_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_user_devices_device_token" ON "auth"."user_devices" ("device_token") `,
    );
    await queryRunner.query(
      `ALTER TABLE "auth"."user_devices" ADD CONSTRAINT "FK_user_devices_user_id" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("user_id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "auth"."user_devices" DROP CONSTRAINT "FK_user_devices_user_id"`,
    );
    await queryRunner.query(
      `DROP INDEX "auth"."IDX_user_devices_device_token"`,
    );
    await queryRunner.query(`DROP INDEX "auth"."IDX_user_devices_user_id"`);
    await queryRunner.query(`DROP TABLE "auth"."user_devices"`);
  }
}
