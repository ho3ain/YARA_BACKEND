import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';

import { PharmacyStaffService } from './pharmacyStaff.service';
import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';

import { ConnectionCodeService } from '../../connection/services/connectionCode.service';
import type { OrganizationStaffInvite } from '../../../entities/organization/organization-staff-invite.entity';

/**
 * OPS-062 gate — staff invites + membership UX.
 *
 * REUSE contract: tokens/expiry ride ConnectionCodeService (SHA-256-only
 * storage, opaque, non-guessable); membership creation rides
 * OrganizationService (OPS-012 = single source of truth); scope derives
 * from the actor's OWN membership; owner is NOT invitable; audit is
 * organization.member.* only; mail/notifications are truthful (a failed
 * send is recorded as failed, never a fake delivery).
 */

const actor = { user_id: 'ph-1' };
const ORG_ID = 'org-1';

function buildService(opts: {
  existingUser?: { user_id: string; email: string } | null;
  activeMemberships?: Array<{ organization_id: string }>;
  pendingInvite?: Partial<OrganizationStaffInvite> | null;
  addMemberResult?: Record<string, unknown>;
  addMemberError?: Error;
  rosterUsers?: Array<{ user_id: string; email: string | null }>;
  rosterProfiles?: Array<{
    user_id: string;
    first_name: string;
    last_name: string;
  }>;
}) {
  const inviteRows: Array<Partial<OrganizationStaffInvite>> = [];
  let idSeq = 0;

  const pharmacistContext = {
    getPharmacistWithPharmacy: jest
      .fn()
      .mockResolvedValue({ pharmacist: {}, pharmacyId: 'pharmacy-1' }),
  };
  const pharmacies = {
    findOne: jest.fn().mockResolvedValue({
      pharmacy_id: 'pharmacy-1',
      organization_id: ORG_ID,
    }),
  };
  const orgRepo = {
    findOne: jest.fn().mockResolvedValue({
      org_id: ORG_ID,
      name: 'داروخانه نیک',
      kind: 'pharmacy',
    }),
  };
  const users = {
    findOne: jest
      .fn()
      .mockImplementation(
        ({ where }: { where: { email?: string; user_id?: string } }) => {
          if (where.email) return Promise.resolve(opts.existingUser ?? null);
          if (where.user_id)
            return Promise.resolve({
              user_id: where.user_id,
              email: 'me@example.com',
            });
          return Promise.resolve(null);
        },
      ),
    find: jest.fn().mockResolvedValue(opts.rosterUsers ?? []),
  };
  const pharmacistProfiles = {
    find: jest.fn().mockResolvedValue(opts.rosterProfiles ?? []),
  };
  const organizations = {
    findActiveMemberships: jest
      .fn()
      .mockResolvedValue(opts.activeMemberships ?? []),
    listMembers: jest
      .fn()
      .mockResolvedValue({ members: [{ member_id: 'm-1' }] }),
    setMemberStatus: jest
      .fn()
      .mockResolvedValue({ member_id: 'm-1', status: 'suspended' }),
    removeMember: jest
      .fn()
      .mockResolvedValue({ member_id: 'm-1', ended_at: new Date() }),
    addMember: opts.addMemberError
      ? jest.fn().mockRejectedValue(opts.addMemberError)
      : jest
          .fn()
          .mockResolvedValue(opts.addMemberResult ?? { member_id: 'm-new' }),
  };
  const auditLog = jest.fn();
  auditLog.mockResolvedValue(undefined);
  const notifications = {
    create: jest.fn().mockResolvedValue([]),
  };
  const mail = {
    send: jest.fn().mockResolvedValue({
      accepted: true,
      provider_message_id: 'x',
      transport: 'smtp',
    }),
  };
  const invitesRepo = {
    create: jest.fn((v: Partial<OrganizationStaffInvite>) => ({
      invite_id: `inv-${++idSeq}`,
      status: 'pending',
      ...v,
    })),
    save: jest.fn().mockImplementation((v: Partial<OrganizationStaffInvite>) =>
      Promise.resolve({
        invite_id: v.invite_id ?? `inv-${++idSeq}`,
        ...v,
      }),
    ),
    findOne: jest.fn().mockImplementation(
      ({
        where,
      }: {
        where: {
          token_hash?: string;
          organization_id?: string;
          email?: string;
          status?: string;
        };
      }) => {
        if (where.token_hash) {
          const found = opts.pendingInvite ?? null;
          return Promise.resolve(found);
        }
        return Promise.resolve(opts.pendingInvite ?? null);
      },
    ),
    find: jest.fn().mockResolvedValue([
      {
        invite_id: 'inv-p1',
        email: 'new@example.com',
        role_in_org: 'staff',
        status: 'pending',
        expires_at: new Date(Date.now() + 3_600_000),
        created_at: new Date(),
      },
    ]),
    createQueryBuilder: jest.fn(() => gatedQb),
  };

  const gatedQb = {
    update: jest.fn().mockReturnThis(),
    set: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    execute: jest.fn().mockResolvedValue({ affected: 1 }),
  };

  const connectionCode = new ConnectionCodeService();

  const service = new PharmacyStaffService(
    pharmacistContext as never,
    organizations as never,
    connectionCode,
    { log: auditLog } as never,
    notifications as never,
    invitesRepo as never,
    pharmacies as never,
    users as never,
    pharmacistProfiles as never,
    orgRepo as never,
    mail as never,
    { get: () => undefined } as never,
  );

  return {
    service,
    pharmacistContext,
    organizations,
    organizationsRepo: orgRepo,
    users,
    pharmacistProfiles,
    invitesRepo,
    gatedQb,
    auditLog,
    notifications,
    mail,
    connectionCode,
    inviteRows,
  };
}

