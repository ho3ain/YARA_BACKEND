import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request from 'supertest';
import type { Server } from 'node:http';
import * as bcrypt from 'bcrypt';

import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import {
  cleanupMutableTestUsers,
  verifyProviderCanonically,
} from './helpers/verified-provider.helper';

/**
 * OPS-111 — operations SECURITY matrix (P0 validation gate).
 *
 * A  unauthenticated        → 401 on every protected operations route
 * B  wrong role             → 403 PERMISSION_DENIED (the guard is the gate)
 * C  same role, other's obj → the EXISTING non-disclosure contract
 *                             (foreign customers get 404, never 403-with-leak)
 * D  other organization     → staff cross-org = 403 SUPPORT_CROSS_ORG + ONE
 *                             denial audit row; customer cross-org = 404
 * E  permission revoked     → live revocation (next request is denied)
 * F  PII                    → admin detail masks email/phone without
 *                             users.pii.read; reveal needs the grant
 * G  INTERNAL messages      → never visible to the customer via the API
 *                             while the row provably exists (DB-verified)
 * H  L3 health              → the admin surface requires access_reason
 *                             (400 MISSING_ACCESS_REASON); no shipped route
 *                             grants L3 (grep-verified, see the report)
 *
 * Real PostgreSQL + Redis, real HTTP path, marker-scoped cleanup, no skips.
 */
const DB_READY = Boolean(process.env.DB_HOST && process.env.DB_NAME);
const describeDb = DB_READY ? describe : describe.skip;

if (!DB_READY) {
  console.warn(
    'BLOCKED_ENVIRONMENT: operations-security e2e did not run — DB_HOST/DB_NAME are not set.',
  );
}

const PASSWORD = 'Ops111!security-pass';

const SUPPORT_ORG_ID = 'b3a1d0c5-4e2f-4a97-8b6d-1c0f2e3a4b5c';
if (!process.env.SUPPORT_ORG_ID) process.env.SUPPORT_ORG_ID = SUPPORT_ORG_ID;

type Method = 'get' | 'post' | 'patch' | 'delete';

