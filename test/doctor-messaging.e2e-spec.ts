import { INestApplication, ValidationPipe } from '@nestjs/common';
import type { Server as HttpServerType } from 'node:http';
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
 * OPS-082 gate — the doctor↔patient messaging matrix over REAL HTTP + rows.
 *
 * ONE conversation/message model (communication.chat_conversations /
 * chat_messages, type='doctor_patient') — no doctor_* model exists:
 *   1.  doctor opens thread with OWN connected patient (201 + patient notified)
 *   2.  NO connection ⇒ canonical 403 (non-connected patient / other doctor)
 *   3.  doctor message author_role=DOCTOR + idempotency exactly-once
 *   4.  INTERNAL visibility DENIED on doctor_patient threads (nothing hidden
 *       from the patient can be written) and NO INTERNAL row persists
 *   5.  patient reads the thread (never INTERNAL) + replies as CUSTOMER
 *   6.  SUPPORT staff canNOT read the thread (404) and it never appears in
 *       the staff inbox list
 *   7.  ADMIN has no inherited doctor capability (403 open / 404 read)
 *   8.  PHARMACIST + unrelated DOCTOR get the non-disclosing 404/403
 *   9.  connection REVOKED ⇒ next doctor read/send denied immediately
 *   10. SUSPENDED doctor rejected at the guard (401, Q5 Option A); the denial is audited at the guard boundary
 *
 * Run (requires PostgreSQL + Redis):
 *   DB_HOST=… DB_NAME=… DB_USERNAME=… DB_PASSWORD=… \
 *   npm run test:e2e -- test/doctor-messaging.e2e-spec.ts
 * Without a database the file reports BLOCKED_ENVIRONMENT and skips.
 */
const DB_READY = Boolean(process.env.DB_HOST && process.env.DB_NAME);
const describeDb = DB_READY ? describe : describe.skip;

if (!DB_READY) {
  console.warn(
    'BLOCKED_ENVIRONMENT: doctor-messaging e2e did not run — DB_HOST/DB_NAME are not set.',
  );
}

const PASSWORD = 'Verify!2026-pass';
const SALT = '13'.repeat(16);
const http = (app: INestApplication): HttpServerType => app.getHttpServer();

