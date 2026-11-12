import { PermissionsService } from './permissions.service';
import { UserRole } from '../enums/user-role.enum';

/**
 * OPS-011 — the resolver is the fail-closed core of the permission layer:
 * whatever the input, the answer is either the current grants or an empty
 * set. A suspended account, an unknown id, a role with no grants — all
 * resolve to nothing.
 */
describe('PermissionsService.loadForUser (OPS-011)', () => {
  const makeService = (params: {
    user?: Record<string, unknown> | null;
    doctor?: Record<string, unknown> | null;
    authority?: boolean;
    rows?: { permission?: { code?: string } | null; role?: string }[];
  }) => {
    const users = {
      findOne: jest.fn(() =>
        Promise.resolve(
          params.user === undefined
            ? { user_id: 'u-1', role: 'admin', status: 'active' }
            : params.user,
        ),
      ),
    };
    const rolePermissions = {
      find: jest.fn(() => Promise.resolve(params.rows ?? [])),
    };
    return {
      service: new PermissionsService(
        rolePermissions as never,
        users as never,
        {
          findOne: jest.fn().mockResolvedValue(params.doctor ?? null),
        } as never,
        {
          isEligible: jest.fn().mockResolvedValue(params.authority ?? false),
          delegatedCodes: jest.fn().mockResolvedValue([]),
        } as never,
      ),
      users,
      rolePermissions,
    };
  };

  it('legacy APPROVED alone never grants doctor clinical capabilities', async () => {
    const { service } = makeService({
      user: { user_id: 'u-1', role: UserRole.DOCTOR, status: 'active' },
      doctor: { doctor_id: 'doc-1', verification_status: 'APPROVED' },
      authority: false,
      rows: [
        { permission: { code: 'doctor.profile.manage' } },
        { permission: { code: 'doctor.patients.view' } },
      ],
    });
    await expect(service.loadForUser('u-1')).resolves.toEqual([
      'doctor.profile.manage',
    ]);
  });
  it('current canonical approval, not a legacy status flag, enables the granted doctor capability', async () => {
    const { service } = makeService({
      user: { user_id: 'u-1', role: UserRole.DOCTOR, status: 'active' },
      doctor: { doctor_id: 'doc-1', verification_status: 'PENDING' },
      authority: true,
      rows: [{ permission: { code: 'doctor.patients.view' } }],
    });
    await expect(service.loadForUser('u-1')).resolves.toEqual([
      'doctor.patients.view',
    ]);
  });
  it('resolves the codes of the user role', async () => {
    const { service, rolePermissions } = makeService({
      rows: [
        { permission: { code: 'users.manage' } },
        { permission: { code: 'org.member.manage' } },
      ],
    });

    await expect(service.loadForUser('u-1')).resolves.toEqual([
      'users.manage',
      'org.member.manage',
    ]);
    expect(rolePermissions.find).toHaveBeenCalledWith(
      expect.objectContaining({ where: { role: 'admin' } }),
    );
  });

  it('resolves an empty set for a suspended account (fail closed)', async () => {
    const { service } = makeService({
      user: { user_id: 'u-1', role: 'admin', status: 'suspended' },
    });

    await expect(service.loadForUser('u-1')).resolves.toEqual([]);
  });

  it('resolves an empty set for an unknown user (fail closed)', async () => {
    const { service } = makeService({ user: null });

    await expect(service.loadForUser('ghost')).resolves.toEqual([]);
  });

  it('resolves an empty set for a role with no grants', async () => {
    const { service } = makeService({
      user: { user_id: 'u-1', role: UserRole.SUPPORT, status: 'active' },
    });

    await expect(service.loadForUser('u-1')).resolves.toEqual([]);
  });

  it('ignores malformed grant rows instead of inventing codes', async () => {
    const { service } = makeService({
      rows: [{ permission: null }, { permission: { code: 'users.manage' } }],
    });

    await expect(service.loadForUser('u-1')).resolves.toEqual(['users.manage']);
  });

  it('hasPermissions requires every listed code', async () => {
    const { service } = makeService({
      rows: [{ permission: { code: 'users.manage' } }],
    });

    await expect(service.hasPermissions('u-1', ['users.manage'])).resolves.toBe(
      true,
    );
    await expect(
      service.hasPermissions('u-1', ['users.manage', 'org.member.manage']),
    ).resolves.toBe(false);
  });
});
