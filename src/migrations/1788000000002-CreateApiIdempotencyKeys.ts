/**
 * Create `public.api_idempotency_keys` in the migration chain and make
 * `user_id` nullable.
 *
 * Background: the IdempotencyMiddleware (STAB-12) runs BEFORE the JWT
 * guard, so it cannot know the acting user. It used to store the string
 * 'anonymous' into a `uuid NOT NULL` column, every write failed with an
 * invalid-uuid error, and the failure was swallowed — the idempotency
 * cache was therefore empty and "idempotent creation" (replay of a
 * repeated Idempotency-Key) silently never worked.
 *
 * The table was also missing from the migration chain entirely (it only
 * existed via synchronize in development), so production had no table at
 * all. This migration creates it (matching the entity) and ensures
 * `user_id` is nullable for requests without an authenticated user.
 */
import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateApiIdempotencyKeys1788000000002
  implements MigrationInterface
{
  name = 'CreateApiIdempotencyKeys1788000000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS public.api_idempotency_keys (
        key        character varying PRIMARY KEY,
        user_id    uuid NULL,
        endpoint   character varying(255) NOT NULL,
        response   jsonb NULL,
        created_at timestamp without time zone NOT NULL DEFAULT now()
      )
    `);

    // Environments where an older synchronize created the table with a
    // NOT NULL user_id: make it nullable (no-op when already nullable).
    await queryRunner.query(
      `ALTER TABLE public.api_idempotency_keys ALTER COLUMN user_id DROP NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP TABLE IF EXISTS public.api_idempotency_keys`,
    );
  }
}