describeDb('OPS-082 doctor messaging matrix (real HTTP)', () => {
  let app: INestApplication;
  let db: DataSource;
  let seq = 0;
  const RUN = Date.now().toString(36);
  const sql = (text: string, params?: unknown[]) =>
    db.query(text, params as never[]);
  const asBody = (res: request.Response): Record<string, unknown> =>
    res.body as Record<string, unknown>;
  void 0;

  const created = {
    users: [] as string[],
    doctors: [] as string[],
    patients: [] as string[],
    connections: [] as string[],
    memberships: [] as string[],
    orgs: [] as string[],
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
  }, 120_000);

  afterAll(async () => {
    try {
      await sql(
        `DELETE FROM communication.chat_messages WHERE conversation_id IN
        (SELECT conversation_id FROM communication.chat_conversations WHERE opened_by = ANY($1))`,
        [created.patients],
      );
      await sql(
        `DELETE FROM communication.conversation_participants WHERE conversation_id IN
        (SELECT conversation_id FROM communication.chat_conversations WHERE opened_by = ANY($1))`,
        [created.patients],
      );
      await sql(
        `DELETE FROM communication.chat_conversations WHERE opened_by = ANY($1)`,
        [created.patients],
      );
      await sql(
        `DELETE FROM notification.notifications WHERE user_id = ANY($1)`,
        [created.users],
      );
      await sql(`DELETE FROM connections WHERE id = ANY($1)`, [
        created.connections,
      ]);
      await sql(
        `DELETE FROM user_profiles.patients WHERE patient_id = ANY($1)`,
        [created.patients],
      );
      await sql(`DELETE FROM user_profiles.doctors WHERE doctor_id = ANY($1)`, [
        created.doctors,
      ]);
      await sql(
        `DELETE FROM user_profiles.pharmacists WHERE user_id = ANY($1)`,
        [created.users],
      );
      await sql(
        `DELETE FROM organization.organization_member WHERE member_id = ANY($1)`,
        [created.memberships],
      );
      await sql(`DELETE FROM organization.organization WHERE org_id = ANY($1)`, [
        created.orgs,
      ]);
      await cleanupMutableTestUsers(db, created.users);
    } finally {
      await app.close();
    }
  });

  async function mkUser(
    role: 'doctor' | 'patient' | 'support' | 'admin' | 'pharmacist',
    label: string,
  ): Promise<{ token: string; user_id: string }> {
    seq += 1;
    // RUN-scoped: re-runs NEVER collide with leftovers of a timed-out run
    const email = `ops082-${RUN}-${role}-${label}-${seq}@verify-doctor.local`;
    const phone = `+3286${RUN.slice(-6)}${String(seq).padStart(3, '0')}`;
    const user_id = (
      (await sql(
        `INSERT INTO auth.users (phone_number, email, password_hash, salt, role, status, onboarding_completed, preferred_language)
         VALUES ($1, $2, $3, $4, $5, 'active', true, 'fa') RETURNING user_id`,
        [phone, email, await bcrypt.hash(PASSWORD + SALT, 4), SALT, role],
      )) as Array<{ user_id: string }>
    )[0].user_id;
    created.users.push(user_id);
    const login = await request(http(app))
      .post('/auth/login')
      .send({ email, password: PASSWORD });
    if (login.status !== 200)
      throw new Error(`login failed (${role}/${label})`);
    return {
      token: (asBody(login) as { access_token: string }).access_token,
      user_id,
    };
  }

  async function mkDoctor(label: string) {
    const d = await mkUser('doctor', label);
    const license = `MD-OPS082-${RUN}-${seq}`;
    const doctorRow = (await sql(
      `INSERT INTO user_profiles.doctors (user_id, first_name, last_name, license_number)
       VALUES ($1, 'Ops082', $2, $3) RETURNING doctor_id`,
      [d.user_id, `Dr-${label}-${seq}`, license],
    )) as Array<{ doctor_id: string }>;
    created.doctors.push(doctorRow[0].doctor_id);
    await verifyProviderCanonically(app, db, {
      userId: d.user_id,
      token: d.token,
      providerType: 'doctor',
      firstName: 'Ops082',
      lastName: `Dr-${label}-${seq}`,
      licenseNumber: license,
    });
    return d;
  }

  async function mkPatient(label: string) {
    const p = await mkUser('patient', label);
    const patient_id = (
      (await sql(
        `INSERT INTO user_profiles.patients (user_id, first_name, last_name)
         VALUES ($1, 'Ops082', $2) RETURNING patient_id`,
        [p.user_id, `P-${label}-${seq}`],
      )) as Array<{ patient_id: string }>
    )[0].patient_id;
    created.patients.push(patient_id);
    return { ...p, patient_id };
  }

  async function connect(
    doctorUserId: string,
    patientId: string,
  ): Promise<string> {
    const id = (
      (await sql(
        `INSERT INTO connections (requester_person_id, acceptor_account_id, acceptor_person_id, target_person_id, connection_type, permissions, status)
         VALUES ($1, $2, $2, $3, 'doctor', 'view_profile', 'active') RETURNING id`,
        [patientId, doctorUserId, patientId],
      )) as Array<{ id: string }>
    )[0].id;
    created.connections.push(id);
    return id;
  }

  /** a SUPPORT staff membership in a fresh support-team organization */
  async function mkSupportStaff(label: string) {
    const s = await mkUser('support', label);
    const org = (
      (await sql(
        `INSERT INTO organization.organization (kind, name, status) VALUES ('support_team', $1, 'active') RETURNING org_id`,
        [`Ops082Sup-${RUN}-${seq}`],
      )) as Array<{ org_id: string }>
    )[0].org_id;
    created.orgs.push(org);
    const m = (
      (await sql(
        `INSERT INTO organization.organization_member (organization_id, user_id, role_in_org, status, joined_at)
         VALUES ($2, $1, 'agent', 'active', now()) RETURNING member_id AS id`,
        [s.user_id, org],
      )) as Array<{ id: string }>
    )[0].id;
    created.memberships.push(m);
    return s;
  }

  const openThread = (
    token: string,
    patient_id: string,
    key: string,
    body: object = {},
  ) =>
    request(http(app))
      .post('/support/tickets/doctor-threads')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', key)
      .send({ patient_id, ...body });
  const getMessages = (token: string, conversationId: string) =>
    request(http(app))
      .get(`/support/tickets/${conversationId}/messages`)
      .set('Authorization', `Bearer ${token}`);
  const postMessage = (
    token: string,
    conversationId: string,
    key: string,
    body: Record<string, unknown>,
  ) =>
    request(http(app))
      .post(`/support/tickets/${conversationId}/messages`)
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', key)
      .send(body);
  const notificationsOf = async (userId: string, name: string) =>
    (
      (await sql(
        `SELECT n.notification_id FROM notification.notifications n
          JOIN notification.notification_templates t ON t.template_id = n.template_id
         WHERE n.user_id = $1 AND t.name = $2`,
        [userId, name],
      )) as Array<{ notification_id: string }>
    ).map((r) => r.notification_id);

  let D1: { token: string; user_id: string };
  let D2: { token: string; user_id: string };
  let P1: { token: string; user_id: string; patient_id: string };
  let P2: { token: string; user_id: string; patient_id: string };
  let SUP: { token: string; user_id: string };
  let ADM: { token: string; user_id: string };
  let PH: { token: string; user_id: string };

  beforeAll(async () => {
    D1 = await mkDoctor('D1');
    D2 = await mkDoctor('D2');
    P1 = await mkPatient('P1');
    P2 = await mkPatient('P2');
    SUP = await mkSupportStaff('SUP');
    ADM = await mkUser('admin', 'ADM');
    PH = await mkUser('pharmacist', 'PH');
    const phLicense = `PH-OPS082-${RUN}-${seq}`;
    await sql(
      `INSERT INTO user_profiles.pharmacists (user_id, first_name, last_name, license_number)
       VALUES ($1, 'Ops082', 'Pharm-PH', $2)`,
      [PH.user_id, phLicense],
    );
    await verifyProviderCanonically(app, db, {
      userId: PH.user_id,
      token: PH.token,
      providerType: 'pharmacist',
      firstName: 'Ops082',
      lastName: 'Pharm-PH',
      licenseNumber: phLicense,
    });
    await connect(D1.user_id, P1.patient_id);
  }, 120_000);

  it('1 — doctor opens a thread with an OWN connected patient; the patient is notified', async () => {
    const res = await openThread(D1.token, P1.patient_id, `ops082-open-${RUN}`);
    expect(res.status).toBe(201);
    expect(asBody(res).type).toBe('doctor_patient');
    expect(asBody(res).status).toBe('OPEN');

    // re-open ⇒ the SAME thread (one active thread per doctor+patient)
    const again = await openThread(
      D1.token,
      P1.patient_id,
      `ops082-open2-${RUN}`,
    );
    expect(again.status).toBe(201);
    expect(asBody(again).conversation_id).toBe(asBody(res).conversation_id);

    const notified = await notificationsOf(P1.user_id, 'doctor.thread.created');
    expect(notified.length).toBe(1);
  });

  it('2 — NO active connection ⇒ canonical non-disclosing 403 (both probes)', async () => {
    const foreign = await openThread(
      D1.token,
      P2.patient_id,
      `ops082-fp-${RUN}`,
    );
    expect(foreign.status).toBe(403);
    expect(asBody(foreign).code).toBe('DOCTOR_CONNECTION_REQUIRED');

    const otherDoctor = await openThread(
      D2.token,
      P1.patient_id,
      `ops082-fd-${RUN}`,
    );
    expect(otherDoctor.status).toBe(403);
    expect(asBody(otherDoctor).code).toBe('DOCTOR_CONNECTION_REQUIRED');
  });

  it('3 — doctor message: author_role=DOCTOR, idempotency exactly-once, 409 on conflict', async () => {
    const thread = asBody(
      await openThread(D1.token, P1.patient_id, `ops082-open-${RUN}`),
    );
    const conversationId = thread.conversation_id as string;

    const key = `ops082-msg-${RUN}`;
    const first = await postMessage(D1.token, conversationId, key, {
      content: 'سلام، وضعیت داروها را گزارش کنید.',
    });
    expect(first.status).toBe(201);
    expect(asBody(first).author_role).toBe('DOCTOR');
    expect(asBody(first).visibility).toBe('CUSTOMER');

    const replay = await postMessage(D1.token, conversationId, key, {
      content: 'سلام، وضعیت داروها را گزارش کنید.',
    });
    expect(replay.status).toBe(201);
    expect(asBody(replay).message_id).toBe(asBody(first).message_id);

    const count = (
      (await sql(
        `SELECT COUNT(*)::int AS c FROM communication.chat_messages WHERE conversation_id = $1`,
        [conversationId],
      )) as Array<{ c: number }>
    )[0].c;
    expect(count).toBe(1); // NO duplicate row

    const conflict = await postMessage(D1.token, conversationId, key, {
      content: 'متن متفاوت با همان کلید',
    });
    expect(conflict.status).toBe(409);
  });

  it('4 — INTERNAL is structurally impossible on a doctor_patient thread', async () => {
    const thread = asBody(
      await openThread(D1.token, P1.patient_id, `ops082-open-${RUN}`),
    );
    const conversationId = thread.conversation_id as string;

    const res = await postMessage(
      D1.token,
      conversationId,
      `ops082-int-${RUN}`,
      {
        content: 'یادداشت داخلی؟',
        visibility: 'INTERNAL',
      },
    );
    expect(res.status).toBe(403);
    expect(asBody(res).code).toBe('DOCTOR_CONVERSATION_INTERNAL_FORBIDDEN');

    const internalRows = (
      (await sql(
        `SELECT COUNT(*)::int AS c FROM communication.chat_messages WHERE conversation_id = $1 AND visibility = 'INTERNAL'`,
        [conversationId],
      )) as Array<{ c: number }>
    )[0].c;
    expect(internalRows).toBe(0);
  });

  it('5 — patient reads (never INTERNAL) + replies as CUSTOMER; the doctor is notified', async () => {
    const thread = asBody(
      await openThread(D1.token, P1.patient_id, `ops082-open-${RUN}`),
    );
    const conversationId = thread.conversation_id as string;

    await postMessage(D1.token, conversationId, `ops082-m1-${RUN}`, {
      content: 'پیام پزشک',
    });
    const read = await getMessages(P1.token, conversationId);
    expect(read.status).toBe(200);
    const items = asBody(read).items as Array<Record<string, unknown>>;
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((m) => m.visibility !== 'INTERNAL')).toBe(true);

    const reply = await postMessage(
      P1.token,
      conversationId,
      `ops082-m2-${RUN}`,
      {
        content: 'پاسخ بیمار',
      },
    );
    expect(reply.status).toBe(201);
    expect(asBody(reply).author_role).toBe('CUSTOMER');

    const notified = await notificationsOf(
      D1.user_id,
      'doctor.message.from_patient',
    );
    expect(notified.length).toBe(1);
  });

  it('6 — SUPPORT staff canNOT read the thread (404) and it is not in the staff inbox', async () => {
    const thread = asBody(
      await openThread(D1.token, P1.patient_id, `ops082-open-${RUN}`),
    );
    const conversationId = thread.conversation_id as string;

    const read = await getMessages(SUP.token, conversationId);
    expect(read.status).toBe(404);

    // the staff inbox requires the LIVE support.ticket.read grant — seed it
    // for this environment (the same per-request resolution the platform uses)
    await sql(
      `INSERT INTO auth.role_permissions (role, permission_id)
       SELECT 'support', permission_id FROM auth.permissions WHERE code = 'support.ticket.read'
       ON CONFLICT (role, permission_id) DO NOTHING`,
    );
    const inbox = await request(http(app))
      .get('/support/tickets?type=doctor_patient')
      .set('Authorization', `Bearer ${SUP.token}`);
    expect(inbox.status).toBe(200);
    const items = asBody(inbox).items as Array<Record<string, unknown>>;
    expect(items.some((t) => t.conversation_id === conversationId)).toBe(false);
  });

  it('7 — ADMIN has NO inherited doctor capability (403 open / 404 read)', async () => {
    const open = await openThread(
      ADM.token,
      P1.patient_id,
      `ops082-adm-${RUN}`,
    );
    expect(open.status).toBe(403);

    const thread = asBody(
      await openThread(D1.token, P1.patient_id, `ops082-open-${RUN}`),
    );
    const read = await getMessages(ADM.token, thread.conversation_id as string);
    expect(read.status).toBe(404);
  });

  it('8 — PHARMACIST and an unrelated DOCTOR get non-disclosing denials', async () => {
    const thread = asBody(
      await openThread(D1.token, P1.patient_id, `ops082-open-${RUN}`),
    );
    const conversationId = thread.conversation_id as string;

    expect((await getMessages(PH.token, conversationId)).status).toBe(404);
    expect((await getMessages(D2.token, conversationId)).status).toBe(404);
  });

  it('9 — connection REVOKED ⇒ the next doctor read/send is denied immediately', async () => {
    const conn = await connect(D1.user_id, P2.patient_id);
    const thread = asBody(
      await openThread(D1.token, P2.patient_id, `ops082-p2-${RUN}`),
    );
    const conversationId = thread.conversation_id as string;
    expect((await getMessages(D1.token, conversationId)).status).toBe(200);

    await sql(
      `UPDATE connections SET status = 'revoked', revoked_at = now() WHERE id = $1`,
      [conn],
    );

    expect((await getMessages(D1.token, conversationId)).status).toBe(404);
    const send = await postMessage(
      D1.token,
      conversationId,
      `ops082-rev-${RUN}`,
      {
        content: 'باید رد شود',
      },
    );
    expect(send.status).toBe(404);

    // the patient keeps reading their OWN history but cannot send either
    expect((await getMessages(P2.token, conversationId)).status).toBe(200);
    expect(
      (
        await postMessage(P2.token, conversationId, `ops082-revp-${RUN}`, {
          content: '؟',
        })
      ).status,
    ).toBe(403);
  });

  it('10 — SUSPENDED doctor is rejected at the guard (401); each denial is audited at the guard boundary (Q5)', async () => {
    const D3 = await mkDoctor('D3');
    const P3 = await mkPatient('P3');
    await connect(D3.user_id, P3.patient_id);
    const thread = asBody(
      await openThread(D3.token, P3.patient_id, `ops082-d3-${RUN}`),
    );
    const conversationId = thread.conversation_id as string;
    expect((await getMessages(D3.token, conversationId)).status).toBe(200);

    // Q5 Option A: the suspended account never reaches the messaging handler.
    // The JWT strategy rejects the (signature-valid) token with 401 because
    // the LIVE account status is suspended, and each rejection writes ONE
    // guard-boundary audit row — with no token and no message content in it.
    const guardDenies = async () =>
      (
        (await sql(
          `SELECT COUNT(*)::int AS c FROM audit.medical_audit_log
            WHERE action = 'auth.suspended_access_denied' AND performed_by = $1`,
          [D3.user_id],
        )) as Array<{ c: number }>
      )[0].c;
    const handlerDenies = async () =>
      (
        (await sql(
          `SELECT COUNT(*)::int AS c FROM audit.medical_audit_log
            WHERE action = 'doctor.conversation.access_denied' AND performed_by = $1`,
          [D3.user_id],
        )) as Array<{ c: number }>
      )[0].c;
    const guardBefore = await guardDenies();
    const handlerBefore = await handlerDenies();

    await sql(`UPDATE auth.users SET status = 'suspended' WHERE user_id = $1`, [
      D3.user_id,
    ]);
    expect((await getMessages(D3.token, conversationId)).status).toBe(401);
    expect(
      (
        await postMessage(D3.token, conversationId, `ops082-susp-${RUN}`, {
          content: '؟',
        })
      ).status,
    ).toBe(401);

    expect(await guardDenies()).toBe(guardBefore + 2); // one row per denied call
    // The handler never ran, so it wrote no denial of its own.
    expect(await handlerDenies()).toBe(handlerBefore);
  });
});
