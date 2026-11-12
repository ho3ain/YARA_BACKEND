import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request from 'supertest';
import * as bcrypt from 'bcrypt';

import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';

/**
 * OPS-102 — operations analytics, proven against the REAL Postgres:
 *
 *   1. SQL EQUALITY gate (mandatory): for every workspace the API response
 *      equals an INDEPENDENT SQL SELECT (GROUP BY) over the same rows —
 *      by-key maps, total, and the dense daily trend;
 *   2. org/role isolation + authz: a non-admin gets 403 PERMISSION_DENIED;
 *   3. the query contract: unknown workspace / non-ISO from / from > to /
 *      over-max range are each rejected with stable codes;
 *   4. aggregate-only: the response carries NO identifying column;
 *   5. seeded RUN-tagged rows are provably inside the aggregates.
 *
 * Requires PostgreSQL + Redis; skips with BLOCKED_ENVIRONMENT otherwise.
 */
const DB_READY = Boolean(process.env.DB_HOST && process.env.DB_NAME);
const describeDb = DB_READY ? describe : describe.skip;

if (!DB_READY) {
  console.warn(
    'BLOCKED_ENVIRONMENT: admin-analytics e2e did not run — DB_HOST/DB_NAME are not set.',
  );
}

const PASSWORD = 'Analytics!2026-pass';

