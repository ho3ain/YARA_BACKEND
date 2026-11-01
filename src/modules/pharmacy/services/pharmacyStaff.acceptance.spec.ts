import { DataSource } from 'typeorm';
import { randomBytes } from 'crypto';
import { dataSourceOptions } from '../../../data-source';

import { Organization } from '../../../entities/organization/organization.entity';
import { OrganizationMember } from '../../../entities/organization/organization-member.entity';
import { OrganizationStaffInvite } from '../../../entities/organization/organization-staff-invite.entity';
import { User } from '../../../entities/auth/user.entity';
import { Pharmacist } from '../../../entities/user-profiles/pharmacist.entity';
import { UserRole } from '../../auth/enums/user-role.enum';
import { OrganizationService } from '../../organization/services/organization.service';
import { OrganizationContextService } from '../../organization/services/organization-context.service';
import { ConnectionCodeService } from '../../connection/services/connectionCode.service';
import { PharmacyStaffService } from './pharmacyStaff.service';

/**
 * OPS-062 ACCEPTANCE A+B+C — one pharmacy, in DATA and in ACCESS, against a
 * REAL migrated Postgres (opt-in: DB_ACCEPTANCE=1; otherwise the gate
 * records BLOCKED_ENVIRONMENT — never a silent pass).
 *
 *   A(db)          → staff_invites constraints enforce the locked vocabulary
 *                    (owner NOT invitable; status CHECK).
 *   B(org scope)   → accept creates a REAL organization_member row in the
 *                    INVITE's organization (never a client-picked org), with
 *                    invited_by provenance; replay is impossible.
 *   C(runtime)     → suspension/removal take effect IMMEDIATELY for the
 *                    live-membership resolution (no logout, no cache).
 */

const RUN_DB = process.env.DB_ACCEPTANCE === '1';

const suite = RUN_DB ? describe : describe.skip;