describeDb('OPS-111 operations security matrix', () => {
  let app: INestApplication;
  let db: DataSource;
  let seq = 0;
  const RUN = `OPS111${Date.now().toString(36)}`;
  const sql = (text: string, params?: unknown[]) =>
    db.query(text, params as never[]);

  type Actor = { token: string; user_id: string; email: string; role: string };

  const created = {
    users: [] as string[],
    tickets: [] as string[],
    categories: [] as string[],
    messages: [] as string[],
    orgs: [] as string[],
  };

  let customerA: Actor;
  let customerB: Actor;
  let agentA: Actor;
  let agentCrossOrg: Actor;
  let supportReader: Actor; // users.read WITHOUT users.pii.read
  let categoryA: string;

  const get = (token: string, url: string): request.Test =>
    request(app.getHttpServer() as Server)
      .get(url)
      .set('Authorization', `Bearer ${token}`);

  /** token = null sends the request with NO Authorization header at all. */
  const send = (
    token: string | null,
    method: Method,
    url: string,
    body?: string | object,
    headers?: Record<string, string>,
  ): request.Test => {
    const base = request(app.getHttpServer() as Server);
    let r: request.Test;
    if (method === 'post') r = base.post(url);
    else if (method === 'patch') r = base.patch(url);
    else if (method === 'delete') r = base.delete(url);
    else r = base.get(url);
    if (token !== null) r = r.set('Authorization', `Bearer ${token}`);
    for (const [k, v] of Object.entries(headers ?? {})) r = r.set(k, v);
    return body === undefined ? r : r.send(body);
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
        forbidNonWhitelisted: false,
      }),
    );
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();
    db = app.get(DataSource);

    customerA = await seedUser('patient');
    customerB = await seedUser('patient');
    agentA = await seedUser('support');
    supportReader = await seedUser('support');

    await sql(
      `INSERT INTO organization.organization (org_id, kind, name, status)
       VALUES ($1, 'support_team', $2, 'active')
       ON CONFLICT (org_id) DO NOTHING`,
      [SUPPORT_ORG_ID, `${RUN}-support-team`],
    );
    await sql(
      `INSERT INTO organization.organization_member (organization_id, user_id, role_in_org, status)
       VALUES ($1, $2, 'agent', 'active')`,
      [SUPPORT_ORG_ID, agentA.user_id],
    );

    categoryA = (
      (await sql(
        `INSERT INTO communication.support_categories (slug, name_fa, enabled)
         VALUES ($1, $2, true) RETURNING id`,
        [`${RUN}-cat`.toLowerCase(), `${RUN} cat`],
      )) as Array<{ id: string }>
    )[0].id;
    created.categories.push(categoryA);
  }, 120_000);

  afterAll(async () => {
    try {
      if (created.tickets.length) {
        await sql(
          `DELETE FROM communication.support_ticket_events WHERE ticket_id = ANY($1)`,
          [created.tickets],
        );
        await sql(
          `DELETE FROM communication.chat_messages WHERE conversation_id = ANY($1)`,
          [created.tickets],
        );
        await sql(
          `DELETE FROM communication.conversation_participants WHERE conversation_id = ANY($1)`,
          [created.tickets],
        );
        await sql(
          `DELETE FROM communication.chat_conversations WHERE conversation_id = ANY($1)`,
          [created.tickets],
        );
      }
      if (created.categories.length) {
        await sql(
          `DELETE FROM communication.support_categories WHERE id = ANY($1)`,
          [created.categories],
        );
      }
      await sql(
        `DELETE FROM organization.organization_member WHERE user_id = ANY($1)`,
        [created.users],
      );
      await sql(
        `DELETE FROM pharmacy.pharmacies WHERE organization_id = ANY($1)`,
        [created.orgs],
      );
      await sql(
        `DELETE FROM user_profiles.pharmacists WHERE user_id = ANY($1)`,
        [created.users],
      );
      await sql(`DELETE FROM user_profiles.doctors WHERE user_id = ANY($1)`, [
        created.users,
      ]);
      await sql(
        `DELETE FROM organization.organization WHERE org_id = ANY($1) AND org_id <> $2`,
        [created.orgs, SUPPORT_ORG_ID],
      );
      await cleanupMutableTestUsers(db, created.users);
    } catch (error) {
      process.stderr.write(`[ops111 teardown] ${(error as Error).message}\n`);
    }
    await app.close();
  });

  async function seedUser(role: string): Promise<Actor> {
    seq += 1;
    const email = `${RUN.toLowerCase()}-${role}-${seq}@verify.local`;
    const salt = '12'.repeat(16);
    const user_id = (
      (await sql(
        `INSERT INTO auth.users (phone_number, email, password_hash, salt, role, status, onboarding_completed, preferred_language)
         VALUES ($1, $2, $3, $4, $5, 'active', true, 'en') RETURNING user_id`,
        [
          `+3297${String(Date.now()).slice(-8)}${String(seq).padStart(2, '0')}`,
          email,
          await bcrypt.hash(PASSWORD + salt, 4),
          salt,
          role,
        ],
      )) as Array<{ user_id: string }>
    )[0].user_id;
    created.users.push(user_id);
    const login = await request(app.getHttpServer() as Server)
      .post('/auth/login')
      .send({ email, password: PASSWORD });
    if (login.status !== 200)
      throw new Error(
        `login failed for ${email}: ${JSON.stringify(login.body)}`,
      );
    return {
      token: (login.body as { access_token: string }).access_token,
      user_id,
      email,
      role,
    };
  }

  async function createTicketAs(actor: Actor): Promise<string> {
    const category = (
      (await sql(
        `INSERT INTO communication.support_categories (slug, name_fa, enabled)
         VALUES ($1, $2, true) RETURNING id`,
        [`${RUN}-cat-${seq}-${Date.now()}`.toLowerCase(), `${RUN} probe cat`],
      )) as Array<{ id: string }>
    )[0].id;
    created.categories.push(category);
    const res = await request(app.getHttpServer() as Server)
      .post('/support/tickets')
      .set('Authorization', `Bearer ${actor.token}`)
      .set('Idempotency-Key', `${RUN}-${seq}-${Date.now()}`)
      .send({
        category_id: category,
        subject: `${RUN} security probe`,
        initial_message: `${RUN} body`,
      });
    if (res.status !== 201)
      throw new Error(`ticket create failed: ${JSON.stringify(res.body)}`);
    const id = (res.body as { conversation_id: string }).conversation_id;
    created.tickets.push(id);
    return id;
  }

  // =========================================================================
  it('SEC-A/SUPPORT. every protected support route is 401 without a token', async () => {
    const ticket = await createTicketAs(customerA);
    const routes: Array<[Method, string, (string | object)?]> = [
      ['get', `/support/tickets`],
      ['get', `/support/tickets/${ticket}`],
      ['post', `/support/tickets/${ticket}/messages`, { content: 'x' }],
      ['patch', `/support/tickets/${ticket}/status`, { status: 'OPEN' }],
      [
        'patch',
        `/support/tickets/${ticket}/assignee`,
        { assignee_id: agentA.user_id },
      ],
      ['patch', `/support/tickets/${ticket}/priority`, { priority: 'HIGH' }],
      ['patch', `/support/tickets/${ticket}/read`],
      [
        'get',
        `/support/tickets/${ticket}/customer-context?access_reason=ticket_id`,
      ],
    ];
    for (const [method, url, body] of routes) {
      const res = await send(null, method, url, body);
      expect(res.status).toBe(401);
    }
  });

  it('SEC-B/SUPPORT. wrong role: a patient on staff operations gets 403 PERMISSION_DENIED', async () => {
    const ticket = await createTicketAs(customerA);
    const attempts: Array<[Method, string, (string | object)?]> = [
      ['patch', `/support/tickets/${ticket}/status`, { status: 'OPEN' }],
      [
        'patch',
        `/support/tickets/${ticket}/assignee`,
        { assignee_id: agentA.user_id },
      ],
      ['patch', `/support/tickets/${ticket}/priority`, { priority: 'HIGH' }],
      [
        'patch',
        `/support/tickets/${ticket}/category`,
        { category_id: categoryA },
      ],
      [
        'get',
        `/support/tickets/${ticket}/customer-context?access_reason=ticket_id`,
      ],
    ];
    for (const [method, url, body] of attempts) {
      const res = await send(customerB.token, method, url, body);
      expect(res.status).toBe(403);
      expect((res.body as { code?: string }).code).toBe('PERMISSION_DENIED');
    }
  });

  it('SEC-C/SUPPORT. same role, another customer’s object → the non-disclosing 404 contract', async () => {
    const ticket = await createTicketAs(customerA);
    const detail = await get(customerB.token, `/support/tickets/${ticket}`);
    expect(detail.status).toBe(404);
    const messages = await get(
      customerB.token,
      `/support/tickets/${ticket}/messages`,
    );
    expect(messages.status).toBe(404);
    const reply = await request(app.getHttpServer() as Server)
      .post(`/support/tickets/${ticket}/messages`)
      .set('Authorization', `Bearer ${customerB.token}`)
      .set('Idempotency-Key', `${RUN}-idor-${ticket.slice(0, 8)}`)
      .send({ content: 'IDOR probe' });
    expect(reply.status).toBe(404);
    // and the foreign ticket never appears in B's own list
    const list = await get(customerB.token, `/support/tickets`);
    expect(JSON.stringify(list.body)).not.toContain(ticket);
  });

  it('SEC-D/SUPPORT. cross-org staff → 403 SUPPORT_CROSS_ORG + exactly ONE denial audit row', async () => {
    const ticket = await createTicketAs(customerA);
    // a SECOND support-team org whose agent is staff — but of the WRONG org
    const orgB = (
      (await sql(
        `INSERT INTO organization.organization (kind, name, status)
         VALUES ('support_team', $1, 'active') RETURNING org_id`,
        [`${RUN}-other-support-org`],
      )) as Array<{ org_id: string }>
    )[0].org_id;
    created.orgs.push(orgB);
    agentCrossOrg = await seedUser('support');
    await sql(
      `INSERT INTO organization.organization_member (organization_id, user_id, role_in_org, status)
       VALUES ($1, $2, 'agent', 'active')`,
      [orgB, agentCrossOrg.user_id],
    );

    const before = (await sql(
      `SELECT COUNT(*)::int AS n FROM audit.medical_audit_log
       WHERE entity_id = $1 AND action = 'support.access_denied' AND result = 'denied'`,
      [ticket],
    )) as Array<{ n: number }>;

    const res = await send(
      agentCrossOrg.token,
      'patch',
      `/support/tickets/${ticket}/status`,
      {
        status: 'OPEN',
      },
    );
    expect(res.status).toBe(403);
    expect((res.body as { code?: string }).code).toBe('SUPPORT_CROSS_ORG');

    const after = (await sql(
      `SELECT id FROM audit.medical_audit_log
       WHERE entity_id = $1 AND action = 'support.access_denied' AND result = 'denied'
         AND payload->>'reason' = 'SUPPORT_CROSS_ORG'`,
      [ticket],
    )) as Array<{ id: string }>;
    expect(after.length).toBe(before[0].n + 1); // exactly ONE new denial row

    // the staff path LEAKS NOTHING ELSE: the cross-org agent cannot read it
    const read = await get(
      agentCrossOrg.token,
      `/support/tickets/${ticket}/messages`,
    );
    expect([403, 404]).toContain(read.status);
  });

  it('SEC-E/SUPPORT. revoking support.ticket.status denies the NEXT request (live), grant restores it', async () => {
    const ticket = await createTicketAs(customerA);
    const grant = async (on: boolean) => {
      if (on) {
        await sql(
          `INSERT INTO auth.role_permissions (role, permission_id)
           SELECT 'support', permission_id FROM auth.permissions WHERE code = 'support.ticket.status'
           ON CONFLICT DO NOTHING`,
        );
      } else {
        await sql(
          `DELETE FROM auth.role_permissions
           WHERE role = 'support' AND permission_id IN
             (SELECT permission_id FROM auth.permissions WHERE code = 'support.ticket.status')`,
        );
      }
    };
    await grant(false);
    try {
      const denied = await send(
        agentA.token,
        'patch',
        `/support/tickets/${ticket}/status`,
        {
          status: 'OPEN',
        },
      );
      expect(denied.status).toBe(403);
      expect((denied.body as { code?: string }).code).toBe('PERMISSION_DENIED');
    } finally {
      await grant(true); // restore the seeded registry state
    }
    const restored = await send(
      agentA.token,
      'patch',
      `/support/tickets/${ticket}/status`,
      {
        status: 'OPEN',
      },
    );
    expect(restored.status).toBe(200);
  });

  it('SEC-F/PII. admin detail masks email+phone without users.pii.read; the grant unmasks (audited reveal)', async () => {
    // an admin-grade actor: users.read granted, users.pii.read NOT granted
    await sql(
      `INSERT INTO auth.role_permissions (role, permission_id)
       SELECT 'support', permission_id FROM auth.permissions WHERE code = 'users.read'
       ON CONFLICT DO NOTHING`,
    );
    const masked = await get(
      supportReader.token,
      `/admin/users/${customerA.user_id}`,
    );
    expect(masked.status).toBe(200);
    const maskedBody = JSON.stringify(masked.body);
    expect(maskedBody).not.toContain(customerA.email);
    expect(maskedBody).toContain('***');

    await sql(
      `INSERT INTO auth.role_permissions (role, permission_id)
       SELECT 'support', permission_id FROM auth.permissions WHERE code = 'users.pii.read'
       ON CONFLICT DO NOTHING`,
    );
    try {
      const revealed = await get(
        supportReader.token,
        `/admin/users/${customerA.user_id}`,
      );
      expect(revealed.status).toBe(200);
      expect(JSON.stringify(revealed.body)).toContain(customerA.email);
    } finally {
      await sql(
        `DELETE FROM auth.role_permissions
         WHERE role = 'support' AND permission_id IN
           (SELECT permission_id FROM auth.permissions WHERE code IN ('users.pii.read','users.read'))`,
      );
    }
  });

  it('SEC-G/INTERNAL. the INTERNAL note exists in the DB but NEVER reaches the customer via the API', async () => {
    const ticket = await createTicketAs(customerA);
    // agent takes the ticket and posts an INTERNAL note
    await send(agentA.token, 'patch', `/support/tickets/${ticket}/status`, {
      status: 'OPEN',
    });
    const internal = await request(app.getHttpServer() as Server)
      .post(`/support/tickets/${ticket}/messages`)
      .set('Authorization', `Bearer ${agentA.token}`)
      .set('Idempotency-Key', `${RUN}-internal-${ticket.slice(0, 8)}`)
      .send({ content: `${RUN} INTERNAL secret note`, visibility: 'INTERNAL' });
    expect(internal.status).toBe(201);
    const internalId = (internal.body as { message_id: string }).message_id;

    // DB truth: the row exists with visibility INTERNAL
    const row = (
      (await sql(
        `SELECT visibility FROM communication.chat_messages WHERE message_id = $1`,
        [internalId],
      )) as Array<{ visibility: string }>
    )[0];
    expect(row.visibility).toBe('INTERNAL');

    // API truth: the customer's message list does NOT contain it
    const list = await get(
      customerA.token,
      `/support/tickets/${ticket}/messages`,
    );
    expect(list.status).toBe(200);
    const body = JSON.stringify(list.body);
    expect(body).not.toContain(`${RUN} INTERNAL secret note`);
    expect(body).not.toContain(internalId);
    // the customer's own reply still works (context preserved)
    const reply = await request(app.getHttpServer() as Server)
      .post(`/support/tickets/${ticket}/messages`)
      .set('Authorization', `Bearer ${customerA.token}`)
      .set('Idempotency-Key', `${RUN}-reply-${ticket.slice(0, 8)}`)
      .send({ content: `${RUN} customer reply` });
    expect(reply.status).toBe(201);
    created.messages.push(internalId);
  });

  it('SEC-H/HEALTH. L2+ health view: missing access_reason → 400; without users.health.read → 403', async () => {
    const admin = await seedUser('admin');
    const noReason = await get(
      admin.token,
      `/admin/users/${customerA.user_id}/health`,
    );
    expect(noReason.status).toBe(400);
    expect((noReason.body as { code?: string }).code).toBe(
      'MISSING_ACCESS_REASON',
    );
    const denied = await get(
      customerB.token,
      `/admin/users/${customerA.user_id}/health?access_reason=probe`,
    );
    expect(denied.status).toBe(403);
    expect((denied.body as { code?: string }).code).toBe('PERMISSION_DENIED');
    // L3: NO shipped route grants L3 (grep evidence in the report); the policy
    // unit specs pin the default-deny. Here we prove the surface is L2-max.
  });

  // =========================================================================
  it('SEC-A/B/PHARMACY. pharmacy routes are 401 anonymous and 403 for a patient', async () => {
    const routes: Array<[Method, string]> = [
      ['get', '/pharmacy/customers'],
      ['get', '/pharmacy/staff'],
      ['post', '/pharmacy/staff/invite'],
      ['get', '/pharmacy/dashboard'],
    ];
    for (const [method, url] of routes) {
      const anon = await send(null, method, url, {});
      expect(anon.status).toBe(401);
      const patient = await send(customerA.token, method, url, {});
      expect(patient.status).toBe(403);
    }
  });

  it('SEC-E/PHARMACY. revoking pharmacy.customer.pii.read denies the next list (live); restore works', async () => {
    const pharmacist = await seedUser('pharmacist');
    const license = `LIC-${RUN}-${seq}`;
    // the FK chain the pharmacist context requires (profile → org → pharmacy)
    const pharmacist_id = (
      (await sql(
        `INSERT INTO user_profiles.pharmacists (user_id, first_name, last_name, license_number)
         VALUES ($1, 'Ops111', 'Ph', $2) RETURNING pharmacist_id`,
        [pharmacist.user_id, license],
      )) as Array<{ pharmacist_id: string }>
    )[0].pharmacist_id;
    await verifyProviderCanonically(app, db, {
      userId: pharmacist.user_id,
      token: pharmacist.token,
      providerType: 'pharmacist',
      firstName: 'Ops111',
      lastName: 'Ph',
      licenseNumber: license,
    });
    const org = (
      (await sql(
        `INSERT INTO organization.organization (kind, name, status)
         VALUES ('pharmacy', $1, 'active') RETURNING org_id`,
        [`${RUN}-ph-org`],
      )) as Array<{ org_id: string }>
    )[0].org_id;
    created.orgs.push(org);
    await sql(
      `INSERT INTO pharmacy.pharmacies (owner_pharmacist_id, organization_id, name, license_number, is_active)
       VALUES ($1, $2, $3, $4, true)`,
      [pharmacist_id, org, `${RUN} Sec Pharmacy`, `LIC-${RUN}-SEC`],
    );
    const grant = async (on: boolean) => {
      if (on) {
        await sql(
          `INSERT INTO auth.role_permissions (role, permission_id)
           SELECT 'pharmacist', permission_id FROM auth.permissions WHERE code = 'pharmacy.customer.pii.read'
           ON CONFLICT DO NOTHING`,
        );
      } else {
        await sql(
          `DELETE FROM auth.role_permissions
           WHERE role = 'pharmacist' AND permission_id IN
             (SELECT permission_id FROM auth.permissions WHERE code = 'pharmacy.customer.pii.read')`,
        );
      }
    };
    await grant(false);
    try {
      const denied = await get(pharmacist.token, '/pharmacy/customers');
      expect(denied.status).toBe(403);
      expect((denied.body as { code?: string }).code).toBe('PERMISSION_DENIED');
    } finally {
      await grant(true);
    }
    const restored = await get(pharmacist.token, '/pharmacy/customers');
    if (restored.status !== 200) {
      process.stderr.write(
        `[SEC-E PH restored] ${restored.status} ${JSON.stringify(restored.body)}\n`,
      );
    }
    expect(restored.status).toBe(200);
  });

  // =========================================================================
  it('SEC-A/C/DOCTOR. doctor routes are 401 anonymous; a foreign doctor gets the non-disclosing 403', async () => {
    const doctorA = await seedUser('doctor');
    const doctorLicense = `MD-${RUN}-${seq}`;
    await sql(
      `INSERT INTO user_profiles.doctors (user_id, first_name, last_name, license_number)
       VALUES ($1, 'Ops111', 'DoctorA', $2)`,
      [doctorA.user_id, doctorLicense],
    );
    await verifyProviderCanonically(app, db, {
      userId: doctorA.user_id,
      token: doctorA.token,
      providerType: 'doctor',
      firstName: 'Ops111',
      lastName: 'DoctorA',
      licenseNumber: doctorLicense,
    });
    const patientId = '00000000-0000-4000-8000-000000000000';
    const anonList = await request(app.getHttpServer() as Server).get(
      '/doctor/patients',
    );
    expect(anonList.status).toBe(401);
    const anonOverview = await request(app.getHttpServer() as Server).get(
      `/doctor/patients/${patientId}/overview`,
    );
    expect(anonOverview.status).toBe(401);
    // doctor A has NO connection to this arbitrary patient → canonical denial
    const overview = await get(
      doctorA.token,
      `/doctor/patients/${patientId}/overview`,
    );
    expect(overview.status).toBe(403);
    expect((overview.body as { code?: string }).code).toBe(
      'HEALTH_ACCESS_DENIED',
    );
  });

  // =========================================================================
  it('SEC-B/ADMIN. audit and verification admin surfaces deny actors without their permissions', async () => {
    const admin = await seedUser('admin');
    const okAudit = await get(admin.token, '/admin/audit?limit=1');
    expect(okAudit.status).toBe(200);
    const patientAudit = await get(customerA.token, '/admin/audit?limit=1');
    expect(patientAudit.status).toBe(403);
    expect((patientAudit.body as { code?: string }).code).toBe(
      'PERMISSION_DENIED',
    );

    // verification decision by a non-org.verify actor
    const approve = await send(
      customerA.token,
      'post',
      `/admin/verifications/doctor/00000000-0000-4000-8000-000000000001/approve`,
      { note: 'nope' },
    );
    expect(approve.status).toBe(403);
    const anonVerifications = await send(null, 'get', '/admin/verifications');
    expect(anonVerifications.status).toBe(401);
  });
});
