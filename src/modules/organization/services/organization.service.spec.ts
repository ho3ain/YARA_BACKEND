import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';

import { OrganizationService } from './organization.service';
import { UserRole } from '../../auth/enums/user-role.enum';

/**
 * OPS-012 — organization + membership rules. The negative space is the
 * contract: per-kind role vocabularies are fail closed, a live duplicate
 * membership is impossible, suspension and removal are audited with the
 * locked event names, and the owner membership cannot be suspended/removed
 * through a status flip (ownership transfer is a different operation).
 */
const ACTOR = { sub: 'admin-1', user_id: 'admin-1', role: UserRole.ADMIN };

function makeService(
  params: {
    org?: Record<string, unknown> | null;
    member?: Record<string, unknown> | null;
    targetUser?: Record<string, unknown> | null;
    existingMembership?: Record<string, unknown> | null;
  } = {},
) {
  const organizations = {
    findOne: jest.fn(async () =>
      params.org === undefined
        ? {
            org_id: 'org-1',
            kind: 'pharmacy',
            name: 'YARA Pharmacy',
            status: 'active',
          }
        : params.org,
    ),
    find: jest.fn(async () => []),
    create: jest.fn((input: Record<string, unknown>) => ({
      org_id: 'org-new',
      ...input,
    })),
    save: jest.fn(async (entity: Record<string, unknown>) => entity),
  };
  const members = {
    findOne: jest.fn(
      async (args: { where: { member_id?: string; user_id?: string } }) => {
        if (args.where.user_id) return params.existingMembership ?? null;
        return params.member ?? null;
      },
    ),
    find: jest.fn(async () => []),
    create: jest.fn((input: Record<string, unknown>) => ({
      member_id: 'member-new',
      ...input,
    })),
    save: jest.fn(async (entity: Record<string, unknown>) => entity),
  };
  const users = {
    findOne: jest.fn(async () =>
      params.targetUser === undefined
        ? {
            user_id: 'u-9',
            email: 'm@yara.example',
            role: 'pharmacist',
            status: 'active',
          }
        : params.targetUser,
    ),
  };
  const audit = { log: jest.fn() as jest.Mock };
  const mail = {
    name: 'logging',
    send: jest.fn(async () => ({
      accepted: true,
      provider_message_id: 'm',
      transport: 'logging',
    })),
  };
  const notifications = { create: jest.fn(async () => []) as jest.Mock };

  const service = new OrganizationService(
    organizations as never,
    members as never,
    users as never,
    audit as never,
    mail,
    notifications as never,
  );

  return { service, organizations, members, users, audit, mail, notifications };
}

describe('OrganizationService — createOrganization (OPS-012)', () => {
  it('creates an organization and audits organization.create', async () => {
    const { service, audit } = makeService();

    const result = await service.createOrganization(
      { kind: 'support_team', name: 'YARA Support' },
      ACTOR,
    );

    expect(result.org_id).toBe('org-new');
    expect(result.kind).toBe('support_team');
    expect(audit.log).toHaveBeenCalledTimes(1);
    expect(audit.log.mock.calls[0][0].action).toBe('organization.create');
  });
});

