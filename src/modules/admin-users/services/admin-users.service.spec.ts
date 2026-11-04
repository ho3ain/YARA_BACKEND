import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';

import { AdminUsersService } from './admin-users.service';
import { transactionStub } from '../test-utils/transaction-stub';
import { UserRole } from '../../auth/enums/user-role.enum';
import {
  CreateStaffUserDto,
  SetUserStatusDto,
  STAFF_ASSIGNABLE_ROLES,
  UpdateUserRoleDto,
} from '../dtos/staff-user.dtos';

/**
 * OPS-010 — staff provisioning rules.
 *
 * The negative space is the contract here: provisioning is admin-only, staff
 * roles only, self-lockout is impossible, the last active admin cannot be
 * removed, and every mutation leaves exactly one audit row with a truthful
 * before/after payload. Passwords must come out in the canonical
 * `bcrypt(password + salt, 12)` format — the only format the login path can
 * verify (the BUG-15 lesson).
 */
const ACTOR = { sub: 'admin-1', user_id: 'admin-1', role: UserRole.ADMIN };

function makeService(
  params: {
    existing?: Record<string, unknown> | null;
    target?: Record<string, unknown> | null;
    adminCount?: number;
    mailThrows?: boolean;
  } = {},
) {
  const users = {
    findOne: jest.fn() as jest.Mock,
    create: jest.fn() as jest.Mock,
    save: jest.fn(async (entity: Record<string, unknown>) => entity) as jest.Mock,
    count: jest.fn(async () => params.adminCount ?? 2) as jest.Mock,
    findAndCount: jest.fn(async () => [[], 0]) as jest.Mock,
  };
  users.findOne.mockImplementation(async (args: { where: unknown }) => {
    // The duplicate check queries email OR phone (an array); the target
    // lookup queries by user_id — distinguish by the where shape.
    const where = Array.isArray(args.where) ? args.where : [args.where];
    if (where.some((w) => w && typeof w === 'object' && 'user_id' in (w as object))) {
      return params.target ?? null;
    }
    return params.existing ?? null;
  });
  users.create.mockImplementation((input: Record<string, unknown>) => ({
    user_id: 'new-1',
    ...input,
  }));

  const audit = { log: jest.fn() as jest.Mock };
  const mail = {
    name: 'logging',
    send: jest.fn() as jest.Mock,
  };
  mail.send.mockImplementation(async () => {
    if (params.mailThrows) throw new Error('smtp unreachable');
    return { accepted: true, provider_message_id: 'm-1', transport: 'logging' };
  });
  const notifications = { create: jest.fn(async () => []) as jest.Mock };

  const permissions = {
    hasPermissions: jest.fn(async () => false) as jest.Mock,
  };

  const service = new AdminUsersService(
    users as never,
    audit as never,
    permissions as never,
    mail as never,
    notifications as never,
    transactionStub(users),
  );

  return { service, users, audit, permissions, mail, notifications };
}

const createDto = (overrides: Partial<CreateStaffUserDto> = {}): CreateStaffUserDto =>
  ({
    email: 'agent@yara.example',
    phone_number: '+989120000001',
    password: 'Sup3r-Secret!',
    password_confirmation: 'Sup3r-Secret!',
    first_name: 'Nova',
    last_name: 'Karimi',
    role: UserRole.SUPPORT,
    ...overrides,
  }) as CreateStaffUserDto;

