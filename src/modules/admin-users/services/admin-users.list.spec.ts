import { AdminUsersService } from './admin-users.service';
import type { User } from '../../../entities/auth/user.entity';
import { transactionStub } from '../test-utils/transaction-stub';

/**
 * OPS-031 unit gate: PII masking decision lives in the SERVICE (the server
 * masks — the frontend never hides), the search is bounded/escaped, ordering
 * is stable, and a bulk reveal is audited exactly once WITHOUT PII. The
 * full-stack truth is proven by scripts/ops-031-e2e.mjs.
 */
describe('AdminUsersService.listStaffUsers (OPS-031)', () => {
  const row = (overrides: Partial<User> = {}): User =>
    ({
      user_id: 'u-2',
      email: 'aster@yara.health',
      phone_number: '+989121234567',
      role: 'patient',
      status: 'active',
      invited_by: null,
      must_change_password: false,
      preferred_language: 'fa',
      last_login: null,
      created_at: new Date('2026-09-01T10:00:00Z'),
      ...overrides,
    }) as unknown as User;

  const build = ({ pii = false, rows = [row()], total = 1 } = {}) => {
    const qb = {
      select: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
      addOrderBy: jest.fn().mockReturnThis(),
      take: jest.fn().mockReturnThis(),
      skip: jest.fn().mockReturnThis(),
      getManyAndCount: jest.fn(async () => [rows, total]),
    };
    const users = { createQueryBuilder: jest.fn(() => qb) };
    const audit = { log: jest.fn(async () => undefined) };
    const permissions = { hasPermissions: jest.fn(async () => pii) };
    const service = new AdminUsersService(
      users as never,
      audit as never,
      permissions as never,
      {} as never,
      {} as never,
      transactionStub(users),
    );
    const actor = { user_id: 'actor-1', role: 'admin' } as never;
    return { service, qb, audit, permissions, actor };
  };

  it('masks email/phone in the RESPONSE when the caller lacks users.pii.read', async () => {
    const { service, permissions } = build({ pii: false });

    const res = await service.listStaffUsers({ page: 1, limit: 20 }, {
      user_id: 'actor-1',
    } as never);

    expect(permissions.hasPermissions).toHaveBeenCalledWith('actor-1', [
      'users.pii.read',
    ]);
    expect(res.users[0].email).toBe('a***@y***');
    expect(res.users[0].phone_number).toBe('+989***67');
    expect(JSON.stringify(res)).not.toContain('aster@yara.health');
  });

  it('returns unmasked values for users.pii.read holders and audits ONE reveal without PII', async () => {
    const { service, audit } = build({ pii: true });

    const res = await service.listStaffUsers(
      { page: 1, limit: 20, q: 'aster' },
      { user_id: 'actor-1' } as never,
    );

    expect(res.users[0].email).toBe('aster@yara.health');
    expect(res.users[0].phone_number).toBe('+989121234567');
    expect(audit.log).toHaveBeenCalledTimes(1);
    const call = (
      audit.log.mock.calls as unknown as [Array<Record<string, unknown>>]
    )[0][0];
    expect(call.action).toBe('users.pii.reveal');
    expect(call.payload).toEqual({
      scope: 'list.search',
      q_present: true,
      result_count: 1,
    });
    expect(JSON.stringify(call.payload)).not.toContain('aster@yara.health');
  });

  it('no reveal audit without the pii permission', async () => {
    const { audit, service } = build({ pii: false });
    await service.listStaffUsers({ page: 1, limit: 20 }, {
      user_id: 'x',
    } as never);
    expect(audit.log).not.toHaveBeenCalled();
  });

  it('escapes LIKE wildcards in q and pages with stable ordering', async () => {
    const { service, qb } = build({ pii: false });

    await service.listStaffUsers({ page: 3, limit: 10, q: '50%_off' }, {
      user_id: 'x',
    } as never);

    const whereArg = qb.andWhere.mock.calls.find((c) =>
      String(c[0]).includes('ILIKE'),
    );
    expect(whereArg[0]).toContain("ESCAPE '\\'");
    expect(whereArg[1].q).toBe('%50\\%\\_off%');
    expect(qb.orderBy).toHaveBeenCalledWith('u.created_at', 'DESC');
    expect(qb.addOrderBy).toHaveBeenCalledWith('u.user_id', 'ASC');
    expect(qb.take).toHaveBeenCalledWith(10);
    expect(qb.skip).toHaveBeenCalledWith(20); // page 3 × limit 10
  });

  it('mask helpers are total (null stays null, short values collapse)', () => {
    expect(AdminUsersService.maskEmail(null)).toBeNull();
    expect(AdminUsersService.maskPhone(null)).toBeNull();
    expect(AdminUsersService.maskEmail('no-at-sign')).toBe('***');
    expect(AdminUsersService.maskPhone('+98')).toBe('***');
  });
});
