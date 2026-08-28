import { MigrationInterface, QueryRunner } from 'typeorm';

export class AuthRedesign1787596800003 implements MigrationInterface {
  name = 'AuthRedesign1787596800003';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // Make email nullable
    await queryRunner.query(
      `ALTER TABLE "auth"."users" ALTER COLUMN "email" DROP NOT NULL`,
    );

    // Drop unique constraint on email if we want to allow multiple nulls,
    // though postgres allows multiple nulls in unique constraints implicitly.
    // However, just to be safe if a duplicate empty string is used instead of null,
    // we should ensure app logic passes NULL.

    // Remove the requirement for username/password in existing structures if any
    await queryRunner.query(
      `ALTER TABLE "auth"."users" ALTER COLUMN "password_hash" DROP NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "auth"."users" ALTER COLUMN "email" SET NOT NULL`,
    );
  }
}
