import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * OPS-042 — NO production code path may mutate ticket status outside the
 * TicketStateMachineService/lifecycle service (mirror of the content
 * platform's security foundation specs: source-level scans with reasoned
 * allowlists).
 */
const SUPPORT_DIR = join(__dirname);
const FORBIDDEN = [
  /\.status\s*=\s*['"](?!.*spec)/, // direct property assignment
  /\.update\(\s*\{?\s*[^)]*status:/, // repo .update with status
  /save\(\s*\{[^}]*status:/, // repo .save with status literal
];

const allowedFiles = (file: string, content: string): string | null => {
  // The lifecycle/state machine services OWN status mutation:
  if (file.endsWith('support-lifecycle.service.ts')) return null;
  if (file.endsWith('ticket-state-machine.service.ts')) return null;
  // Spec files may assert on statuses freely:
  if (file.endsWith('.spec.ts')) return null;
  if (!FORBIDDEN.some((re) => re.test(content))) return null;
  return file;
};

const walk = (dir: string): string[] => {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry !== '__fixtures__') out.push(...walk(full));
    } else if (entry.endsWith('.ts')) {
      out.push(full);
    }
  }
  return out;
};

describe('Support lifecycle — no direct status writes (OPS-042)', () => {
  it('no support-module production file mutates status outside the lifecycle services', () => {
    const offenders = walk(SUPPORT_DIR)
      .map((full) => allowedFiles(full, readFileSync(full, 'utf8')))
      .filter((f): f is string => Boolean(f))
      .map((f) => f.replace(SUPPORT_DIR, ''));
    expect(offenders).toEqual([]);
  });

  it('the lifecycle service uses the atomic expected-status pattern', () => {
    const lifecycle = readFileSync(
      join(SUPPORT_DIR, 'services', 'support-lifecycle.service.ts'),
      'utf8',
    );
    expect(lifecycle).toContain('applyTransition');
    expect(lifecycle).toContain('pessimistic_write');
    expect(lifecycle).toContain('TICKET_CHANGED');
    expect(lifecycle).toContain('entityManager: em'); // same-transaction audit
  });

  it('the audit participates in the transaction (AuditService accepts an EntityManager)', () => {
    const audit = readFileSync(
      join(SUPPORT_DIR, '..', 'audit', 'services', 'audit.service.ts'),
      'utf8',
    );
    expect(audit).toContain('entityManager?: EntityManager');
    expect(audit).toContain('params.entityManager');
  });
});
