import { existsSync, readFileSync } from 'fs';
import { join, resolve } from 'path';

/**
 * BOOTCFG-001 (RV-B018, P1) — `npm run start:prod` must launch a real artifact.
 *
 * THE BUG
 * -------
 * `package.json` shipped `"start:prod": "node dist/main"`, but `nest build`
 * emits the application entry at `dist/src/main.js`. `tsconfig.build.json`
 * excludes only `node_modules`, `test`, `dist` and `**\/*spec.ts`, so
 * `scripts/*.ts` and `sdk/typescript/*.ts` are compiled as well; TypeScript's
 * common root directory therefore becomes the repository root and every
 * compiled file lands one level deeper (`dist/src/...`, `dist/scripts/...`,
 * `dist/sdk/...`).
 *
 * Starting the API in production mode died immediately with
 * `Error: Cannot find module '<repo>/dist/main'` — the documented deployment
 * command (README.md §"production mode") could not boot the platform at all.
 * There is no Dockerfile, Procfile or process-manager config in the repo, so
 * the npm scripts ARE the deployment interface.
 *
 * Every other reference in the repository already used the real path —
 * `docs/ops/OPS-001-IMPLEMENTATION-REPORT.md`, `docs/ops/PHASE-4-PREFLIGHT.md`
 * and the e2e boot specs (`test/migration-baseline.e2e-spec.ts`,
 * `test/support-ticket-journey.e2e-spec.ts`) all spawn `node dist/src/main.js`.
 * These tests pin `package.json` to that same artifact so the script cannot
 * silently drift away from what the compiler produces.
 */

const REPO_ROOT = resolve(__dirname, '..');
const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));
const DIST_DIR = join(REPO_ROOT, 'dist');
const distBuilt = existsSync(DIST_DIR);

/** POSIX-normalised, so the assertions hold on any platform. */
const posix = (p: string) => p.replace(/\\/g, '/');

function startProdCommand(): string {
  return String(pkg.scripts?.['start:prod'] ?? '');
}

/** Pull the module argument out of `node <path>`. */
function startProdTarget(): string {
  const match = /^node\s+(\S+)\s*$/.exec(startProdCommand().trim());
  if (!match) {
    throw new Error(
      `start:prod is not a plain "node <entry>" command: "${startProdCommand()}"`,
    );
  }
  return match[1];
}

describe('production start script (BOOTCFG-001 / RV-B018)', () => {
  it('is defined and launches node directly', () => {
    expect(startProdCommand()).toMatch(/^node\s+\S+$/);
  });

  it('points at the entry the compiler actually emits', () => {
    const target = posix(startProdTarget());
    if (distBuilt) {
      // Strongest form: the file the script names must exist on disk.
      expect({
        target,
        exists: existsSync(join(REPO_ROOT, startProdTarget())),
      }).toEqual({ target, exists: true });
    } else {
      // No build output to check against — pin the documented layout instead.
      expect(target).toMatch(/dist\/src\/main(\.js)?$/);
    }
  });

  it('does not use the flat dist/main layout that nest build never produces', () => {
    // This is the exact string that made the platform unstartable in
    // production mode.
    expect(startProdCommand()).not.toMatch(/node\s+dist\/main(\.js)?\s*$/);
  });

  it('agrees with the entrypoint the e2e boot specs spawn', () => {
    expect(posix(startProdTarget())).toBe('dist/src/main.js');
  });

  it('keeps the build script that produces that entry', () => {
    expect(pkg.scripts?.build).toBeTruthy();
    if (distBuilt) {
      // Documents WHY the path is dist/src/main.js: non-src TypeScript
      // (scripts/, sdk/) is compiled too, so the common root is the repo root.
      expect(existsSync(join(DIST_DIR, 'main.js'))).toBe(false);
      expect(existsSync(join(DIST_DIR, 'src', 'main.js'))).toBe(true);
    }
  });
});