describe('AdminUsersService — createStaffUser (OPS-010)', () => {
  it('provisions a staff account with the canonical password format and invite metadata', async () => {
    const { service, users, audit, mail, notifications } = makeService();

    const result = await service.createStaffUser(createDto(), ACTOR);

    expect(users.save).toHaveBeenCalledTimes(1);
    const row = users.create.mock.calls[0][0] as Record<string, unknown>;
    expect(row.role).toBe(UserRole.SUPPORT);
    expect(row.status).toBe('active');
    expect(row.invited_by).toBe('admin-1');
    expect(row.must_change_password).toBe(true);
    expect(row.password_hash).not.toContain('Sup3r-Secret!');

    // Canonical digest: bcrypt(password + salt, 12) with the stored salt.
    const salt = row.salt as string;
    expect(salt).toMatch(/^[0-9a-f]{32}$/);
    await expect(bcrypt.compare('Sup3r-Secret!' + salt, row.password_hash as string)).resolves.toBe(
      true,
    );

    expect(result.user_id).toBe('new-1');
    expect((result as { password_hash?: string }).password_hash).toBeUndefined();
    expect((result as { salt?: string }).salt).toBeUndefined();

    // Exactly one audit row; the invite mail outcome is recorded truthfully.
    expect(audit.log).toHaveBeenCalledTimes(1);
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'auth.user.create', entityType: 'auth_user' }),
    );
    const payload = audit.log.mock.calls[0][0].payload as Record<string, unknown>;
    expect(payload.invited_by).toBe('admin-1');
    expect(payload.invite_mail).toMatchObject({ accepted: true, transport: 'logging' });
    expect(JSON.stringify(payload)).not.toContain('Sup3r-Secret!');

    expect(mail.send).toHaveBeenCalledTimes(1);
    expect(notifications.create).toHaveBeenCalledTimes(1);
  });

  it('records a failed invite mail as failed — never as sent', async () => {
    const { service, audit } = makeService({ mailThrows: true });

    await service.createStaffUser(createDto(), ACTOR);

    const payload = audit.log.mock.calls[0][0].payload as Record<string, unknown>;
    expect(payload.invite_mail).toMatchObject({ accepted: false });
  });

  it('refuses a duplicate email or phone with 409', async () => {
    const { service } = makeService({ existing: { user_id: 'u-9' } });

    await expect(service.createStaffUser(createDto(), ACTOR)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('refuses end-user roles (patient/caregiver) even against a bypassed DTO', async () => {
    const { service, users } = makeService();

    await expect(
      service.createStaffUser(createDto({ role: UserRole.PATIENT }), ACTOR),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(users.save).not.toHaveBeenCalled();
  });
});

describe('AdminUsersService — updateUserRole (OPS-010)', () => {
  const roleDto = (role: UserRole): UpdateUserRoleDto => ({ role }) as UpdateUserRoleDto;

  it('changes the role and audits before→after', async () => {
    const { service, audit } = makeService({
      target: { user_id: 'u-2', role: UserRole.SUPPORT, status: 'active' },
    });

    const result = await service.updateUserRole('u-2', roleDto(UserRole.PHARMACIST), ACTOR);

    expect(result.role).toBe(UserRole.PHARMACIST);
    expect(audit.log).toHaveBeenCalledTimes(1);
    const call = audit.log.mock.calls[0][0];
    expect(call.action).toBe('auth.user.role_change');
    expect(call.payload).toMatchObject({ from: UserRole.SUPPORT, to: UserRole.PHARMACIST });
  });

  it('forbids an admin from changing their own role (self-lockout)', async () => {
    const { service } = makeService({
      target: { user_id: 'admin-1', role: UserRole.ADMIN, status: 'active' },
    });

    await expect(
      service.updateUserRole('admin-1', roleDto(UserRole.SUPPORT), ACTOR),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('blocks demoting the last active admin', async () => {
    const { service, users } = makeService({
      target: { user_id: 'u-2', role: UserRole.ADMIN, status: 'active' },
      adminCount: 1,
    });

    await expect(
      service.updateUserRole('u-2', roleDto(UserRole.SUPPORT), ACTOR),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(users.save).not.toHaveBeenCalled();
  });

  it('404s an unknown target', async () => {
    const { service } = makeService({ target: null });

    await expect(
      service.updateUserRole('00000000-0000-0000-0000-000000000001', roleDto(UserRole.SUPPORT), ACTOR),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('AdminUsersService — setUserStatus (OPS-010)', () => {
  const statusDto = (status: string): SetUserStatusDto => ({ status }) as SetUserStatusDto;

  it('suspends and audits the suspension with before→after', async () => {
    const { service, audit } = makeService({
      target: { user_id: 'u-2', role: UserRole.SUPPORT, status: 'active' },
    });

    const result = await service.setUserStatus(
      'u-2',
      { status: 'suspended', reason: 'policy violation' },
      ACTOR,
    );

    expect(result.status).toBe('suspended');
    expect(audit.log).toHaveBeenCalledTimes(1);
    const call = audit.log.mock.calls[0][0];
    expect(call.action).toBe('auth.user.suspend');
    expect(call.payload).toMatchObject({ from: 'active', to: 'suspended' });
  });

  it('audits reactivation as a status change, not as a suspend', async () => {
    const { service, audit } = makeService({
      target: { user_id: 'u-2', role: UserRole.SUPPORT, status: 'suspended' },
    });

    await service.setUserStatus('u-2', statusDto('active'), ACTOR);

    const call = audit.log.mock.calls[0][0];
    expect(call.action).toBe('auth.user.status_change');
    expect(call.payload).toMatchObject({ from: 'suspended', to: 'active' });
  });

  it('forbids an admin from suspending themselves', async () => {
    const { service } = makeService({
      target: { user_id: 'admin-1', role: UserRole.ADMIN, status: 'active' },
    });

    await expect(
      service.setUserStatus('admin-1', statusDto('suspended'), ACTOR),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('blocks suspending the last active admin', async () => {
    const { service } = makeService({
      target: { user_id: 'u-2', role: UserRole.ADMIN, status: 'active' },
      adminCount: 1,
    });

    await expect(
      service.setUserStatus('u-2', statusDto('suspended'), ACTOR),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('AdminUsersService — SUPER-ADMIN FOUNDATION protections', () => {
  const SUPER_ACTOR = {
    sub: 'super-1',
    user_id: 'super-1',
    role: UserRole.SUPER_ADMIN,
  };
  const superTarget = (overrides: Record<string, unknown> = {}) => ({
    user_id: 'super-2',
    email: 'super2@yara.example',
    phone_number: '+9990000000002',
    role: UserRole.SUPER_ADMIN,
    status: 'active',
    invited_by: null,
    must_change_password: false,
    preferred_language: null,
    last_login: null,
    created_at: new Date('2026-09-01T00:00:00Z'),
    ...overrides,
  });

  it('a plain admin cannot re-role a super_admin account (403, no save, denial audited)', async () => {
    const { service, users, audit } = makeService({ target: superTarget() });
    await expect(
      service.updateUserRole(
        'super-2',
        { role: UserRole.ADMIN } as UpdateUserRoleDto,
        ACTOR,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(users.save).not.toHaveBeenCalled();
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'auth.user.role_change.denied',
        result: 'denied',
      }),
    );
  });

  it('a plain admin cannot suspend a super_admin account (403)', async () => {
    const { service, users } = makeService({ target: superTarget() });
    await expect(
      service.setUserStatus(
        'super-2',
        { status: 'suspended' } as SetUserStatusDto,
        ACTOR,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(users.save).not.toHaveBeenCalled();
  });

  it('a super_admin MAY demote another super_admin while a second active one exists — audited before→after', async () => {
    const { service, users, audit } = makeService({
      target: superTarget(),
      adminCount: 2,
    });
    const out = await service.updateUserRole(
      'super-2',
      { role: UserRole.ADMIN } as UpdateUserRoleDto,
      SUPER_ACTOR,
    );
    expect(users.save).toHaveBeenCalled();
    expect((out as Record<string, unknown>).role).toBe(UserRole.ADMIN);
    expect(audit.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'auth.user.role_change',
        userId: 'super-1',
        payload: expect.objectContaining({
          from: UserRole.SUPER_ADMIN,
          to: UserRole.ADMIN,
        }),
      }),
    );
  });

  it('demoting the LAST active super_admin is blocked with 409 (the seeded pair keeps the platform controllable)', async () => {
    const { service, users } = makeService({
      target: superTarget(),
      adminCount: 1,
    });
    await expect(
      service.updateUserRole(
        'super-2',
        { role: UserRole.ADMIN } as UpdateUserRoleDto,
        SUPER_ACTOR,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(users.save).not.toHaveBeenCalled();
  });

  it('suspending the LAST active super_admin is blocked with 409; suspending one of two succeeds and is audited', async () => {
    const last = makeService({ target: superTarget(), adminCount: 1 });
    await expect(
      last.service.setUserStatus(
        'super-2',
        { status: 'suspended' } as SetUserStatusDto,
        SUPER_ACTOR,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    const pair = makeService({ target: superTarget(), adminCount: 2 });
    const out = await pair.service.setUserStatus(
      'super-2',
      { status: 'suspended', reason: 'compromised account' } as SetUserStatusDto,
      SUPER_ACTOR,
    );
    expect((out as Record<string, unknown>).status).toBe('suspended');
    expect(pair.audit.log).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'auth.user.suspend' }),
    );
  });

  it('super_admin is NOT staff-assignable: the DTO whitelist excludes it and the service fails closed even against a bypassed DTO', async () => {
    expect(STAFF_ASSIGNABLE_ROLES).not.toContain(UserRole.SUPER_ADMIN);
    const { service, users } = makeService({ existing: null });
    await expect(
      service.createStaffUser(
        createDto({ role: UserRole.SUPER_ADMIN as UserRole }),
        ACTOR,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(users.save).not.toHaveBeenCalled();
  });
});

describe('AdminUsersService — assertLoginAllowed (OPS-010)', () => {
  it('accepts active and refuses suspended', async () => {
    const { service } = makeService();

    await expect(service.assertLoginAllowed({ status: 'active' })).resolves.toBeUndefined();
    await expect(service.assertLoginAllowed({ status: 'suspended' })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
