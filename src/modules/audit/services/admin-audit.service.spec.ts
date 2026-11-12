import { AuditQueryDto } from '../dtos/audit-query.dto';
import {
  AdminAuditService,
  EXPORT_DEFAULTS,
  EXPORT_MAX_ROWS,
  ExportThrottle,
  sanitizePayload,
} from './admin-audit.service';

/**
 * OPS-033 unit gate — payload masking, throttle semantics, self-log shape.
 * Real rows / filters / 403s are proven by scripts/ops-033-e2e.mjs.
 */
describe('AdminAuditService — sanitizePayload (OPS-033)', () => {
  it('masks email/phone shapes and never dumps forbidden keys', () => {
    const out = sanitizePayload({
      email: 'agent@yara.health',
      phone: '+989121234567',
      access_reason: 'ticket 42',
      password_hash: 'super-secret',
      nested: { body: 'clinical narrative', level: 2 },
    }) as Record<string, unknown>;

    expect(JSON.stringify(out)).not.toContain('agent@yara.health');
    expect(JSON.stringify(out)).not.toContain('+989121234567');
    expect(out.password_hash).toBe('***');
    expect((out.nested as Record<string, unknown>).body).toBe('***');
    expect((out.nested as Record<string, unknown>).level).toBe(2);
    expect(out.email).toBe('a***@y***');
  });

  it('null payload stays null; long payloads truncate', () => {
    expect(sanitizePayload(null)).toBeNull();
    const long = sanitizePayload({ blob: 'x'.repeat(2000) });
    expect(JSON.stringify(long).length).toBeLessThan(700);
  });
});

describe('ExportThrottle (OPS-033 — EXPORT_DEFAULTS pattern)', () => {
  it('allows up to ipLimitPerWindow per IP, then demands a retry', () => {
    const t = new ExportThrottle();
    let now = 1_000_000;

    for (let i = 0; i < EXPORT_DEFAULTS.ipLimitPerWindow; i += 1) {
      expect(t.check('10.0.0.1', `actor-${i}`, now).allowed).toBe(true);
    }
    const blocked = t.check('10.0.0.1', 'actor-x', now);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThan(0);

    // a different IP is unaffected
    expect(t.check('10.0.0.2', 'actor-y', now).allowed).toBe(true);

    // window slides
    now += EXPORT_DEFAULTS.ipWindowSec * 1000 + 1;
    expect(t.check('10.0.0.1', 'actor-z', now).allowed).toBe(true);
  });

  it('enforces the per-actor cooldown', () => {
    const t = new ExportThrottle();
    const now = 2_000_000;

    expect(t.check('10.1.1.1', 'actor-a', now).allowed).toBe(true);
    const second = t.check('10.1.1.2', 'actor-a', now + 1000);
    expect(second.allowed).toBe(false);

    const later = t.check(
      '10.1.1.3',
      'actor-a',
      now + (EXPORT_DEFAULTS.cooldownSec + 1) * 1000,
    );
    expect(later.allowed).toBe(true);
  });
});

describe('AdminAuditService list/export (OPS-033)', () => {
  const build = (
    rows: Array<Record<string, unknown>> = [],
    total = rows.length,
  ) => {
    const qb = {
      andWhere: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      getManyAndCount: jest.fn(async () => [rows, total]),
      getMany: jest.fn(async () => rows),
    };
    const repo = {
      createQueryBuilder: jest.fn(() => qb),
      insert: jest.fn(async () => ({ identifiers: [{ id: 'audit-1' }] })),
    };
    const service = new AdminAuditService(repo as never);
    return { service, repo, qb };
  };

  const row = {
    id: 'r-1',
    created_at: new Date('2026-09-01T10:00:00Z'),
    action: 'auth.user.created',
    entity_type: 'auth.user',
    entity_id: 'e-1',
    performed_by: 'actor-1',
    result: null,
    correlation_id: null,
    organization_id: null,
    ip: null,
    payload: { email: 'x@yara.health' },
  };

  it('list: projects masked payloads + self-logs audit.read once (no recursion)', async () => {
    const { service, repo } = build([row]);
    const res = await service.list({ page: 1, limit: 20 }, 'actor-1');

    expect(res.total).toBe(1);
    expect(res.items[0].payload).toEqual({ email: 'x***@y***' });
    expect(repo.insert).toHaveBeenCalledTimes(1);
    const insertArg = (
      repo.insert.mock.calls as unknown as Array<[Record<string, unknown>]>
    )[0][0];
    expect(insertArg.action).toBe('audit.read');
    expect(JSON.stringify(insertArg.payload)).not.toContain('x@yara.health');
  });

  it('export: masked CSV, hard cap constant, self-logs audit.export', async () => {
    const { service, repo } = build([row]);
    const res = await service.export(
      { page: 1, limit: 20 },
      'actor-1',
      '10.0.0.9',
    );

    expect(res.allowed).toBe(true);
    if (res.allowed) {
      expect(res.csv).toContain('auth.user.created');
      expect(res.csv).not.toContain('x@yara.health');
      expect(res.rowCount).toBe(1);
    }
    expect(EXPORT_MAX_ROWS).toBe(10_000);
    expect(repo.insert).toHaveBeenCalledTimes(1);
    expect(
      (
        repo.insert.mock.calls as unknown as Array<[Record<string, unknown>]>
      )[0][0].action,
    ).toBe('audit.export');
  });

  it('export throttle: 7th attempt in an hour from one IP is refused with retryAfter', async () => {
    const { service } = build();
    for (let i = 0; i < EXPORT_DEFAULTS.ipLimitPerWindow; i += 1) {
      const r = await service.export({}, `actor-${i}`, '10.9.9.9');
      expect(r.allowed).toBe(true);
    }
    const refused = await service.export({}, 'actor-overflow', '10.9.9.9');
    expect(refused.allowed).toBe(false);
    if (!refused.allowed) expect(refused.retryAfterSec).toBeGreaterThan(0);
  });
});
