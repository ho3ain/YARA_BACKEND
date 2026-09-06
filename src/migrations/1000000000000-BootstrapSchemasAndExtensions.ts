import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Schema and extension bootstrap (DBMIG-002 prerequisite).
 *
 * Why this exists: every module in this project puts its tables in a dedicated
 * PostgreSQL schema (`auth`, `content`, `medication`, …), and several uuid column
 * defaults — including ones written by the migrations that already exist, such as
 * `CreateConnectionTables` — call `uuid_generate_v4()`. Neither the extension nor the
 * schemas are created anywhere in the migration chain: `InitBaseline` is an intentional
 * no-op, and the development database never noticed because TypeORM's
 * `synchronize: true` path is only able to create *tables* inside schemas that already
 * exist. Measured directly: on a database created with `CREATE DATABASE` alone, the
 * first `migration:run` fails and `synchronize` fails with
 * `QueryFailedError: schema "auth" does not exist`.
 *
 * This migration is placed with a timestamp after the no-op baseline and before every
 * real migration, so any environment that starts from an empty database gets a schema it
 * can actually apply the rest of the chain to. Idempotent by design — `IF NOT EXISTS`
 * everywhere — so running it against a database that was built by `synchronize` is a
 * no-op and cannot damage it.
 *
 * `uuid-ossp` is not a "trusted" extension in PostgreSQL 13+, so creating it needs a
 * role with the right to do so. A managed provider that forbids that (some RDS
 * configurations) must be given the extension out of band, e.g. `ALTER DATABASE …
 * ` by a superuser before this migration runs; the failure mode is deliberate and loud
 * rather than a silent fallback to client-side ids.
 *
 * `down()` is intentionally empty. Dropping schemas would delete every row in them, and
 * a revert that destroys the product's data is not a revert.
 */
const SCHEMAS = [
  'activity',
  'audit',
  'auth',
  'communication',
  'content',
  'health',
  'measurement',
  'medication',
  'notification',
  'pharmacy',
  'prescription',
  'progress',
  'reminder',
  'routine',
  'symptom',
  'tracking',
  'user_profiles',
] as const;

export class BootstrapSchemasAndExtensions1000000000000 implements MigrationInterface {
  name = 'BootstrapSchemasAndExtensions1000000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`);
    for (const schema of SCHEMAS) {
      await queryRunner.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
    }
  }

  public async down(): Promise<void> {
    // No-op on purpose. See the class comment: dropping a schema is a data-destroying
    // operation, and it must never be a side effect of `migration:revert`.
  }
}
