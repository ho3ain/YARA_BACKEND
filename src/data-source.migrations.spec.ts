import { existsSync, readdirSync, statSync } from 'fs';
import { join, resolve } from 'path';

import { MIGRATION_FILES, dataSourceOptions } from './data-source';

/**
 * MIGCFG-001 (RV-B020, P1) regression.
 *
 * `npm run migration:run` used to die before applying anything:
 *
 *     Error during migration run:
 *     ReferenceError: describe is not defined
 *         at Object.<anonymous> (src/migrations/support-role-permissions.db.spec.ts:52:41)
 *
 * because the CLI DataSource discovered migrations with the glob
 * `__dirname + '/migrations/*.{ts,js}'`, which also matched the Jest spec that
 * lives beside the migration it verifies. Requiring that spec outside a Jest
 * runtime executed its top-level `describe(...)`. A fresh deployment therefore
 * could not be initialised at all: 39 real migrations, 0 applied, 0 tables.
 *
 * These tests pin both directions of the fix — no test file may be loaded as a
 * migration, and no real migration may be filtered out.
 */

const MIGRATIONS_DIR = resolve(__dirname, 'migrations');
const TEST_FILE = /\.(spec|test)\.(ts|js)$/;

/** Every file in the migrations directory that is not a Jest test. */
const realMigrationsOnDisk = readdirSync(MIGRATIONS_DIR)
  .filter((f) => /\.(ts|js)$/.test(f) && !TEST_FILE.test(f))
  .sort();

describe('migration discovery (MIGCFG-001 / RV-B020)', () => {
  it('finds migrations at all', () => {
    expect(MIGRATION_FILES.length).toBeGreaterThan(30);
  });

  it('never loads a Jest spec/test file as a migration', () => {
    const offenders = MIGRATION_FILES.filter((f) => TEST_FILE.test(f));
    expect(offenders).toEqual([]);
  });

  it('keeps the spec that lives in the migrations directory out of the list', () => {
    // This is the file that broke discovery.
    expect(
      existsSync(join(MIGRATIONS_DIR, 'support-role-permissions.db.spec.ts')),
    ).toBe(true);
    expect(
      MIGRATION_FILES.some((f) =>
        f.endsWith('support-role-permissions.db.spec.ts'),
      ),
    ).toBe(false);
  });

  it('does not over-filter: every real migration is included', () => {
    const included = MIGRATION_FILES.map((f) => f.split('/').pop()).sort();
    expect(included).toEqual(realMigrationsOnDisk);
  });

  it('returns absolute paths to files that exist', () => {
    for (const file of MIGRATION_FILES) {
      expect(file.startsWith(MIGRATIONS_DIR)).toBe(true);
      expect(existsSync(file)).toBe(true);
      expect(statSync(file).isFile()).toBe(true);
    }
  });

  it('is deterministically ordered (timestamp-prefixed names)', () => {
    const names = MIGRATION_FILES.map((f) => f.split('/').pop() as string);
    expect(names).toEqual([...names].sort());
    expect(names.every((n) => /^\d{10,}-.+\.(ts|js)$/.test(n))).toBe(true);
  });

  it('wires the resolved list into the CLI DataSource', () => {
    expect(dataSourceOptions.migrations).toBe(MIGRATION_FILES);
    // Phase 2 / DBCFG-001 invariant: the CLI DataSource never synchronizes.
    expect(dataSourceOptions.synchronize).toBe(false);
  });

  it('configures explicit file paths, not a glob that can match test files', () => {
    const configured = dataSourceOptions.migrations as string[];
    expect(Array.isArray(configured)).toBe(true);
    // A pattern like `.../migrations/*.{ts,js}` is what pulled the Jest spec
    // into discovery in the first place.
    expect(configured.some((entry) => entry.includes('*'))).toBe(false);
    expect(configured.some((entry) => TEST_FILE.test(entry))).toBe(false);
    expect(configured.every((entry) => existsSync(entry))).toBe(true);
  });
});