describe('OrganizationService — addMember (OPS-012)', () => {
  const dto = (role: string) =>
    ({ user_id: 'u-9', role_in_org: role }) as never;

  it('adds a member with a role from the kind vocabulary, audits and notifies', async () => {
    const { service, audit, notifications, mail } = makeService();

    const result = await service.addMember('org-1', dto('staff'), ACTOR);

    expect(result.status).toBe('active');
    expect(result.role_in_org).toBe('staff');
    expect(audit.log).toHaveBeenCalledTimes(1);
    expect(audit.log.mock.calls[0][0].action).toBe('organization.member.add');
    expect(audit.log.mock.calls[0][0].payload).toMatchObject({
      organization_kind: 'pharmacy',
      role_in_org: 'staff',
      reactivated: false,
    });
    expect(notifications.create).toHaveBeenCalledTimes(1);
    expect(mail.send).toHaveBeenCalledTimes(1);
  });

  it('rejects a role outside the kind vocabulary (fail closed)', async () => {
    const { service, members } = makeService();

    await expect(
      service.addMember('org-1', dto('agent'), ACTOR),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(members.create).not.toHaveBeenCalled();
  });

  it('rejects ANY role for a kind with no V1 vocabulary (clinic)', async () => {
    const { service, members } = makeService({
      org: { org_id: 'org-1', kind: 'clinic', name: 'c', status: 'active' },
    });

    await expect(
      service.addMember('org-1', dto('doctor'), ACTOR),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(members.create).not.toHaveBeenCalled();
  });

  it('404s an unknown target user', async () => {
    const { service } = makeService({ targetUser: null });

    await expect(
      service.addMember('org-1', dto('staff'), ACTOR),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('409s a live duplicate membership', async () => {
    const { service } = makeService({
      existingMembership: {
        member_id: 'm-1',
        status: 'active',
        ended_at: null,
      },
    });

    await expect(
      service.addMember('org-1', dto('staff'), ACTOR),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('re-activates an ended membership instead of forking a second row', async () => {
    const { service, members, audit } = makeService({
      existingMembership: {
        member_id: 'm-1',
        status: 'suspended',
        ended_at: new Date(),
        invited_by: null,
      },
    });

    const result = await service.addMember('org-1', dto('pharmacist'), ACTOR);

    expect(result.status).toBe('active');
    expect(result.ended_at).toBeNull();
    const saved = members.save.mock.calls[0][0];
    expect(saved.role_in_org).toBe('pharmacist');
    expect(audit.log.mock.calls[0][0].payload.reactivated).toBe(true);
  });
});

describe('OrganizationService — setMemberStatus / removeMember (OPS-012)', () => {
  it('suspends with the locked audit event and before→after payload', async () => {
    const { service, audit } = makeService({
      member: {
        member_id: 'm-1',
        user_id: 'u-9',
        role_in_org: 'staff',
        status: 'active',
        ended_at: null,
      },
    });

    const result = await service.setMemberStatus(
      'org-1',
      'm-1',
      'suspended',
      ACTOR,
    );

    expect(result.status).toBe('suspended');
    expect(audit.log).toHaveBeenCalledTimes(1);
    const call = audit.log.mock.calls[0][0];
    expect(call.action).toBe('organization.member.suspend');
    expect(call.payload).toMatchObject({ from: 'active', to: 'suspended' });
  });

  it('audits reactivation as a status change, not a suspend', async () => {
    const { service, audit } = makeService({
      member: {
        member_id: 'm-1',
        user_id: 'u-9',
        role_in_org: 'staff',
        status: 'suspended',
        ended_at: null,
      },
    });

    await service.setMemberStatus('org-1', 'm-1', 'active', ACTOR);

    expect(audit.log.mock.calls[0][0].action).toBe(
      'organization.member.status_change',
    );
  });

  it('refuses to suspend the owner membership (ownership transfer is the other path)', async () => {
    const { service, members } = makeService({
      member: {
        member_id: 'm-1',
        user_id: 'u-9',
        role_in_org: 'owner',
        status: 'active',
        ended_at: null,
      },
    });

    await expect(
      service.setMemberStatus('org-1', 'm-1', 'suspended', ACTOR),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(members.save).not.toHaveBeenCalled();
  });

  it('removes by stamping ended_at and audits organization.member.remove', async () => {
    const { service, audit, members } = makeService({
      member: {
        member_id: 'm-1',
        user_id: 'u-9',
        role_in_org: 'staff',
        status: 'active',
        ended_at: null,
      },
    });

    const result = await service.removeMember('org-1', 'm-1', ACTOR);

    expect((result.ended_at as Date).getTime()).toBeGreaterThan(0);
    const saved = members.save.mock.calls[0][0];
    expect(saved.ended_at).toBeInstanceOf(Date);
    expect(audit.log.mock.calls[0][0].action).toBe(
      'organization.member.remove',
    );
  });

  it('refuses to remove a live owner membership', async () => {
    const { service } = makeService({
      member: {
        member_id: 'm-1',
        user_id: 'u-9',
        role_in_org: 'owner',
        status: 'active',
        ended_at: null,
      },
    });

    await expect(
      service.removeMember('org-1', 'm-1', ACTOR),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('404s a member from another organization', async () => {
    const { service } = makeService({ member: null });

    await expect(
      service.setMemberStatus('org-1', 'm-other', 'suspended', ACTOR),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