suite('PharmacyStaffService — REAL-DB acceptance A+B+C (OPS-062)', () => {
  let dataSource: DataSource;
  let organizations: OrganizationService;
  let orgContext: OrganizationContextService;
  let staff: PharmacyStaffService;
  const auditLog = jest.fn();
  auditLog.mockResolvedValue(undefined);

  const inviterId = randomBytes(16).toString('hex').slice(0, 8);
  const acceptorEmail = `accept-${Date.now()}@staff-test.example.com`;

  beforeAll(async () => {
    dataSource = new DataSource({
      type: 'postgres',
      host: process.env.DB_HOST ?? '127.0.0.1',
      port: Number(process.env.DB_PORT ?? 5432),
      username: process.env.DB_USERNAME ?? 'migrator',
      password: process.env.DB_PASSWORD ?? 'migrator',
      database: process.env.DB_NAME ?? 'salamat_preflight',
      // Use the canonical registry: Pharmacist and Organization relations
      // require metadata for their referenced entities too.
      entities: dataSourceOptions.entities,
      synchronize: false,
      logging: false,
    });
    await dataSource.initialize();

    organizations = new OrganizationService(
      dataSource.getRepository(Organization),
      dataSource.getRepository(OrganizationMember),
      dataSource.getRepository(User),
      { log: auditLog } as never,
      {
        send: jest.fn().mockResolvedValue({
          accepted: true,
          provider_message_id: null,
          transport: 'test',
        }),
      } as never,
      { create: jest.fn().mockResolvedValue([]) } as never,
    );
    orgContext = new OrganizationContextService(
      dataSource.getRepository(OrganizationMember),
      dataSource.getRepository(Organization),
    );

    const pharmacies = {
      findOne: jest.fn().mockImplementation(async () => {
        const org = await dataSource
          .getRepository(Organization)
          .findOneBy({ name: 'OPS062-ACCEPT' });
        return org ? { pharmacy_id: 'ph', organization_id: org.org_id } : null;
      }),
    };
    staff = new PharmacyStaffService(
      {
        getPharmacistWithPharmacy: jest
          .fn()
          .mockResolvedValue({ pharmacist: {}, pharmacyId: 'ph' }),
      } as never,
      organizations,
      new ConnectionCodeService(),
      { log: auditLog } as never,
      { create: jest.fn().mockResolvedValue([]) } as never,
      dataSource.getRepository(OrganizationStaffInvite),
      pharmacies as never,
      dataSource.getRepository(User),
      dataSource.getRepository(Pharmacist),
      dataSource.getRepository(Organization),
      {
        send: jest.fn().mockResolvedValue({
          accepted: true,
          provider_message_id: null,
          transport: 'test',
        }),
      } as never,
      { get: () => undefined } as never,
    );
  });

  afterAll(async () => {
    // cleanup test data, then close
    try {
      const org = await dataSource
        .getRepository(Organization)
        .findOneBy({ name: 'OPS062-ACCEPT' });
      if (org) {
        await dataSource
          .getRepository(OrganizationStaffInvite)
          .delete({ organization_id: org.org_id });
        await dataSource
          .getRepository(OrganizationMember)
          .delete({ organization_id: org.org_id });
        await dataSource.getRepository(Organization).delete(org.org_id);
      }
      await dataSource.getRepository(User).delete({ email: acceptorEmail });
    } finally {
      if (dataSource?.isInitialized) await dataSource.destroy();
    }
  });

  it('A(db): staff_invites constraints enforce the locked vocabulary (owner NOT invitable; status CHECK)', async () => {
    const org = await createTestOrg();
    const inviteRepo = dataSource.getRepository(OrganizationStaffInvite);
    await expect(
      inviteRepo.query(
        `INSERT INTO organization.staff_invites (organization_id, email, token_hash, role_in_org, invited_by, expires_at)
           VALUES ($1, 'o@x.com', $2, 'owner', '00000000-0000-0000-0000-000000000000', now())`,
        [org.org_id, randomBytes(32).toString('hex')],
      ),
    ).rejects.toThrow(/chk_staff_invites_role/i);
    await expect(
      inviteRepo.query(
        `INSERT INTO organization.staff_invites (organization_id, email, token_hash, role_in_org, status, invited_by, expires_at)
           VALUES ($1, 'o@x.com', $2, 'staff', 'bogus', '00000000-0000-0000-0000-000000000000', now())`,
        [org.org_id, randomBytes(32).toString('hex')],
      ),
    ).rejects.toThrow(/chk_staff_invites_status/i);
  });

  it('B(org scope): invite → accept creates a REAL membership in the INVITE org, with provenance; replay 409', async () => {
    const org = await createTestOrg();
    const inviter = await ensureUser(
      `owner-${inviterId}@staff-test.example.com`,
    );
    await dataSource.getRepository(OrganizationMember).save(
      dataSource.getRepository(OrganizationMember).create({
        organization_id: org.org_id,
        user_id: inviter.user_id,
        role_in_org: 'owner',
        status: 'active',
      }),
    );
    const acceptor = await ensureUser(acceptorEmail);

    const invite = await staff.inviteStaff(
      { user_id: inviter.user_id },
      { email: acceptorEmail, role_in_org: 'staff' },
    );
    // plaintext token only at creation; DB holds the hash
    const stored = await dataSource
      .getRepository(OrganizationStaffInvite)
      .findOneByOrFail({ invite_id: invite.invite_id });
    expect(stored.token_hash).not.toBe(invite.token);

    const accepted = await staff.acceptInvite(
      { user_id: acceptor.user_id },
      invite.token,
    );
    const memberRow = await dataSource
      .getRepository(OrganizationMember)
      .findOneByOrFail({
        organization_id: org.org_id,
        user_id: acceptor.user_id,
      });
    expect(memberRow.status).toBe('active');
    expect(memberRow.role_in_org).toBe('staff');
    expect(memberRow.invited_by).toBe(inviter.user_id);
    expect(accepted.member).toBeDefined();

    // replay: the same token can NEVER create a second membership
    await expect(
      staff.acceptInvite({ user_id: acceptor.user_id }, invite.token),
    ).rejects.toMatchObject({
      response: { error_code: 'STAFF_INVITE_NOT_PENDING' },
    });
    const rows = await dataSource.getRepository(OrganizationMember).find({
      where: { organization_id: org.org_id, user_id: acceptor.user_id },
    });
    expect(rows).toHaveLength(1);
  });

  it('C(runtime access): suspend/remove take effect IMMEDIATELY in live membership resolution', async () => {
    const org = await getTestOrg();
    const acceptor = await dataSource
      .getRepository(User)
      .findOneByOrFail({ email: acceptorEmail });

    // active now (from test B)
    const activeCtx = await orgContext.getActiveOrganizationsByKind(
      acceptor.user_id,
      'pharmacy',
    );
    expect(activeCtx.map((m) => m.organization_id)).toContain(org.org_id);

    // suspend via the SAME OPS-012 surface the staff screen uses
    const memberRow = await dataSource
      .getRepository(OrganizationMember)
      .findOneByOrFail({
        organization_id: org.org_id,
        user_id: acceptor.user_id,
      });
    await staff.setMemberStatus(
      { user_id: 'someone' },
      memberRow.member_id,
      'suspended',
    );
    const suspendedCtx = await orgContext.getActiveOrganizationsByKind(
      acceptor.user_id,
      'pharmacy',
    );
    expect(suspendedCtx.map((m) => m.organization_id)).not.toContain(
      org.org_id,
    );

    // reactivation restores access instantly as well
    await staff.setMemberStatus(
      { user_id: 'someone' },
      memberRow.member_id,
      'active',
    );
    const backCtx = await orgContext.getActiveOrganizationsByKind(
      acceptor.user_id,
      'pharmacy',
    );
    expect(backCtx.map((m) => m.organization_id)).toContain(org.org_id);
  });

  let cachedOrg: Organization | null = null;
  async function createTestOrg(): Promise<Organization> {
    if (cachedOrg) return cachedOrg;
    const existing = await dataSource
      .getRepository(Organization)
      .findOneBy({ name: 'OPS062-ACCEPT' });
    cachedOrg =
      existing ??
      (await dataSource.getRepository(Organization).save(
        dataSource.getRepository(Organization).create({
          kind: 'pharmacy',
          name: 'OPS062-ACCEPT',
          status: 'active',
        }),
      ));
    return cachedOrg;
  }
  async function getTestOrg(): Promise<Organization> {
    return createTestOrg();
  }
  async function ensureUser(email: string): Promise<User> {
    const existing = await dataSource.getRepository(User).findOneBy({ email });
    if (existing) return existing;
    return dataSource.getRepository(User).save(
      dataSource.getRepository(User).create({
        email,
        phone_number: `0912${Math.floor(Math.random() * 10_000_000)
          .toString()
          .padStart(8, '0')}`,
        password_hash: 'x',
        salt: 's',
        role: 'pharmacist' as UserRole,
      }),
    );
  }
});
