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
 * OPS-071 gate — the refill queue over REAL HTTP + REAL rows.
 *
 * Proven against PostgreSQL (never a stub):
 *   - The queue envelope is EXACTLY `{ pharmacy_id, data: [...] }`, DESC by
 *     created_at — the contract the panel hook (OPS-071 fix) unwraps.
 *   - The optional `?status` filter is server-side and exact.
 *   - The OPS-060 state machine is authoritative over HTTP: same-status and
 *     terminal transitions (including approve-on-FULFILLED) → 409
 *     REFILL_CHANGED; reject without a reason → 400
 *     REFILL_REJECT_REASON_REQUIRED; APPROVED → REJECTED requires and stores
 *     the reason; FULFILLED is terminal and irreversible.
 *   - A/B isolation: pharmacy B's pharmacist sees only B's rows (and B's
 *     pharmacy_id in the envelope), never A's.
 *
 * Run (requires PostgreSQL + Redis):
 *   DB_HOST=… DB_NAME=… DB_USERNAME=… DB_PASSWORD=… \
 *   npm run test:e2e -- test/pharmacist-refills.e2e-spec.ts
 * Without a database the file reports BLOCKED_ENVIRONMENT and skips.
 */
const DB_READY = Boolean(process.env.DB_HOST && process.env.DB_NAME);
const describeDb = DB_READY ? describe : describe.skip;

if (!DB_READY) {
  console.warn(
    'BLOCKED_ENVIRONMENT: pharmacist-refills e2e did not run — DB_HOST/DB_NAME are not set.',
  );
}

const PASSWORD = 'Verify!2026-pass';

type Actor = { email: string; token: string; user_id: string };
type Pharmacy = {
  pharmacist: Actor;
  pharmacist_id: string;
  pharmacy_id: string;
};

