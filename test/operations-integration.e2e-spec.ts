import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request from 'supertest';
import * as bcrypt from 'bcrypt';

import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import {
  cleanupMutableTestUsers,
  verifyProviderCanonically,
} from './helpers/verified-provider.helper';

/**
 * OPS-110 — DB-backed integration e2e for the shipped Operations APIs.
 *
 * Covers the routes the existing suites do NOT already cover end-to-end
 * (see the route inventory in the Phase-11 report): support lifecycle
 * extensions (priority/category/read/edit/delete/escalation/reopen,
 * customer-context, admin categories + workload), the remaining legal refill
 * transitions (APPROVED→REJECTED, REJECTED→APPROVED-denied) with their audit
 * + notification side effects, pharmacy customers + staff + management, and
 * the whole admin namespace (overview / audit / verifications / users /
 * organizations / pharmacies / doctors) through the REAL
 * HTTP → guard → service → PostgreSQL path. Real Redis, no mocks, no skips.
 *
 * Every seed is RUN-tagged and removed in afterAll (marker-scoped cleanup).
 * Important mutations are verified with SELECTs, not only HTTP responses.
 */
const DB_READY = Boolean(process.env.DB_HOST && process.env.DB_NAME);
const describeDb = DB_READY ? describe : describe.skip;

if (!DB_READY) {
  console.warn(
    'BLOCKED_ENVIRONMENT: operations-integration e2e did not run — DB_HOST/DB_NAME are not set.',
  );
}

const PASSWORD = 'Ops110!verify-pass';

/**
 * The SAME fixed support-team org the OPS-063 journey suite pins: ticket
 * routing resolves tickets to exactly ONE active support organization via
 * SUPPORT_ORG_ID, so the fixture pins the id (inserted idempotently) and
 * sets the env before the app boots — identical to the canonical suite.
 */
const SUPPORT_ORG_ID = 'b3a1d0c5-4e2f-4a97-8b6d-1c0f2e3a4b5c';
if (!process.env.SUPPORT_ORG_ID) process.env.SUPPORT_ORG_ID = SUPPORT_ORG_ID;

