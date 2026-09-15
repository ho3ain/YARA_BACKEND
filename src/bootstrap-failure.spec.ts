import { readFileSync } from 'fs';
import { join, resolve } from 'path';

/**
 * BOOTCFG-002 (RV-B019, P2) — a failed boot must be loud and fatal.
 *
 * THE BUG
 * -------
 * `src/main.ts` ended with a bare `bootstrap();`. `winston` is a direct
 * dependency and registers a `process.on('unhandledRejection')` listener; adding
 * ANY such listener disables Node's default "terminate the process on an
 * unhandled rejection" behaviour. Every throw inside `bootstrap()` was therefore
 * swallowed silently.
 *
 * Reproduced: with `NODE_ENV=production` and `CORS_ORIGINS=*`, the boot guard
 * throws after all 43 modules have initialized with live DB/Redis handles. The
 * process stayed ALIVE indefinitely — never listening, never exiting, printing
 * nothing (120 s observed, killed by timeout). A supervisor sees a "running"
 * service that serves no traffic and the operator gets no explanation. The same
 * build with `CORS_ORIGINS` unset or set to an explicit allowlist reaches
 * "Application is listening" in ~2 s, so the hang was specific to the refusal
 * path, not to the environment.
 *
 * After the fix the same command exits 1 within ~1 s and writes
 * `[Bootstrap] Application failed to start: CORS_ORIGINS=* is not allowed in
 * production.` plus the stack to stderr.
 *
 * WHY A SOURCE-LEVEL GUARD
 * ------------------------
 * The runtime behaviour needs a spawned application process against a real
 * DB/Redis (it was verified manually and is recorded in the release report).
 * What can be pinned cheaply and deterministically in the unit suite is the
 * invariant that broke: `bootstrap()` must be invoked with a rejection handler
 * that reports and exits non-zero. If someone reverts it to a bare call, these
 * tests fail.
 */

const REPO_ROOT = resolve(__dirname, '..');
const mainSource = readFileSync(join(REPO_ROOT, 'src', 'main.ts'), 'utf8');

/**
 * The statement that actually starts the application. It is the last statement
 * in `main.ts`, so the handler is captured from the final invocation to EOF —
 * anchoring on the first `bootstrap()` occurrence would match the function
 * declaration instead.
 */
function bootstrapInvocation(): string {
  const tail = mainSource.slice(-2000);
  const match = /bootstrap\(\)[\s\S]*$/.exec(tail);
  return match ? match[0] : '';
}

describe('bootstrap failure handling (BOOTCFG-002 / RV-B019)', () => {
  it('does not invoke bootstrap() bare', () => {
    // This is the exact shape that let a refused boot hang forever.
    expect(mainSource).not.toMatch(/^bootstrap\(\);\s*$/m);
  });

  it('attaches a rejection handler to bootstrap()', () => {
    expect(mainSource).toMatch(/bootstrap\(\)\s*\.catch\(/);
  });

  it('reports the failure on stderr, not only through async log transports', () => {
    const invocation = bootstrapInvocation();
    expect(invocation).toMatch(/process\.stderr\.write\(/);
    expect(invocation).toMatch(/failed to start/);
  });

  it('exits with a non-zero status so an orchestrator can react', () => {
    const invocation = bootstrapInvocation();
    expect(invocation).toMatch(/process\.exit\(1\)/);
  });

  it('keeps the reason visible: the swallowed-rejection dependency is still present', () => {
    // If winston is ever dropped, this test is a prompt to re-check whether a
    // bare bootstrap() would crash again on its own — the handler must stay
    // either way, because a boot failure should always be reported explicitly.
    const pkg = JSON.parse(
      readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'),
    );
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    expect(Object.keys(deps)).toContain('winston');
  });
});