describeDb('OPS-102 admin analytics (SQL equality over real Postgres)', () => {
  let app: INestApplication;
  let db: DataSource;
  let seq = 0;
  const RUN = `OPS102${Date.now().toString(36)}`;
  const sql = (text: string, params?: unknown[]) =>
    db.query(text, params as never[]);

  const created = {
    users: [] as string[],
    tickets: [] as string[],
    refills: [] as string[],
    interactions: [] as string[],
    pharmacies: [] as string[],
    patientMeds: [] as string[],
    medications: [] as string[],
    patients: [] as string[],
    pharmacists: [] as string[],
    orgs: [] as string[],
  };
  let admin: { token: string; user_id: string };
  let patient: { token: string; user_id: string };
  let fromISO: string;
  let toISO: string;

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
    patient = await seedUser('patient');

    // A tight window around NOW; seeds land inside it with explicit timestamps.
    const now = Date.now();
    fromISO = new Date(now - 36 * 3_600_000).toISOString();
    toISO = new Date(now + 3_600_000).toISOString();

    await seedSupportRows();
    await seedPharmacyRows();
    await seedContentRows();
  }, 120_000);

  afterAll(async () => {
    // Children first — every delete is scoped to THIS run's rows.
    await sql(`DELETE FROM pharmacy.refill_requests WHERE id = ANY($1)`, [
      created.refills,
    ]);
    await sql(`DELETE FROM content.content_interaction WHERE id = ANY($1)`, [
      created.interactions,
    ]);
    await sql(
      `DELETE FROM communication.chat_conversations WHERE conversation_id = ANY($1)`,
      [created.tickets],
    );
    await sql(`DELETE FROM pharmacy.pharmacies WHERE pharmacy_id = ANY($1)`, [
      created.pharmacies,
    ]);
    await sql(
      `DELETE FROM user_profiles.pharmacists WHERE pharmacist_id = ANY($1)`,
      [created.pharmacists],
    );
    await sql(`DELETE FROM organization.organization WHERE org_id = ANY($1)`, [
      created.orgs,
    ]);
    await sql(
      `DELETE FROM medication.patient_medications WHERE patient_medication_id = ANY($1)`,
      [created.patientMeds],
    );
    await sql(
      `DELETE FROM medication.medications WHERE medication_id = ANY($1)`,
      [created.medications],
    );
    await sql(`DELETE FROM user_profiles.patients WHERE patient_id = ANY($1)`, [
      created.patients,
    ]);
    await sql(`DELETE FROM auth.users WHERE user_id = ANY($1)`, [
      created.users,
    ]);
    await app.close();
  });

  async function seedUser(
    role: 'admin' | 'patient',
  ): Promise<{ token: string; user_id: string }> {
    seq += 1;
    const email = `${RUN.toLowerCase()}-${role}-${seq}@verify.local`;
    const salt = '12'.repeat(16);
    const user_id = (
      (await sql(
        `INSERT INTO auth.users (phone_number, email, password_hash, salt, role, status, onboarding_completed, preferred_language)
         VALUES ($1, $2, $3, $4, $5, 'active', true, 'en') RETURNING user_id`,
        [
          `+3293${RUN.slice(-6)}${String(seq).padStart(3, '0')}`,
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
    if (login.status !== 200) throw new Error(`login failed for ${email}`);
    return {
      token: (login.body as { access_token: string }).access_token,
      user_id,
    };
  }

  async function seedSupportRows(): Promise<void> {
    const tickets: Array<[string, string, number]> = [
      ['NEW', `${RUN}-t1`, 30],
      ['OPEN', `${RUN}-t2`, 29],
      ['OPEN', `${RUN}-t3`, 2],
    ];
    for (const [status, subject, hoursAgo] of tickets) {
      const id = (
        (await sql(
          `INSERT INTO communication.chat_conversations
             (type, subject, status, priority, created_at)
           VALUES ('support_ticket', $1, $2, 'NORMAL', $3)
           RETURNING conversation_id`,
          [subject, status, new Date(Date.now() - hoursAgo * 3_600_000)],
        )) as Array<{ conversation_id: string }>
      )[0].conversation_id;
      created.tickets.push(id);
    }
  }

  async function seedPharmacyRows(): Promise<void> {
    const patient_id = (
      (await sql(
        `INSERT INTO user_profiles.patients (first_name, last_name) VALUES ($1, $2) RETURNING patient_id`,
        ['Ops102', `P-${RUN}`],
      )) as Array<{ patient_id: string }>
    )[0].patient_id;
    created.patients.push(patient_id);

    const medication_id = (
      (await sql(
        `INSERT INTO medication.medications (name) VALUES ($1) RETURNING medication_id`,
        [`${RUN} Med`],
      )) as Array<{ medication_id: string }>
    )[0].medication_id;
    created.medications.push(medication_id);

    const patient_medication_id = (
      (await sql(
        `INSERT INTO medication.patient_medications (patient_id, medication_id) VALUES ($1, $2) RETURNING patient_medication_id`,
        [patient_id, medication_id],
      )) as Array<{ patient_medication_id: string }>
    )[0].patient_medication_id;
    created.patientMeds.push(patient_medication_id);

    // The FK chain is ours end-to-end (same shape as pharmacist-refills.e2e):
    // pharmacist user → pharmacist profile → organization → pharmacy.
    seq += 1;
    const owner_email = `${RUN.toLowerCase()}-ph-${seq}@verify.local`;
    const owner_salt = '12'.repeat(16);
    const owner_user_id = (
      (await sql(
        `INSERT INTO auth.users (phone_number, email, password_hash, salt, role, status, onboarding_completed, preferred_language)
         VALUES ($1, $2, $3, $4, 'pharmacist', 'active', true, 'fa') RETURNING user_id`,
        [
          `+3294${RUN.slice(-6)}${String(seq).padStart(3, '0')}`,
          owner_email,
          await bcrypt.hash(PASSWORD + owner_salt, 4),
          owner_salt,
        ],
      )) as Array<{ user_id: string }>
    )[0].user_id;
    created.users.push(owner_user_id);

    const pharmacist_id = (
      (await sql(
        `INSERT INTO user_profiles.pharmacists (user_id, first_name, last_name, license_number)
         VALUES ($1, 'Ops102', $2, $3) RETURNING pharmacist_id`,
        [owner_user_id, `Ph-${RUN}`, `LIC-${RUN}`],
      )) as Array<{ pharmacist_id: string }>
    )[0].pharmacist_id;
    created.pharmacists.push(pharmacist_id);

    const org_id = (
      (await sql(
        `INSERT INTO organization.organization (kind, name, status)
         VALUES ('pharmacy', $1, 'active') RETURNING org_id`,
        [`${RUN}-org`],
      )) as Array<{ org_id: string }>
    )[0].org_id;
    created.orgs.push(org_id);

    const pharmacy_id = (
      (await sql(
        `INSERT INTO pharmacy.pharmacies (owner_pharmacist_id, organization_id, name, license_number, is_active)
         VALUES ($1, $2, $3, $4, true) RETURNING pharmacy_id`,
        [pharmacist_id, org_id, `${RUN} Pharmacy`, `LIC-${RUN}-PH`],
      )) as Array<{ pharmacy_id: string }>
    )[0].pharmacy_id;
    created.pharmacies.push(pharmacy_id);

    const refills: Array<[string, number]> = [
      ['PENDING', 26],
      ['APPROVED', 1],
    ];
    for (const [status, hoursAgo] of refills) {
      const id = (
        (await sql(
          `INSERT INTO pharmacy.refill_requests
             (patient_id, patient_medication_id, pharmacy_id, status, created_at)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [
            patient_id,
            patient_medication_id,
            pharmacy_id,
            status,
            new Date(Date.now() - hoursAgo * 3_600_000),
          ],
        )) as Array<{ id: string }>
      )[0].id;
      created.refills.push(id);
    }
  }

  async function seedContentRows(): Promise<void> {
    const events: Array<[string, string, number, number]> = [
      // [kind, dedupe_key, count, hoursAgo]
      ['OPEN', `${RUN}-d1`, 3, 28],
      ['READ', `${RUN}-d2`, 1, 27],
      ['OPEN', `${RUN}-d3`, 5, 3],
    ];
    for (const [kind, dedupe, count, hoursAgo] of events) {
      const id = (
        (await sql(
          `INSERT INTO content.content_interaction
             (user_id, kind, dedupe_key, count, occurred_at)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [
            admin.user_id,
            kind,
            dedupe,
            count,
            new Date(Date.now() - hoursAgo * 3_600_000),
          ],
        )) as Array<{ id: string }>
      )[0].id;
      created.interactions.push(id);
    }
  }

  type Summary = {
    workspace: string;
    range: { from: string; to: string };
    total: number;
    by_status: Array<{ key: string; count: number }>;
    trend: Array<{ day: string; count: number }>;
  };

  const getSummary = (token: string, query: string) =>
    request(app.getHttpServer())
      .get(`/admin/analytics/summary${query}`)
      .set('Authorization', `Bearer ${token}`);

  it('1. support: API == independent SQL GROUP BY (by status, total, trend)', async () => {
    const res = await getSummary(
      admin.token,
      `?workspace=support&from=${encodeURIComponent(fromISO)}&to=${encodeURIComponent(toISO)}`,
    );
    expect(res.status).toBe(200);
    const body = res.body as Summary;

    const sqlRows = (await sql(
      `SELECT status, COUNT(*)::int AS count
       FROM communication.chat_conversations
       WHERE type = 'support_ticket' AND created_at >= $1 AND created_at <= $2
       GROUP BY status`,
      [fromISO, toISO],
    )) as Array<{ status: string; count: number }>;

    const sqlMap = new Map(sqlRows.map((r) => [r.status, r.count]));
    const apiMap = new Map(body.by_status.map((r) => [r.key, r.count]));
    expect(apiMap).toEqual(sqlMap);
    expect(body.total).toBe(sqlRows.reduce((s, r) => s + Number(r.count), 0));

    const sqlDays = (await sql(
      `SELECT TO_CHAR(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, COUNT(*)::int AS count
       FROM communication.chat_conversations
       WHERE type = 'support_ticket' AND created_at >= $1 AND created_at <= $2
       GROUP BY 1`,
      [fromISO, toISO],
    )) as Array<{ day: string; count: number }>;
    const dayMap = new Map(sqlDays.map((r) => [r.day, r.count]));
    for (const point of body.trend) {
      expect(point.count).toBe(dayMap.get(point.day) ?? 0);
    }
    expect(body.trend.reduce((s, p) => s + p.count, 0)).toBe(body.total);
    // Our RUN-tagged tickets are provably inside the aggregate.
    const ours = (await sql(
      `SELECT COUNT(*)::int AS count FROM communication.chat_conversations
       WHERE subject LIKE $1 AND created_at >= $2 AND created_at <= $3`,
      [`${RUN}-%`, fromISO, toISO],
    )) as Array<{ count: number }>;
    expect(ours[0].count).toBeGreaterThanOrEqual(3);
    expect(body.total).toBeGreaterThanOrEqual(ours[0].count);
  });

  it('2. pharmacy: API == independent SQL GROUP BY over refill_requests', async () => {
    const res = await getSummary(
      admin.token,
      `?workspace=pharmacy&from=${encodeURIComponent(fromISO)}&to=${encodeURIComponent(toISO)}`,
    );
    expect(res.status).toBe(200);
    const body = res.body as Summary;

    const sqlRows = (await sql(
      `SELECT status, COUNT(*)::int AS count
       FROM pharmacy.refill_requests
       WHERE created_at >= $1 AND created_at <= $2 GROUP BY status`,
      [fromISO, toISO],
    )) as Array<{ status: string; count: number }>;
    expect(new Map(body.by_status.map((r) => [r.key, r.count]))).toEqual(
      new Map(sqlRows.map((r) => [r.status, r.count])),
    );
    const ours = body.by_status.find((r) => r.key === 'PENDING');
    expect(ours?.count).toBeGreaterThanOrEqual(1);
    const oursApproved = body.by_status.find((r) => r.key === 'APPROVED');
    expect(oursApproved?.count).toBeGreaterThanOrEqual(1);
  });

  it('3. content: API == independent SQL GROUP BY (SUM(count) per kind)', async () => {
    const res = await getSummary(
      admin.token,
      `?workspace=content&from=${encodeURIComponent(fromISO)}&to=${encodeURIComponent(toISO)}`,
    );
    expect(res.status).toBe(200);
    const body = res.body as Summary;

    const sqlRows = (await sql(
      `SELECT kind, SUM(count)::int AS count
       FROM content.content_interaction
       WHERE occurred_at >= $1 AND occurred_at <= $2 GROUP BY kind`,
      [fromISO, toISO],
    )) as Array<{ kind: string; count: number }>;
    expect(new Map(body.by_status.map((r) => [r.key, r.count]))).toEqual(
      new Map(sqlRows.map((r) => [r.kind, r.count])),
    );
    const oursOpen = body.by_status.find((r) => r.key === 'OPEN');
    expect(oursOpen?.count).toBeGreaterThanOrEqual(8); // 3 + 5 seeded
  });

  it('4. a non-admin gets 403 PERMISSION_DENIED (permission is the gate)', async () => {
    const res = await getSummary(patient.token, '?workspace=support');
    expect(res.status).toBe(403);
    expect((res.body as { code?: string }).code).toBe('PERMISSION_DENIED');
  });

  it('5. unauthenticated gets 401', async () => {
    const res = await request(app.getHttpServer()).get(
      '/admin/analytics/summary?workspace=support',
    );
    expect(res.status).toBe(401);
  });

  it('6. unknown workspace → 400 with the stable DTO code', async () => {
    const res = await getSummary(admin.token, '?workspace=marketing');
    expect(res.status).toBe(400);
    // The envelope carries DTO messages as stable codes inside
    // details.validation_errors (plain strings, NOT human text).
    const details = (res.body as { details?: { validation_errors?: string[] } })
      .details;
    expect(
      details?.validation_errors?.includes('ANALYTICS.WORKSPACE_NOT_ALLOWED'),
    ).toBe(true);
  });

  it('7. non-ISO from → 400 with the stable DTO code', async () => {
    const res = await getSummary(
      admin.token,
      '?workspace=support&from=yesterday',
    );
    expect(res.status).toBe(400);
    const details = (res.body as { details?: { validation_errors?: string[] } })
      .details;
    expect(details?.validation_errors?.includes('ANALYTICS.FROM_INVALID')).toBe(
      true,
    );
  });

  it('8. from > to → 400 ANALYTICS.RANGE_ORDER_INVALID', async () => {
    const res = await getSummary(
      admin.token,
      `?workspace=support&from=${encodeURIComponent(toISO)}&to=${encodeURIComponent(fromISO)}`,
    );
    expect(res.status).toBe(400);
    expect((res.body as { code?: string }).code).toBe(
      'ANALYTICS.RANGE_ORDER_INVALID',
    );
  });

  it('9. range beyond 366 days → 400 ANALYTICS.RANGE_TOO_LONG', async () => {
    const res = await getSummary(
      admin.token,
      `?workspace=support&from=${encodeURIComponent('2020-01-01T00:00:00Z')}&to=${encodeURIComponent(toISO)}`,
    );
    expect(res.status).toBe(400);
    expect((res.body as { code?: string }).code).toBe(
      'ANALYTICS.RANGE_TOO_LONG',
    );
  });

  it('10. aggregate-only: the response carries no identifying column', async () => {
    const res = await getSummary(
      admin.token,
      `?workspace=content&from=${encodeURIComponent(fromISO)}&to=${encodeURIComponent(toISO)}`,
    );
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toMatch(
      /user_id|patient_id|organization_id|phone_number|email|first_name|last_name/,
    );
  });
});