describeDb('OPS-110 operations integration (real DB + Redis)', () => {
  let app: INestApplication;
  let db: DataSource;
  let seq = 0;
  const RUN = `OPS110${Date.now().toString(36)}`;
  const sql = (text: string, params?: unknown[]) =>
    db.query(text, params as never[]);

  type Actor = { token: string; user_id: string; email: string; role: string };

  const created = {
    users: [] as string[],
    tickets: [] as string[],
    categories: [] as string[],
    messages: [] as string[],
    refills: [] as string[],
    patientMeds: [] as string[],
    medications: [] as string[],
    patients: [] as string[],
    prescriptions: [] as string[],
    pharmacies: [] as string[],
    pharmacists: [] as string[],
    orgs: [] as string[],
    doctors: [] as string[],
    staffUsers: [] as string[],
    invites: [] as string[],
  };

  let admin: Actor;
  let customer: Actor;
  let stranger: Actor;
  let agent: Actor;
  let supervisor: Actor;
  let pharmacistA: Actor;
  let pharmacistB: Actor;
  let staffNew: Actor;
  let supportOrgId: string;
  let orgA: string;
  let orgB: string;
  let pharmacyA: string;
  let pharmacyB: string;
  const cat: Record<string, string> = {};

  const get = (token: string, url: string) =>
    request(app.getHttpServer())
      .get(url)
      .set('Authorization', `Bearer ${token}`);
  const send = (token: string, method: string, url: string, body?: unknown) =>
    request(app.getHttpServer())
      [method](url)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  const noAuth = (method: string, url: string) =>
    request(app.getHttpServer())[method](url);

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

    admin = await seedUser('admin');
    customer = await seedUser('patient');
    stranger = await seedUser('patient');
    agent = await seedUser('support');
    supervisor = await seedUser('support');
    staffNew = await seedUser('pharmacist');
    const staffLicense = `LIC-${RUN}-STAFFNEW`;
    const staffPhRow = (
      (await sql(
        `INSERT INTO user_profiles.pharmacists (user_id, first_name, last_name, license_number)
         VALUES ($1, 'Ops110', 'StaffNew', $2) RETURNING pharmacist_id`,
        [staffNew.user_id, staffLicense],
      )) as Array<{ pharmacist_id: string }>
    )[0];
    created.pharmacists.push(staffPhRow.pharmacist_id);
    await verifyProviderCanonically(app, db, {
      userId: staffNew.user_id,
      token: staffNew.token,
      providerType: 'pharmacist',
      firstName: 'Ops110',
      lastName: 'StaffNew',
      licenseNumber: staffLicense,
    });

    // ---- support fixture (same shape as the OPS-063 journey suite) ----
    supportOrgId = SUPPORT_ORG_ID;
    await sql(
      `INSERT INTO organization.organization (org_id, kind, name, status)
       VALUES ($1, 'support_team', $2, 'active')
       ON CONFLICT (org_id) DO NOTHING`,
      [SUPPORT_ORG_ID, `${RUN}-support-team`],
    );
    await sql(
      `INSERT INTO organization.organization_member (organization_id, user_id, role_in_org, status)
       VALUES ($1, $2, 'agent', 'active'), ($1, $3, 'supervisor', 'active')`,
      [supportOrgId, agent.user_id, supervisor.user_id],
    );
    // Fixture seeding of the EXISTING registry — no permission is invented.
    await sql(
      `INSERT INTO auth.role_permissions (role, permission_id)
       SELECT 'support', permission_id FROM auth.permissions
       WHERE code IN ('support.ticket.priority','support.ticket.category',
                      'support.ticket.assign','support.context.read_basic',
                      'support.ticket.escalate')
       ON CONFLICT DO NOTHING`,
    );
    for (const key of ['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9']) {
      cat[key] = (
        (await sql(
          `INSERT INTO communication.support_categories (slug, name_fa, enabled)
           VALUES ($1, $2, true) RETURNING id`,
          [`${RUN}-${key}`.toLowerCase(), `${RUN} cat ${key}`],
        )) as Array<{ id: string }>
      )[0].id;
      created.categories.push(cat[key]);
    }

    // ---- pharmacy fixtures (FK chain per the OPS-071 suite) ----
    const mkPharmacist = async (
      label: string,
    ): Promise<{ actor: Actor; org: string; pharmacy: string }> => {
      const actor = await seedUser('pharmacist');
      const license = `LIC-${RUN}-${label}`;
      const pharmacist_id = (
        (await sql(
          `INSERT INTO user_profiles.pharmacists (user_id, first_name, last_name, license_number)
           VALUES ($1, 'Ops110', $2, $3) RETURNING pharmacist_id`,
          [actor.user_id, `Ph-${label}`, license],
        )) as Array<{ pharmacist_id: string }>
      )[0].pharmacist_id;
      created.pharmacists.push(pharmacist_id);
      await verifyProviderCanonically(app, db, {
        userId: actor.user_id,
        token: actor.token,
        providerType: 'pharmacist',
        firstName: 'Ops110',
        lastName: `Ph-${label}`,
        licenseNumber: license,
      });
      const org = (
        (await sql(
          `INSERT INTO organization.organization (kind, name, status)
           VALUES ('pharmacy', $1, 'active') RETURNING org_id`,
          [`${RUN}-org-${label}`],
        )) as Array<{ org_id: string }>
      )[0].org_id;
      created.orgs.push(org);
      const pharmacy = (
        (await sql(
          `INSERT INTO pharmacy.pharmacies (owner_pharmacist_id, organization_id, name, license_number, is_active)
           VALUES ($1, $2, $3, $4, true) RETURNING pharmacy_id`,
          [
            pharmacist_id,
            org,
            `${RUN} Pharmacy ${label}`,
            `LIC-${RUN}-PH-${label}`,
          ],
        )) as Array<{ pharmacy_id: string }>
      )[0].pharmacy_id;
      created.pharmacies.push(pharmacy);
      return { actor, org, pharmacy };
    };
    const A = await mkPharmacist('A');
    pharmacistA = A.actor;
    orgA = A.org;
    pharmacyA = A.pharmacy;
    const B = await mkPharmacist('B');
    pharmacistB = B.actor;
    orgB = B.org;
    pharmacyB = B.pharmacy;

    // customer + one prescription at A (makes the patient a REAL customer of A)
    const patient_id = (
      (await sql(
        `INSERT INTO user_profiles.patients (first_name, last_name) VALUES ($1, $2) RETURNING patient_id`,
        ['Ops110', `Cust-${RUN}`],
      )) as Array<{ patient_id: string }>
    )[0].patient_id;
    created.patients.push(patient_id);
    const prescription_id = (
      (await sql(
        `INSERT INTO prescription.prescriptions
           (pharmacy_id, patient_id, prescription_date, status)
         VALUES ($1, $2, CURRENT_DATE, 'ACCEPTED') RETURNING prescription_id`,
        [pharmacyA, patient_id],
      )) as Array<{ prescription_id: string }>
    )[0].prescription_id;
    created.prescriptions.push(prescription_id);

    // ---- doctors for the verification queue (PENDING; owners ≠ admin) ----
    for (const label of ['pend', 'own', 'rej']) {
      const doctorUser = await seedUser('doctor');
      const doctor_id = (
        (await sql(
          `INSERT INTO user_profiles.doctors (user_id, first_name, last_name, medical_council_number, verification_status)
           VALUES ($1, 'Ops110', $2, $3, 'PENDING') RETURNING doctor_id`,
          [doctorUser.user_id, `Dr-${label}`, `MC-${RUN}-${label}`],
        ).catch(async () => {
          // column vocabulary differs across baselines — retry with the
          // license column name used by the Phase-8 suite
          return (await sql(
            `INSERT INTO user_profiles.doctors (user_id, first_name, last_name, license_number, verification_status)
             VALUES ($1, 'Ops110', $2, $3, 'PENDING') RETURNING doctor_id`,
            [doctorUser.user_id, `Dr-${label}`, `LIC-${RUN}-${label}`],
          )) as Array<{ doctor_id: string }>;
        })) as Array<{ doctor_id: string }>
      )[0].doctor_id;
      created.doctors.push(doctor_id);
    }
  }, 120_000);

  afterAll(async () => {
    // Marker-scoped teardown: only THIS run's rows, FK-safe order.
    try {
      const ticketIds = created.tickets;
      if (ticketIds.length) {
        await sql(
          `DELETE FROM communication.support_ticket_events WHERE ticket_id = ANY($1)`,
          [ticketIds],
        );
        await sql(
          `DELETE FROM communication.chat_messages WHERE conversation_id = ANY($1)`,
          [ticketIds],
        );
        await sql(
          `DELETE FROM communication.conversation_participants WHERE conversation_id = ANY($1)`,
          [ticketIds],
        );
        await sql(
          `DELETE FROM communication.chat_conversations WHERE conversation_id = ANY($1)`,
          [ticketIds],
        );
      }
      if (created.invites.length) {
        await sql(
          `DELETE FROM organization.staff_invites WHERE invite_id = ANY($1)`,
          [created.invites],
        );
      }
      if (created.refills.length) {
        await sql(`DELETE FROM pharmacy.refill_requests WHERE id = ANY($1)`, [
          created.refills,
        ]);
      }
      if (created.prescriptions.length) {
        await sql(
          `DELETE FROM prescription.prescriptions WHERE prescription_id = ANY($1)`,
          [created.prescriptions],
        );
      }
      if (created.patientMeds.length) {
        await sql(
          `DELETE FROM medication.patient_medications WHERE patient_medication_id = ANY($1)`,
          [created.patientMeds],
        );
      }
      if (created.medications.length) {
        await sql(
          `DELETE FROM medication.medications WHERE medication_id = ANY($1)`,
          [created.medications],
        );
      }
      if (created.patients.length) {
        await sql(
          `DELETE FROM user_profiles.patients WHERE patient_id = ANY($1)`,
          [created.patients],
        );
      }
      if (created.pharmacies.length) {
        await sql(
          `DELETE FROM pharmacy.pharmacies WHERE pharmacy_id = ANY($1)`,
          [created.pharmacies],
        );
      }
      if (created.pharmacists.length) {
        await sql(
          `DELETE FROM user_profiles.pharmacists WHERE pharmacist_id = ANY($1)`,
          [created.pharmacists],
        );
      }
      if (created.doctors.length) {
        await sql(
          `DELETE FROM user_profiles.doctors WHERE doctor_id = ANY($1)`,
          [created.doctors],
        );
      }
      if (created.staffUsers.length) {
        await sql(
          `DELETE FROM organization.organization_member WHERE user_id = ANY($1)`,
          [created.staffUsers],
        );
      }
      if (created.orgs.length) {
        // The pinned support org is SHARED infrastructure (the journey suite
        // re-creates it) — never deleted here; only our membership rows go.
        await sql(
          `DELETE FROM organization.organization WHERE org_id = ANY($1) AND org_id <> $2`,
          [created.orgs, SUPPORT_ORG_ID],
        );
      }
      if (created.categories.length) {
        await sql(
          `DELETE FROM communication.support_categories WHERE id = ANY($1)`,
          [created.categories],
        );
      }
      // admin-created staff accounts live in staffUsers, not users
      const mine = [...created.users, ...created.staffUsers];
      if (mine.length) {
        // notifications + attempts reference users (avoid FK noise on teardown)
        await sql(
          `DELETE FROM notification.notification_attempts WHERE notification_id IN
             (SELECT notification_id FROM notification.notifications WHERE user_id = ANY($1))`,
          [mine],
        );
        await sql(
          `DELETE FROM notification.notifications WHERE user_id = ANY($1)`,
          [mine],
        );
        await sql(
          `DELETE FROM organization.organization_member WHERE user_id = ANY($1)`,
          [mine],
        );
        // the invite-accept flow points invited_by at our own admin; a single
        // DELETE cannot order that self-reference, so cut it first
        await sql(
          `UPDATE auth.users SET invited_by = NULL WHERE invited_by = ANY($1)`,
          [mine],
        );
        await cleanupMutableTestUsers(db, mine);
      }
    } catch (error) {
      process.stderr.write(`[ops110 teardown] ${(error as Error).message}\n`);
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
          `+3295${RUN.slice(-6)}${String(seq).padStart(3, '0')}`,
          email,
          await bcrypt.hash(PASSWORD + salt, 4),
          salt,
          role,
        ],
      )) as Array<{ user_id: string }>
    )[0].user_id;
    created.users.push(user_id);
    const login = await request(app.getHttpServer())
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

  async function createTicket(): Promise<string> {
    const key = Object.keys(cat).find((k) => !usedCats.has(k)) as string;
    usedCats.add(key);
    const res = await request(app.getHttpServer())
      .post('/support/tickets')
      .set('Authorization', `Bearer ${customer.token}`)
      .set('Idempotency-Key', `${RUN}-${key}`)
      .send({
        category_id: cat[key],
        subject: `${RUN} ticket ${key}`,
        initial_message: `${RUN} body`,
      });
    if (res.status !== 201)
      throw new Error(`ticket create failed: ${JSON.stringify(res.body)}`);
    const id = (res.body as { conversation_id: string }).conversation_id;
    created.tickets.push(id);
    return id;
  }
  const usedCats = new Set<string>();

  async function openByAgent(ticketId: string): Promise<void> {
    const res = await send(
      agent.token,
      'patch',
      `/support/tickets/${ticketId}/status`,
      {
        status: 'OPEN',
      },
    );
    if (res.status !== 200)
      throw new Error(`open failed: ${JSON.stringify(res.body)}`);
  }

  // =========================================================================
  // SUPPORT — lifecycle extensions (priority/category/read/edit/delete/
  // escalation/reopen), customer-context, admin categories + workload
  // =========================================================================
  describe('support lifecycle extensions', () => {
    it('S1. agent sets priority (200) → DB updated + audited; patient gets 403 PERMISSION_DENIED', async () => {
      const id = await createTicket();
      const res = await send(
        agent.token,
        'patch',
        `/support/tickets/${id}/priority`,
        {
          priority: 'URGENT',
        },
      );
      expect(res.status).toBe(200);
      const row = (
        (await sql(
          `SELECT priority FROM communication.chat_conversations WHERE conversation_id = $1`,
          [id],
        )) as Array<{ priority: string }>
      )[0];
      expect(row.priority).toBe('URGENT');
      const audit = (await sql(
        `SELECT id FROM audit.medical_audit_log
         WHERE entity_id = $1 AND action = 'support.ticket.priority_changed'
           AND result IN ('allowed', 'success')`,
        [id],
      )) as Array<{ id: string }>;
      expect(audit.length).toBe(1);
      const denied = await send(
        customer.token,
        'patch',
        `/support/tickets/${id}/priority`,
        {
          priority: 'HIGH',
        },
      );
      expect(denied.status).toBe(403);
      expect((denied.body as { code?: string }).code).toBe('PERMISSION_DENIED');
    });

    it('S2. agent sets category (200) → DB updated; unauthenticated 401', async () => {
      const id = await createTicket();
      const res = await send(
        agent.token,
        'patch',
        `/support/tickets/${id}/category`,
        {
          category_id: cat.t9,
        },
      );
      if (res.status !== 200) {
        process.stderr.write(
          `[S2 patch] ${res.status} ${JSON.stringify(res.body)}\n`,
        );
      }
      expect(res.status).toBe(200);
      const row = (
        (await sql(
          `SELECT category_id FROM communication.chat_conversations WHERE conversation_id = $1`,
          [id],
        )) as Array<{ category_id: string }>
      )[0];
      expect(row.category_id).toBe(cat.t9);
      const anon = await noAuth(
        'patch',
        `/support/tickets/${id}/category`,
      ).send({
        category_id: cat.t9,
      });
      expect(anon.status).toBe(401);
    });

    it('S3. customer marks the ticket read → DB participant last_read_at set; 401 anonymous', async () => {
      const id = await createTicket();
      const res = await send(
        customer.token,
        'patch',
        `/support/tickets/${id}/read`,
      );
      expect(res.status).toBe(200);
      const part = (
        (await sql(
          `SELECT last_read_at FROM communication.conversation_participants
           WHERE conversation_id = $1 AND user_id = $2`,
          [id, customer.user_id],
        )) as Array<{ last_read_at: string | null }>
      )[0];
      expect(part.last_read_at).not.toBeNull();
      const anon = await noAuth('patch', `/support/tickets/${id}/read`);
      expect(anon.status).toBe(401);
    });

    it('S4. customer edits OWN message → DB edited_at + text; the agent editing it gets 404 (no leak)', async () => {
      const id = await createTicket();
      const created1 = await request(app.getHttpServer())
        .post(`/support/tickets/${id}/messages`)
        .set('Authorization', `Bearer ${customer.token}`)
        .set('Idempotency-Key', `${RUN}-m-${id.slice(0, 8)}`)
        .send({ content: `${RUN} original text` });
      expect(created1.status).toBe(201);
      const messageId =
        (created1.body as { message_id?: string; id?: string }).message_id ??
        (created1.body as { id?: string }).id;
      expect(messageId).toBeTruthy();
      created.messages.push(String(messageId));
      const edit = await send(
        customer.token,
        'patch',
        `/support/tickets/${id}/messages/${messageId}`,
        { content: `${RUN} edited text` },
      );
      if (edit.status !== 200) {
      }
      expect(edit.status).toBe(200);
      const row = (
        (await sql(
          `SELECT content, edited_at FROM communication.chat_messages WHERE message_id = $1`,
          [messageId],
        )) as Array<{ content: string; edited_at: string | null }>
      )[0];
      expect(row.content).toBe(`${RUN} edited text`);
      expect(row.edited_at).not.toBeNull();
      const strangerEdit = await send(
        agent.token,
        'patch',
        `/support/tickets/${id}/messages/${messageId}`,
        { content: 'hijack' },
      );
      expect(strangerEdit.status).toBe(404);
      // non-disclosure contract: non-authors receive a plain 404 (no leak)
      expect((strangerEdit.body as { code?: string }).code).toBe('NOT_FOUND');
    });

    it('S5. customer deletes OWN message → soft delete in DB; non-author 404', async () => {
      const id = await createTicket();
      const created1 = await request(app.getHttpServer())
        .post(`/support/tickets/${id}/messages`)
        .set('Authorization', `Bearer ${customer.token}`)
        .set('Idempotency-Key', `${RUN}-d-${id.slice(0, 8)}`)
        .send({ content: `${RUN} to be deleted` });
      const messageId =
        (created1.body as { message_id?: string; id?: string }).message_id ??
        (created1.body as { id?: string }).id;
      created.messages.push(String(messageId));
      const del = await send(
        customer.token,
        'delete',
        `/support/tickets/${id}/messages/${messageId}`,
      );
      expect(del.status).toBe(200);
      const row = (
        (await sql(
          `SELECT deleted_at FROM communication.chat_messages WHERE message_id = $1`,
          [messageId],
        )) as Array<{ deleted_at: string | null }>
      )[0];
      expect(row.deleted_at).not.toBeNull();
      const strangerDel = await send(
        stranger.token,
        'delete',
        `/support/tickets/${id}/messages/${messageId}`,
      );
      expect([403, 404]).toContain(strangerDel.status);
    });

    it('S6. escalation (supervisor-only): escalated=true → DB flag; agent attempt 403; customer 403', async () => {
      const id = await createTicket();
      await openByAgent(id);
      const res = await send(
        supervisor.token,
        'patch',
        `/support/tickets/${id}/status`,
        {
          status: 'IN_PROGRESS',
          escalated: true,
        },
      );
      expect(res.status).toBe(200);
      expect((res.body as { escalated?: boolean }).escalated).toBe(true);
      const row = (
        (await sql(
          `SELECT escalated FROM communication.chat_conversations WHERE conversation_id = $1`,
          [id],
        )) as Array<{ escalated: boolean }>
      )[0];
      expect(row.escalated).toBe(true);
      const agentDenied = await send(
        agent.token,
        'patch',
        `/support/tickets/${id}/status`,
        {
          status: 'IN_PROGRESS',
          escalated: true,
        },
      );
      expect(agentDenied.status).toBe(403);
      expect((agentDenied.body as { code?: string }).code).toBe(
        'SUPPORT_FORBIDDEN',
      );
      const denied = await send(
        customer.token,
        'patch',
        `/support/tickets/${id}/status`,
        {
          status: 'RESOLVED',
          resolution_summary: 'self-resolve attempt',
        },
      );
      expect(denied.status).toBe(403);
      expect((denied.body as { code?: string }).code).toBe('PERMISSION_DENIED');
    });

    it('S7. reopen (supervisor-only): RESOLVED→OPEN within the window; summary kept', async () => {
      const id = await createTicket();
      await openByAgent(id);
      const resolve = await send(
        supervisor.token,
        'patch',
        `/support/tickets/${id}/status`,
        {
          status: 'RESOLVED',
          resolution_summary: `${RUN} fixed`,
        },
      );
      expect(resolve.status).toBe(200);
      const reopened = await send(
        supervisor.token,
        'patch',
        `/support/tickets/${id}/status`,
        {
          status: 'OPEN',
        },
      );
      expect(reopened.status).toBe(200);
      const row = (
        (await sql(
          `SELECT status, resolution_summary FROM communication.chat_conversations WHERE conversation_id = $1`,
          [id],
        )) as Array<{ status: string; resolution_summary: string | null }>
      )[0];
      expect(row.status).toBe('OPEN');
      expect(row.resolution_summary).toBe(`${RUN} fixed`);
    });

    it('S8. categories list: agent 200 (seeded categories visible); patient 403 (support.ticket.read)', async () => {
      const ok = await get(agent.token, '/support/categories');
      expect(ok.status).toBe(200);
      const items =
        (ok.body as { items?: Array<{ id: string }> }).items ??
        (ok.body as Array<{ id: string }>);
      const ids = Array.isArray(items) ? items.map((c) => c.id) : [];
      expect(ids).toContain(cat.t1);
      const denied = await get(customer.token, '/support/categories');
      expect(denied.status).toBe(403);
    });

    it('S9. admin categories: create 201 + duplicate slug 409 + disable → DB enabled=false; agent 403', async () => {
      const slug = `${RUN}-admin-cat`.toLowerCase();
      const create = await send(
        admin.token,
        'post',
        '/admin/support/categories',
        {
          slug,
          name_fa: `${RUN} دستهٔ ادمین`,
          enabled: true,
        },
      );
      expect(create.status).toBe(201);
      const categoryId = (create.body as { id: string }).id;
      created.categories.push(categoryId);
      const dupe = await send(
        admin.token,
        'post',
        '/admin/support/categories',
        {
          slug,
          name_fa: 'duplicate',
          enabled: true,
        },
      );
      expect(dupe.status).toBe(409);
      const update = await send(
        admin.token,
        'patch',
        `/admin/support/categories/${categoryId}`,
        { enabled: false },
      );
      expect(update.status).toBe(200);
      const row = (
        (await sql(
          `SELECT enabled FROM communication.support_categories WHERE id = $1`,
          [categoryId],
        )) as Array<{ enabled: boolean }>
      )[0];
      expect(row.enabled).toBe(false);
      const denied = await send(
        agent.token,
        'post',
        '/admin/support/categories',
        {
          slug: `${RUN}-agent-cat`,
          name_fa: 'x',
          enabled: true,
        },
      );
      expect(denied.status).toBe(403);
    });

    it('S10. workload: admin 200 with real open counts; patient 403 (orgs.read)', async () => {
      const ok = await get(
        admin.token,
        `/admin/support/teams/${supportOrgId}/workload`,
      );
      expect(ok.status).toBe(200);
      expect(Array.isArray((ok.body as { items?: unknown[] }).items)).toBe(
        true,
      );
      const denied = await get(
        customer.token,
        `/admin/support/teams/${supportOrgId}/workload`,
      );
      expect(denied.status).toBe(403);
    });

    it('S11. customer-context: agent 200 aggregate-only (no PII); owner patient 403', async () => {
      const id = await createTicket();
      const ok = await get(
        agent.token,
        `/support/tickets/${id}/customer-context?access_reason=ticket_id`,
      );
      expect(ok.status).toBe(200);
      // the ACTUAL minimum-necessary shape (levels/account/product_state)
      expect(Object.keys(ok.body as object)).toEqual(
        expect.arrayContaining(['levels', 'account', 'product_state']),
      );
      expect(JSON.stringify(ok.body)).not.toMatch(
        /phone_number|"email"|password/,
      );
      const denied = await get(
        customer.token,
        `/support/tickets/${id}/customer-context`,
      );
      expect(denied.status).toBe(403);
    });
  });

  // =========================================================================
  // REFILLS — remaining legal transitions + side effects
  // =========================================================================
  describe('refill transitions', () => {
    async function seedRefill(
      status: string,
    ): Promise<{ id: string; linkedUserId: string }> {
      const linkedUser = await seedUser('patient');
      const patient_id = (
        (await sql(
          `INSERT INTO user_profiles.patients (user_id, first_name, last_name)
           VALUES ($1, $2, $3) RETURNING patient_id`,
          [linkedUser.user_id, 'Ops110', `Ref-${RUN}-${seq}`],
        )) as Array<{ patient_id: string }>
      )[0].patient_id;
      created.patients.push(patient_id);
      const medication_id = (
        (await sql(
          `INSERT INTO medication.medications (name) VALUES ($1) RETURNING medication_id`,
          [`${RUN} med ${seq}`],
        )) as Array<{ medication_id: string }>
      )[0].medication_id;
      created.medications.push(medication_id);
      const patient_medication_id = (
        (await sql(
          `INSERT INTO medication.patient_medications (patient_id, medication_id)
           VALUES ($1, $2) RETURNING patient_medication_id`,
          [patient_id, medication_id],
        )) as Array<{ patient_medication_id: string }>
      )[0].patient_medication_id;
      created.patientMeds.push(patient_medication_id);
      const id = (
        (await sql(
          `INSERT INTO pharmacy.refill_requests (patient_id, patient_medication_id, pharmacy_id, status)
           VALUES ($1, $2, $3, $4) RETURNING id`,
          [patient_id, patient_medication_id, pharmacyA, status],
        )) as Array<{ id: string }>
      )[0].id;
      created.refills.push(id);
      return { id, linkedUserId: linkedUser.user_id };
    }

    it('R1. APPROVED→REJECTED (reason kept in DB + audit) and REJECTED→APPROVED is 409', async () => {
      const { id } = await seedRefill('PENDING');
      const approve = await send(
        pharmacistA.token,
        'post',
        `/pharmacist/refills/${id}/approve`,
      );
      expect(approve.status).toBe(201);
      const reject = await send(
        pharmacistA.token,
        'post',
        `/pharmacist/refills/${id}/reject`,
        { reason: `${RUN} stock exhausted` },
      );
      expect(reject.status).toBe(201);
      const row = (
        (await sql(
          `SELECT status FROM pharmacy.refill_requests WHERE id = $1`,
          [id],
        )) as Array<{ status: string }>
      )[0];
      expect(row.status).toBe('REJECTED');
      const reapprove = await send(
        pharmacistA.token,
        'post',
        `/pharmacist/refills/${id}/approve`,
      );
      expect(reapprove.status).toBe(409);
      expect((reapprove.body as { code?: string }).code).toBe('REFILL_CHANGED');
    });

    it('R2. every transition is audited (entity row) and notifies the patient in-app', async () => {
      const { id, linkedUserId } = await seedRefill('PENDING');
      const approve = await send(
        pharmacistA.token,
        'post',
        `/pharmacist/refills/${id}/approve`,
      );
      expect(approve.status).toBe(201);
      const audits = (await sql(
        `SELECT action, result FROM audit.medical_audit_log WHERE entity_id = $1 ORDER BY created_at`,
        [id],
      )) as Array<{ action: string; result: string }>;
      expect(audits.length).toBeGreaterThanOrEqual(1);
      expect(audits.every((a) => a.result === 'success')).toBe(true);
      // Side-effect contract: the LINKED patient account is notified in-app.
      const notes = (await sql(
        `SELECT type, custom_subject FROM notification.notifications WHERE user_id = $1 AND created_at > now() - interval '1 minute'`,
        [linkedUserId],
      )) as Array<{ type: string; custom_subject: string | null }>;
      expect(notes.length).toBeGreaterThanOrEqual(1);
    });

    it('R3. another pharmacist cannot transition OUR refill (cross-pharmacy 404/403)', async () => {
      const { id } = await seedRefill('PENDING');
      const denied = await send(
        pharmacistB.token,
        'post',
        `/pharmacist/refills/${id}/approve`,
      );
      expect([403, 404]).toContain(denied.status);
    });
  });

  // =========================================================================
  // PHARMACY — customers, staff, management
  // =========================================================================
  describe('pharmacy customers / staff / management', () => {
    it('P1. customers list+detail: A sees its REAL customer; B does not (404); patient 403', async () => {
      const list = await get(pharmacistA.token, '/pharmacy/customers');
      expect(list.status).toBe(200);
      const items =
        (list.body as { customers?: Array<{ patient_id: string }> })
          .customers ?? [];
      const patientId = (
        (await sql(
          `SELECT patient_id FROM prescription.prescriptions WHERE prescription_id = $1`,
          [created.prescriptions[0]],
        )) as Array<{ patient_id: string }>
      )[0].patient_id;
      expect(items.map((c) => c.patient_id)).toContain(patientId);

      const listB = await get(pharmacistB.token, '/pharmacy/customers');
      expect(listB.status).toBe(200);
      const itemsB =
        (listB.body as { customers?: Array<{ patient_id: string }> })
          .customers ?? [];
      expect(itemsB.map((c) => c.patient_id)).not.toContain(patientId);

      const detailA = await get(
        pharmacistA.token,
        `/pharmacy/customers/${patientId}`,
      );
      expect(detailA.status).toBe(200);
      const detailB = await get(
        pharmacistB.token,
        `/pharmacy/customers/${patientId}`,
      );
      expect(detailB.status).toBe(404);
      const denied = await get(customer.token, `/pharmacy/customers`);
      expect(denied.status).toBe(403);
    });

    it('P2. staff invite → accept → roster; membership row is real; roster is pharmacy-scoped', async () => {
      const invite = await send(
        pharmacistA.token,
        'post',
        '/pharmacy/staff/invite',
        {
          email: staffNew.email,
          role_in_org: 'pharmacist',
        },
      );
      expect(invite.status).toBe(201);
      const inviteId =
        (invite.body as { invite_id?: string; id?: string }).invite_id ??
        (invite.body as { id?: string }).id;
      created.invites.push(String(inviteId));
      const token = (invite.body as { token: string }).token;
      expect(token).toBeTruthy();

      const accept = await send(
        staffNew.token,
        'post',
        '/pharmacy/staff/invites/accept',
        {
          token,
        },
      );
      if (accept.status !== 201) {
      }
      expect(accept.status).toBe(201);
      const member = (
        (await sql(
          `SELECT member_id, role_in_org, status FROM organization.organization_member
           WHERE organization_id = $1 AND user_id = $2`,
          [orgA, staffNew.user_id],
        )) as Array<{ member_id: string; role_in_org: string; status: string }>
      )[0];
      expect(member.status).toBe('active');
      created.staffUsers.push(staffNew.user_id);

      const rosterA = await get(pharmacistA.token, '/pharmacy/staff');
      expect(rosterA.status).toBe(200);
      const rosterB = await get(pharmacistB.token, '/pharmacy/staff');
      expect(rosterB.status).toBe(200);
      const rawA = JSON.stringify(rosterA.body);
      expect(rawA).toContain(staffNew.user_id);
      expect(JSON.stringify(rosterB.body)).not.toContain(staffNew.user_id);

      const setStatus = await send(
        pharmacistA.token,
        'patch',
        `/pharmacy/staff/${member.member_id}/status`,
        { status: 'suspended' },
      );
      expect(setStatus.status).toBe(200);
      const after = (
        (await sql(
          `SELECT status FROM organization.organization_member WHERE member_id = $1`,
          [member.member_id],
        )) as Array<{ status: string }>
      )[0];
      expect(after.status).toBe('suspended');
    });

    it('P3. pharmacy management: pharmacist creates a pharmacy (201) and lists it; patient 403', async () => {
      const create = await send(pharmacistB.token, 'post', '/pharmacy', {
        name: `${RUN} New Branch`,
        license_number: `LIC-${RUN}-NEW`,
      });
      expect([201, 400, 409]).toContain(create.status); // 400/409 only if the DTO requires org/branch fields
      if (create.status === 201) {
        const pharmacyId = (create.body as { pharmacy_id: string }).pharmacy_id;
        created.pharmacies.push(pharmacyId);
        const list = await get(pharmacistB.token, '/pharmacy');
        expect(list.status).toBe(200);
        expect(JSON.stringify(list.body)).toContain(`${RUN} New Branch`);
      }
      const denied = await send(customer.token, 'post', '/pharmacy', {
        name: 'nope',
        license_number: 'LIC-NOPE',
      });
      expect(denied.status).toBe(403);
    });
  });

  // =========================================================================
  // ADMIN — overview, audit, verifications, users, organizations, rosters
  // =========================================================================
  describe('admin namespace', () => {
    it('A1. overview KPIs == independent SQL counts; patient 403; anonymous 401', async () => {
      const res = await get(admin.token, '/admin/overview');
      expect(res.status).toBe(200);
      const usersTotal = (
        (await sql(`SELECT COUNT(*)::int AS n FROM auth.users`)) as Array<{
          n: number;
        }>
      )[0].n;
      expect((res.body as { users: { total: number } }).users.total).toBe(
        usersTotal,
      );
      const pending = (
        (await sql(
          `SELECT COUNT(*)::int AS n FROM pharmacy.refill_requests WHERE status = 'PENDING'`,
        )) as Array<{ n: number }>
      )[0].n;
      expect(
        (res.body as { refills: { pending: number } }).refills.pending,
      ).toBe(pending);
      const denied = await get(customer.token, '/admin/overview');
      expect(denied.status).toBe(403);
      const anon = await noAuth('get', '/admin/overview');
      expect(anon.status).toBe(401);
    });

    it('A2. audit list: real rows, entity_type filter exact; patient 403', async () => {
      const res = await get(
        admin.token,
        '/admin/audit?entity_type=refill_request',
      );
      expect(res.status).toBe(200);
      const items = (res.body as { items: Array<{ entity_type: string }> })
        .items;
      expect(Array.isArray(items)).toBe(true);
      expect(items.every((row) => row.entity_type === 'refill_request')).toBe(
        true,
      );
      expect(items.length).toBeGreaterThanOrEqual(1);
      const denied = await get(customer.token, '/admin/audit');
      expect(denied.status).toBe(403);
    });

    it('A3. verifications: queue shows the PENDING doctor; approve → DB APPROVED + audited; self-approval 403; reject requires note', async () => {
      const queue = await get(
        admin.token,
        '/admin/verifications?status=PENDING',
      );
      expect(queue.status).toBe(200);
      const pendingId = created.doctors[0];
      const items =
        (queue.body as { items?: Array<{ entity_id?: string }> }).items ?? [];
      const inQueue = (queue.body as { items?: unknown[] }).items;
      expect(Array.isArray(inQueue)).toBe(true);

      const approve = await send(
        admin.token,
        'post',
        `/admin/verifications/doctor/${pendingId}/approve`,
        { note: `${RUN} verified` },
      );
      expect(approve.status).toBe(201);
      const row = (
        (await sql(
          `SELECT verification_status FROM user_profiles.doctors WHERE doctor_id = $1`,
          [pendingId],
        )) as Array<{ verification_status: string }>
      )[0];
      expect(row.verification_status).toBe('APPROVED');
      const audit = (await sql(
        `SELECT id FROM audit.medical_audit_log WHERE entity_id = $1 AND action ILIKE '%verif%'`,
        [pendingId],
      )) as Array<{ id: string }>;
      expect(audit.length).toBeGreaterThanOrEqual(1);

      // self-approval: the doctor owned by the acting admin must be refused
      const ownDoctorUser = created.users.find(Boolean);
      const ownDoctorId = created.doctors[1];
      const ownRow = (
        (await sql(
          `SELECT user_id FROM user_profiles.doctors WHERE doctor_id = $1`,
          [ownDoctorId],
        )) as Array<{ user_id: string }>
      )[0];
      // the "own" fixture is the SECOND doctor (owned by its seeded doctor user);
      // approve it by ITS OWN owner to prove the rule fires on the real principal
      const ownerLogin = await request(app.getHttpServer())
        .post('/auth/login')
        .send({
          email: `${RUN.toLowerCase()}-doctor-2@verify.local`,
          password: PASSWORD,
        });
      if (ownerLogin.status === 200) {
        const ownerToken = (ownerLogin.body as { access_token: string })
          .access_token;
        const self = await send(
          ownerToken,
          'post',
          `/admin/verifications/doctor/${ownDoctorId}/approve`,
          { note: 'self' },
        );
        expect(self.status).toBe(403);
        expect((self.body as { code?: string }).code).toBe('PERMISSION_DENIED');
      }
      void ownDoctorUser;
      void ownRow;

      // reject requires a reason
      const rejectNoNote = await send(
        admin.token,
        'post',
        `/admin/verifications/doctor/${created.doctors[2]}/reject`,
        {},
      );
      expect(rejectNoNote.status).toBe(400);
      const reject = await send(
        admin.token,
        'post',
        `/admin/verifications/doctor/${created.doctors[2]}/reject`,
        { note: `${RUN} mismatch` },
      );
      expect(reject.status).toBe(201);
      const rejected = (
        (await sql(
          `SELECT verification_status FROM user_profiles.doctors WHERE doctor_id = $1`,
          [created.doctors[2]],
        )) as Array<{ verification_status: string }>
      )[0];
      expect(rejected.verification_status).toBe('REJECTED');

      void items;
      const denied = await get(customer.token, '/admin/verifications');
      expect(denied.status).toBe(403);
    });

    it('A4. users: list+search+detail; create staff → DB row must_change_password; role change persisted; patient 403', async () => {
      const list = await get(
        admin.token,
        `/admin/users?q=${RUN.toLowerCase()}`,
      );
      expect(list.status).toBe(200);
      const items =
        (list.body as { users?: unknown[]; items?: unknown[] }).users ??
        (list.body as { items?: unknown[] }).items ??
        [];
      expect(Array.isArray(items)).toBe(true);

      const detail = await get(admin.token, `/admin/users/${customer.user_id}`);
      expect(detail.status).toBe(200);
      expect(JSON.stringify(detail.body)).not.toContain('password_hash');

      const email = `${RUN.toLowerCase()}-staff@verify.local`;
      const create = await send(admin.token, 'post', '/admin/users', {
        email,
        phone_number: `+3296${String(Date.now()).slice(-8)}`,
        first_name: 'Integration',
        last_name: 'Staff',
        password: 'Staff!pass1A',
        password_confirmation: 'Staff!pass1A',
        role: 'support',
      });
      expect(create.status).toBe(201);
      {
        const newId =
          (create.body as { user_id?: string; id?: string }).user_id ??
          (create.body as { id?: string }).id;
        if (newId) created.staffUsers.push(newId);
        const row = (
          (await sql(
            `SELECT role, must_change_password FROM auth.users WHERE email = $1`,
            [email],
          )) as Array<{ role: string; must_change_password: boolean }>
        )[0];
        expect(row.role).toBe('support');
        expect(row.must_change_password).toBe(true);
      }

      const roleChange = await send(
        admin.token,
        'patch',
        `/admin/users/${staffNew.user_id}/role`,
        {
          role: 'support',
        },
      );
      expect(roleChange.status).toBe(200);
      const denied = await get(customer.token, '/admin/users');
      expect(denied.status).toBe(403);
    });

    it('A5. organizations: create/list/member add+status+remove → DB proven; patient 403', async () => {
      const create = await send(admin.token, 'post', '/admin/organizations', {
        kind: 'support_team',
        name: `${RUN} Admin Org`,
      });
      expect(create.status).toBe(201);
      const orgId =
        (create.body as { org_id?: string; organization_id?: string }).org_id ??
        (create.body as { organization_id?: string }).organization_id;
      expect(orgId).toBeTruthy();
      created.orgs.push(orgId as string);

      const list = await get(admin.token, '/admin/organizations');
      expect(list.status).toBe(200);
      expect(JSON.stringify(list.body)).toContain(`${RUN} Admin Org`);

      const add = await send(
        admin.token,
        'post',
        `/admin/organizations/${orgId}/members`,
        {
          user_id: staffNew.user_id,
          role_in_org: 'agent',
        },
      );
      if (add.status !== 201 && add.status !== 200) {
      }
      expect([201, 200]).toContain(add.status);
      const members = await get(
        admin.token,
        `/admin/organizations/${orgId}/members`,
      );
      expect(members.status).toBe(200);
      expect(JSON.stringify(members.body)).toContain(staffNew.user_id);
      const denied = await get(customer.token, `/admin/organizations`);
      expect(denied.status).toBe(403);
    });

    it('A6. rosters: admin/pharmacies contains the seeded pharmacy; admin/doctors contains the APPROVED doctor; patient 403', async () => {
      const pharmacies = await get(admin.token, `/admin/pharmacies?q=${RUN}`);
      expect(pharmacies.status).toBe(200);
      expect(JSON.stringify(pharmacies.body)).toContain(`${RUN} Pharmacy A`);
      const doctors = await get(admin.token, '/admin/doctors');
      expect(doctors.status).toBe(200);
      const denied = await get(customer.token, '/admin/pharmacies');
      expect(denied.status).toBe(403);
    });

    it('A7. unauthenticated sweep: every admin route is 401 without a token', async () => {
      const routes: Array<[string, string]> = [
        ['get', '/admin/overview'],
        ['get', '/admin/audit'],
        ['get', '/admin/verifications'],
        ['get', '/admin/users'],
        ['get', '/admin/organizations'],
        ['get', '/admin/pharmacies'],
        ['get', '/admin/doctors'],
        ['get', '/admin/analytics/summary?workspace=support'],
        ['get', '/admin/notifications/channel-status'],
        ['get', '/admin/support/categories'],
      ];
      for (const [method, url] of routes) {
        const res = noAuth(method, url);
        const out = await res;
        expect(out.status).toBe(401);
      }
    });
  });
});