describe('PharmacyStaffService — invites + membership (OPS-062)', () => {
  it('1. invite stores ONLY the SHA-256 hash and returns the plaintext token exactly once', async () => {
    const { service, invitesRepo } = buildService({});
    const result = await service.inviteStaff(actor, {
      email: 'New@example.com ',
      role_in_org: 'staff',
    });
    expect(result.token).toBeDefined();
    expect(result.email).toBe('new@example.com'); // normalized
    const saved = (
      invitesRepo.save.mock.calls as Array<[Partial<OrganizationStaffInvite>]>
    )[0][0];
    expect(saved.token_hash).not.toBe(result.token);
    expect(saved.token_hash).toHaveLength(64); // sha256 hex
    expect(saved.token_hash).toBe(connectionHash(result.token));
  });

  it('2. owner is NOT invitable (transfer-only, governed path) — 400', async () => {
    const { service } = buildService({});
    await expect(
      service.inviteStaff(actor, {
        email: 'x@example.com',
        role_in_org: 'owner',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('3. an invalid email is a 400', async () => {
    const { service } = buildService({});
    await expect(
      service.inviteStaff(actor, {
        email: 'not-an-email',
        role_in_org: 'staff',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('4. no duplicate invite when the target is ALREADY an active member — 409', async () => {
    const { service } = buildService({
      existingUser: { user_id: 'u-9', email: 'x@example.com' },
      activeMemberships: [{ organization_id: ORG_ID }],
    });
    await expect(
      service.inviteStaff(actor, {
        email: 'x@example.com',
        role_in_org: 'staff',
      }),
    ).rejects.toMatchObject({
      response: { error_code: 'STAFF_ALREADY_MEMBER' },
    });
  });

  it('5. no second PENDING invite for the same email — 409', async () => {
    const { service } = buildService({
      pendingInvite: {
        invite_id: 'inv-1',
        email: 'x@example.com',
        status: 'pending',
        expires_at: new Date(Date.now() + 3_600_000),
      },
    });
    await expect(
      service.inviteStaff(actor, {
        email: 'x@example.com',
        role_in_org: 'staff',
      }),
    ).rejects.toMatchObject({
      response: { error_code: 'STAFF_INVITE_ALREADY_PENDING' },
    });
  });

  it('6-7. invite audit is organization.member.* with email DOMAIN only, and the mail outcome is TRUTHFUL (failure recorded as failure)', async () => {
    const ok = buildService({});
    await ok.service.inviteStaff(actor, {
      email: 'a@example.com',
      role_in_org: 'staff',
    });
    const okPayload = auditPayload(ok.auditLog);
    expect(okPayload).toMatchObject({
      organization_id: ORG_ID,
      role_in_org: 'staff',
      invite_mail: { attempted: true, accepted: true },
    });
    expect(JSON.stringify(okPayload)).not.toContain('a@example.com');
    expect(okPayload.email_domain).toBe('example.com');

    const fail = buildService({});
    fail.mail.send.mockRejectedValueOnce(new Error('smtp down'));
    await fail.service.inviteStaff(actor, {
      email: 'b@example.com',
      role_in_org: 'staff',
    });
    const failPayload = auditPayload(fail.auditLog);
    expect(failPayload.invite_mail).toMatchObject({
      attempted: true,
      accepted: false,
    });
  });

  it('8. revoke is a gated single flip — a non-pending invite is 409 and never revoked', async () => {
    const ok = buildService({});
    const result = await ok.service.revokeInvite(actor, 'inv-1');
    expect(result).toEqual({ invite_id: 'inv-1', status: 'revoked' });
    expect(ok.gatedQb.where).toHaveBeenCalledWith(
      'invite_id = :inviteId AND organization_id = :organizationId AND status = :status',
      { inviteId: 'inv-1', organizationId: ORG_ID, status: 'pending' },
    );
    expect(ok.auditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'organization.member.invite_revoked' }),
    );

    const spent = buildService({});
    spent.gatedQb.execute.mockResolvedValueOnce({ affected: 0 });
    await expect(
      spent.service.revokeInvite(actor, 'inv-1'),
    ).rejects.toMatchObject({
      response: { error_code: 'STAFF_INVITE_NOT_PENDING' },
    });
  });

  it('9-10. accept (happy path): single-use flip first, then membership via OrganizationService with invite-provenance opts; inviter notified idempotently', async () => {
    const { service, organizations, gatedQb, notifications } = buildService({
      pendingInvite: {
        invite_id: 'inv-1',
        organization_id: ORG_ID,
        email: 'me@example.com',
        role_in_org: 'pharmacist',
        status: 'pending',
        invited_by: 'inviter-1',
        expires_at: new Date(Date.now() + 3_600_000),
      },
    });
    const result = await service.acceptInvite(actor, 'tok-123');
    // the gated flip is the single-use guarantee
    expect(gatedQb.where).toHaveBeenCalledWith(
      'invite_id = :inviteId AND status = :status',
      { inviteId: 'inv-1', status: 'pending' },
    );
    // membership creation is OPS-012's — same rules, no parallel path
    expect(organizations.addMember).toHaveBeenCalledWith(
      ORG_ID,
      { user_id: 'ph-1', role_in_org: 'pharmacist' },
      actor,
      { viaStaffInvite: true, invitedBy: 'inviter-1', skipInviteMail: true },
    );
    expect(result.member).toEqual({ member_id: 'm-new' });
    expect(notifications.create).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: 'inviter-1',
        idempotency_key: 'organization.staff_invite.accepted:inv-1',
      }),
    );
  });

  it('11. accept rejects: unknown token (404), consumed (409), expired (409), email mismatch (403)', async () => {
    const none = buildService({});
    await expect(
      none.service.acceptInvite(actor, 'nope'),
    ).rejects.toMatchObject({
      response: { error_code: 'STAFF_INVITE_NOT_FOUND' },
    });

    const consumed = buildService({
      pendingInvite: {
        invite_id: 'inv-1',
        email: 'me@example.com',
        status: 'accepted',
        expires_at: new Date(Date.now() + 3_600_000),
      },
    });
    await expect(
      consumed.service.acceptInvite(actor, 'tok'),
    ).rejects.toMatchObject({
      response: { error_code: 'STAFF_INVITE_NOT_PENDING' },
    });

    const expired = buildService({
      pendingInvite: {
        invite_id: 'inv-1',
        email: 'me@example.com',
        status: 'pending',
        expires_at: new Date(Date.now() - 1),
      },
    });
    await expect(
      expired.service.acceptInvite(actor, 'tok'),
    ).rejects.toMatchObject({
      response: { error_code: 'STAFF_INVITE_EXPIRED' },
    });

    const other = buildService({
      pendingInvite: {
        invite_id: 'inv-1',
        email: 'someone-else@example.com',
        status: 'pending',
        expires_at: new Date(Date.now() + 3_600_000),
      },
    });
    await expect(
      other.service.acceptInvite(actor, 'tok'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('12. a failed accept (duplicate membership 409 from OPS-012) restores the pending invite — the token is not burned', async () => {
    const { service, gatedQb } = buildService({
      pendingInvite: {
        invite_id: 'inv-1',
        organization_id: ORG_ID,
        email: 'me@example.com',
        role_in_org: 'staff',
        status: 'pending',
        invited_by: 'inviter-1',
        expires_at: new Date(Date.now() + 3_600_000),
      },
      addMemberError: new ConflictException('User is already a member'),
    });
    await expect(service.acceptInvite(actor, 'tok-123')).rejects.toThrow(
      ConflictException,
    );
    // reserve (set accepted) happened, then the compensating restore (set pending)
    expect(gatedQb.set).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'pending', accepted_at: null }),
    );
  });

  it('13. accept without a token is a 400', async () => {
    const { service } = buildService({});
    await expect(service.acceptInvite(actor, '   ')).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('14. roster = canonical OPS-012 membership + pending invites with truthful expiry flags', async () => {
    const { service, organizations, invitesRepo } = buildService({});
    const result = await service.getRoster(actor);
    expect(organizations.listMembers).toHaveBeenCalledWith(ORG_ID);
    expect(result.members).toEqual([
      { member_id: 'm-1', email: null, display_name: null },
    ]);
    expect(invitesRepo.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { organization_id: ORG_ID, status: 'pending' },
      }),
    );
    expect(result.pending_invites[0]).toMatchObject({
      invite_id: 'inv-p1',
      expired: false,
    });
  });

  it('15. suspend/remove/reinvite-style mutations ride the OPS-012 methods with the DERIVED org (never a client org id)', async () => {
    const { service, organizations, pharmacistContext } = buildService({});
    await service.setMemberStatus(actor, 'm-1', 'suspended');
    expect(organizations.setMemberStatus).toHaveBeenCalledWith(
      ORG_ID,
      'm-1',
      'suspended',
      actor,
    );
    await service.removeMember(actor, 'm-1');
    expect(organizations.removeMember).toHaveBeenCalledWith(
      ORG_ID,
      'm-1',
      actor,
    );
    // the org comes from the membership context on EVERY mutation
    expect(pharmacistContext.getPharmacistWithPharmacy).toHaveBeenCalledTimes(
      2,
    );
  });

  it('16. a suspended pharmacist (context throws) can reach NO data — the context gate fires before any repo write', async () => {
    const ctx = buildService({});
    ctx.pharmacistContext.getPharmacistWithPharmacy.mockRejectedValueOnce(
      new Error('Pharmacist has no active pharmacy membership'),
    );
    await expect(
      ctx.service.inviteStaff(actor, {
        email: 'x@example.com',
        role_in_org: 'staff',
      }),
    ).rejects.toThrow(/no active pharmacy membership/);
    expect(ctx.invitesRepo.save).not.toHaveBeenCalled();
    expect(ctx.mail.send).not.toHaveBeenCalled();
  });

  it('17. the whole surface never accepts an organization_id from the client (source audit)', () => {
    const source = readFileSync(
      join(__dirname, 'pharmacyStaff.service.ts'),
      'utf8',
    );
    expect(source).not.toMatch(/dto\.organization_id/);
    expect(source).toContain('resolveOwnOrganization');
  });

  it('18. roster enrichment: members carry email + display_name from TWO batched queries (no N+1), profile-less members stay null (never invented)', async () => {
    const { service, users, pharmacistProfiles, organizations } = buildService({
      rosterUsers: [
        { user_id: 'u-1', email: 'owner@pharmacy.example' },
        { user_id: 'u-2', email: 'staff@pharmacy.example' },
      ],
      rosterProfiles: [
        { user_id: 'u-1', first_name: 'سارا', last_name: 'احمدی' },
      ],
    });
    users.findOne.mockImplementation(
      ({ where }: { where: { user_id?: string } }) =>
        Promise.resolve(
          where.user_id
            ? { user_id: where.user_id, email: 'me@example.com' }
            : null,
        ),
    );
    organizations.listMembers.mockResolvedValue({
      members: [
        {
          member_id: 'm-1',
          user_id: 'u-1',
          role_in_org: 'owner',
          status: 'active',
        },
        {
          member_id: 'm-2',
          user_id: 'u-2',
          role_in_org: 'staff',
          status: 'active',
        },
      ],
    });

    const result = await service.getRoster(actor);

    expect(result.members).toEqual([
      {
        member_id: 'm-1',
        user_id: 'u-1',
        role_in_org: 'owner',
        status: 'active',
        email: 'owner@pharmacy.example',
        display_name: 'سارا احمدی',
      },
      {
        member_id: 'm-2',
        user_id: 'u-2',
        role_in_org: 'staff',
        status: 'active',
        email: 'staff@pharmacy.example',
        display_name: null,
      },
    ]);
    // exactly ONE batched lookup per source table — the roster never N+1s
    expect(users.find).toHaveBeenCalledTimes(1);
    expect(pharmacistProfiles.find).toHaveBeenCalledTimes(1);
  });

  it('19. race-safe duplicate invite: a concurrent insert that hits the pending-unique index (23505) is the SAME 409 as the pre-check', async () => {
    const { service, invitesRepo } = buildService({});
    invitesRepo.save.mockRejectedValueOnce(
      Object.assign(
        new Error('duplicate key value violates unique constraint'),
        {
          code: '23505',
        },
      ),
    );

    await expect(
      service.inviteStaff(actor, {
        email: 'race@example.com',
        role_in_org: 'staff',
      }),
    ).rejects.toMatchObject({
      response: { error_code: 'STAFF_INVITE_ALREADY_PENDING' },
    });
  });
});

/** SHA-256 helper mirroring ConnectionCodeService.hash. */
function connectionHash(plaintext: string): string {
  return createHash('sha256').update(plaintext).digest('hex');
}

function auditPayload(auditLog: jest.Mock): Record<string, unknown> {
  return (
    auditLog.mock.calls as Array<[{ payload: Record<string, unknown> }]>
  )[0][0].payload;
}