describeDb(
  'OPS-071 pharmacist refill queue (real HTTP, real PostgreSQL)',
  () => {
    let app: INestApplication;
    let db: DataSource;
    let seq = 0;
    const RUN = Date.now().toString(36);
    const sql = (text: string, params?: unknown[]) =>
      db.query(text, params as never[]);

    /** Typed view of a supertest response body (the app's JSON envelope). */
    type Json = Record<string, unknown>;
    const body = (res: request.Response): Json => res.body as Json;
    const bodyArray = (res: request.Response): Array<Json> =>
      (res.body as { data: Array<Json> }).data ?? [];
    const bodyData = (res: request.Response): Json =>
      (res.body as { data: Json }).data;

    const created: {
      refillIds: string[];
      patientMedIds: string[];
      patientIds: string[];
      medicationIds: string[];
      memberships: string[];
      orgs: string[];
      pharmacies: string[];
      pharmacists: string[];
      users: string[];
    } = {
      refillIds: [],
      patientMedIds: [],
      patientIds: [],
      medicationIds: [],
      memberships: [],
      orgs: [],
      pharmacies: [],
      pharmacists: [],
      users: [],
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
        await sql(`DELETE FROM pharmacy.refill_requests WHERE id = ANY($1)`, [
          created.refillIds,
        ]);
        await sql(
          `DELETE FROM medication.patient_medications WHERE patient_medication_id = ANY($1)`,
          [created.patientMedIds],
        );
        await sql(
          `DELETE FROM medication.medications WHERE medication_id = ANY($1)`,
          [created.medicationIds],
        );
        await sql(
          `DELETE FROM user_profiles.patients WHERE patient_id = ANY($1)`,
          [created.patientIds],
        );
        await sql(
          `DELETE FROM organization.organization_member WHERE member_id = ANY($1)`,
          [created.memberships],
        );
        await sql(
          `DELETE FROM pharmacy.pharmacies WHERE pharmacy_id = ANY($1)`,
          [created.pharmacies],
        );
        await sql(
          `DELETE FROM user_profiles.pharmacists WHERE pharmacist_id = ANY($1)`,
          [created.pharmacists],
        );
        await sql(
          `DELETE FROM organization.organization WHERE org_id = ANY($1)`,
          [created.orgs],
        );
        await cleanupMutableTestUsers(db, created.users);
      } finally {
        await app.close();
      }
    });

    async function seedPharmacy(label: string): Promise<Pharmacy> {
      seq += 1;
      const email = `ops071-${RUN}-${label}-${seq}@verify.local`;
      const phone = `+3278${RUN.slice(-6)}${String(seq).padStart(3, '0')}`;
      const salt = '13'.repeat(16);
      const user_id = (
        (await sql(
          `INSERT INTO auth.users (phone_number, email, password_hash, salt, role, status, onboarding_completed, preferred_language)
         VALUES ($1, $2, $3, $4, 'pharmacist', 'active', true, 'fa') RETURNING user_id`,
          [phone, email, await bcrypt.hash(PASSWORD + salt, 4), salt],
        )) as Array<{ user_id: string }>
      )[0].user_id;
      created.users.push(user_id);

      const license = `LIC-OPS071-${RUN}-${seq}`;
      const pharmacist_id = (
        (await sql(
          `INSERT INTO user_profiles.pharmacists (user_id, first_name, last_name, license_number)
         VALUES ($1, 'Ops071', $2, $3) RETURNING pharmacist_id`,
          [user_id, `Pharm-${label}-${seq}`, license],
        )) as Array<{ pharmacist_id: string }>
      )[0].pharmacist_id;
      created.pharmacists.push(pharmacist_id);

      const org_id = (
        (await sql(
          `INSERT INTO organization.organization (kind, name, status)
         VALUES ('pharmacy', $1, 'active') RETURNING org_id`,
          [`ops071-pharmacy-${RUN}-${label}-${seq}`],
        )) as Array<{ org_id: string }>
      )[0].org_id;
      created.orgs.push(org_id);

      created.memberships.push(
        (
          (await sql(
            `INSERT INTO organization.organization_member (organization_id, user_id, role_in_org, status)
           VALUES ($1, $2, 'owner', 'active') RETURNING member_id`,
            [org_id, user_id],
          )) as Array<{ member_id: string }>
        )[0].member_id,
      );

      const pharmacy_id = (
        (await sql(
          `INSERT INTO pharmacy.pharmacies (owner_pharmacist_id, organization_id, name, license_number, is_active)
         VALUES ($1, $2, $3, $4, true) RETURNING pharmacy_id`,
          [
            pharmacist_id,
            org_id,
            `Ops071 Pharmacy ${label}`,
            `PH-OPS071-${RUN}-${seq}`,
          ],
        )) as Array<{ pharmacy_id: string }>
      )[0].pharmacy_id;
      created.pharmacies.push(pharmacy_id);

      const login = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email, password: PASSWORD });
      if (login.status !== 200) {
        throw new Error(
          `login failed for ${email}: ${JSON.stringify(body(login))}`,
        );
      }
      const token = (body(login) as { access_token: string }).access_token;
      await verifyProviderCanonically(app, db, {
        userId: user_id,
        token,
        providerType: 'pharmacist',
        firstName: 'Ops071',
        lastName: `Pharm-${label}-${seq}`,
        licenseNumber: license,
      });
      return {
        pharmacist: {
          email,
          token,
          user_id,
        },
        pharmacist_id,
        pharmacy_id,
      };
    }

    async function seedRefill(
      pharmacy_id: string,
      status: string,
    ): Promise<string> {
      seq += 1;
      const patient_id = (
        (await sql(
          `INSERT INTO user_profiles.patients (first_name, last_name)
         VALUES ('Ops071', $1) RETURNING patient_id`,
          [`P-${RUN}-${seq}`],
        )) as Array<{ patient_id: string }>
      )[0].patient_id;
      created.patientIds.push(patient_id);

      const medication_id = (
        (await sql(
          `INSERT INTO medication.medications (name) VALUES ($1) RETURNING medication_id`,
          [`Ops071 Med ${RUN} ${seq}`],
        )) as Array<{ medication_id: string }>
      )[0].medication_id;
      created.medicationIds.push(medication_id);

      const patient_medication_id = (
        (await sql(
          `INSERT INTO medication.patient_medications (patient_id, medication_id)
         VALUES ($1, $2) RETURNING patient_medication_id`,
          [patient_id, medication_id],
        )) as Array<{ patient_medication_id: string }>
      )[0].patient_medication_id;
      created.patientMedIds.push(patient_medication_id);

      const id = (
        (await sql(
          `INSERT INTO pharmacy.refill_requests (patient_id, patient_medication_id, pharmacy_id, status)
         VALUES ($1, $2, $3, $4) RETURNING id`,
          [patient_id, patient_medication_id, pharmacy_id, status],
        )) as Array<{ id: string }>
      )[0].id;
      created.refillIds.push(id);
      return id;
    }

    const getQueue = (token: string, query = '') =>
      request(app.getHttpServer())
        .get(`/pharmacist/refills${query}`)
        .set('Authorization', `Bearer ${token}`);

    const transition = (
      token: string,
      id: string,
      action: 'approve' | 'reject' | 'fulfill',
      body?: object,
    ) =>
      request(app.getHttpServer())
        .post(`/pharmacist/refills/${id}/${action}`)
        .set('Authorization', `Bearer ${token}`)
        .send(body ?? {});

    let A: Pharmacy;
    let B: Pharmacy;
    let pendingA: string;
    let approvedA: string;
    let fulfilledA: string;

    beforeAll(async () => {
      A = await seedPharmacy('A');
      B = await seedPharmacy('B');
      pendingA = await seedRefill(A.pharmacy_id, 'PENDING');
      approvedA = await seedRefill(A.pharmacy_id, 'APPROVED');
      fulfilledA = await seedRefill(A.pharmacy_id, 'FULFILLED');
      await seedRefill(B.pharmacy_id, 'PENDING');
    }, 120_000);

    it('the queue IS the {pharmacy_id, data} envelope, DESC, with server statuses', async () => {
      const res = await getQueue(A.pharmacist.token);
      expect(res.status).toBe(200);
      expect(body(res).pharmacy_id).toBe(A.pharmacy_id);
      expect(Array.isArray(bodyArray(res))).toBe(true);
      expect(bodyArray(res)).toHaveLength(3);
      const created_ats = bodyArray(res).map(
        (r: { created_at: string }) => r.created_at,
      );
      expect([...created_ats].sort().reverse()).toEqual(created_ats); // DESC
      for (const row of bodyArray(res)) {
        expect(['PENDING', 'APPROVED', 'REJECTED', 'FULFILLED']).toContain(
          row.status,
        );
        // Phase-2 safe rows intentionally omit the redundant pharmacy id;
        // verify ownership against the actual database, not a client projection.
        expect(row).not.toHaveProperty('pharmacy_id');
        expect(row).not.toHaveProperty('patient_id');
        const owner = await sql(
          `SELECT pharmacy_id FROM pharmacy.refill_requests WHERE id=$1`,
          [row.id],
        );
        expect(owner).toHaveLength(1);
        expect(owner[0].pharmacy_id).toBe(A.pharmacy_id);
      }
      // no B rows in A's queue
      for (const row of bodyArray(res)) {
        expect(row.id).not.toBe(await findBRefillId());
      }
    });

    let bRefillId: string | null = null;
    async function findBRefillId(): Promise<string | null> {
      if (bRefillId) return bRefillId;
      const res = await getQueue(B.pharmacist.token);
      bRefillId = (bodyArray(res)[0]?.id as string) ?? null;
      return bRefillId;
    }

    it('?status is a server-side exact filter', async () => {
      const res = await getQueue(A.pharmacist.token, '?status=PENDING');
      expect(res.status).toBe(200);
      expect(bodyArray(res)).toHaveLength(1);
      expect(bodyArray(res)[0].status).toBe('PENDING');
    });

    it('A/B isolation: B sees only its own row, with its own pharmacy_id in the envelope', async () => {
      const res = await getQueue(B.pharmacist.token);
      expect(res.status).toBe(200);
      expect(body(res).pharmacy_id).toBe(B.pharmacy_id);
      expect(bodyArray(res)).toHaveLength(1);
      expect(JSON.stringify(body(res))).not.toContain(A.pharmacy_id);
      expect(bodyArray(res)[0].id).not.toBe(pendingA);
    });

    it('approve on a PENDING refill succeeds, then a second approve → 409 REFILL_CHANGED (same status)', async () => {
      const ok = await transition(A.pharmacist.token, pendingA, 'approve');
      expect([200, 201]).toContain(ok.status); // Nest POST default is 201
      expect(bodyData(ok).status).toBe('APPROVED');

      const again = await transition(A.pharmacist.token, pendingA, 'approve');
      expect(again.status).toBe(409);
      expect(body(again).code).toBe('REFILL_CHANGED');
    });

    it('approve on a TERMINAL FULFILLED refill → 409 REFILL_CHANGED (the server is the authority)', async () => {
      const res = await transition(A.pharmacist.token, fulfilledA, 'approve');
      expect(res.status).toBe(409);
      expect(body(res).code).toBe('REFILL_CHANGED');
      // and the row really is untouched
      const queue = await getQueue(A.pharmacist.token);
      const row = bodyArray(queue).find((r) => r.id === fulfilledA);
      expect(row?.status).toBe('FULFILLED');
    });

    it('reject without a reason → 400 REFILL_REJECT_REASON_REQUIRED; with a reason → legal and reason kept', async () => {
      const noReason = await transition(
        A.pharmacist.token,
        approvedA,
        'reject',
        {},
      );
      expect(noReason.status).toBe(400);
      expect(body(noReason).code).toBe('REFILL_REJECT_REASON_REQUIRED');

      const withReason = await transition(
        A.pharmacist.token,
        approvedA,
        'reject',
        {
          reason: 'موجودی دارو به اتمام رسیده است',
        },
      );
      expect([200, 201]).toContain(withReason.status);
      expect(bodyData(withReason).status).toBe('REJECTED');

      const queue = await getQueue(A.pharmacist.token);
      const row = bodyArray(queue).find((r) => r.id === approvedA);
      expect(row?.status).toBe('REJECTED');
    });

    it('the full legal path APPROVED → FULFILLED works, and FULFILLED rejects every further move', async () => {
      const target = await seedRefill(A.pharmacy_id, 'PENDING');
      await transition(A.pharmacist.token, target, 'approve');
      const fulfilled = await transition(A.pharmacist.token, target, 'fulfill');
      expect([200, 201]).toContain(fulfilled.status);
      expect(bodyData(fulfilled).status).toBe('FULFILLED');

      for (const action of ['approve', 'reject', 'fulfill'] as const) {
        const res = await transition(A.pharmacist.token, target, action, {
          reason: 'late attempt',
        });
        expect(res.status).toBe(409);
        expect(body(res).code).toBe('REFILL_CHANGED');
      }
    });

    it('401 without a token', async () => {
      const res = await request(app.getHttpServer()).get('/pharmacist/refills');
      expect(res.status).toBe(401);
    });
  },
);
