/**
 * Initial baseline migration (Phase 2 / DBMIG-002).
 *
 * IMPORTANT — this migration is INTENTIONALLY EMPTY.
 *
 * Why?
 *   - Phase 1 ran with `synchronize: true`, so the dev database
 *     already contains the full schema managed by TypeORM entity
 *     metadata.
 *   - For Staging/Production, the baseline schema will be created
 *     from a `pg_dump` of dev or a separate environment-bootstrap
 *     step (see `for share/phase-2-db-safety-report.md` §
 *     DBMIG-002).
 *   - This placeholder exists so that `typeorm migration:run` and
 *     `migration:show` can run at all. The class name ends in `1`, not `0`:
 *     `MigrationExecutor.getMigrations()` reads the timestamp out of the last 13
 *     characters of the name and rejects a name whose timestamp is falsy, so a
 *     zero-padded baseline made every CLI migration command throw
 *     "InitBaseline0000000000000 migration name is wrong" before touching the
 *     database — which is how an unrunnable migration chain stayed unnoticed.
 *     `typeorm migration:show` work correctly: they need at least
 *     one migration in the directory to avoid "no migrations found"
 *     errors, and the migrations table needs a row to mark the
 *     baseline as already applied.
 *
 * What this migration does:
 *   - `up` and `down` are no-ops.
 *   - When the migrations table is created, this row is recorded as
 *     the first applied migration. Future migrations are layered
 *     on top of the existing schema.
 *
 * Future migrations (DBMIG-002+):
 *   - Should be generated via `npm run migration:generate -- src/migrations/<name>`
 *     against the dev database, then reviewed for safety before commit.
 *   - Should be additive where possible (new tables, new columns
 *     with default or nullable, new indexes).
 *   - Destructive changes (DROP, NOT NULL add without default,
 *     rename) require an explicit migration plan and PM approval.
 */
import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitBaseline0000000000001 implements MigrationInterface {
  name = 'InitBaseline0000000000001';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // No-op: baseline schema was created by `synchronize: true`
    // during Epic 1-11 development. This row exists only to mark
    // the migrations table as initialised.
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // No-op: reverts do not apply (dropping the migrations table
    // would erase the audit trail of all applied migrations).
  }
}
