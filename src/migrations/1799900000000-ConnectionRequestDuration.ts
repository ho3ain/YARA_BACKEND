import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Spec §10.3 — optional relationship validity chosen at invite time.
 * Stores the requested duration (days) on the connection request; on
 * acceptance the Connection's `expires_at` is set to accepted_at + days.
 * Nullable and additive: existing rows keep "no expiry" semantics.
 */
export class ConnectionRequestDuration1799900000000
  implements MigrationInterface
{
  name = 'ConnectionRequestDuration1799900000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE public.connection_requests
         ADD COLUMN IF NOT EXISTS relationship_duration_days integer NULL`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE public.connection_requests
         DROP COLUMN IF EXISTS relationship_duration_days`,
    );
  }
}
