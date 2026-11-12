import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request from 'supertest';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';

import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import {
  cleanupMutableTestUsers,
  verifyProviderCanonically,
} from './helpers/verified-provider.helper';

/**
 * OPS-081 gate — relationship-scoped «My Patients» over REAL HTTP + rows.
 *
 * THE INVARIANT: «Never give Doctor access to unrelated patients» — proven:
 *   CASE A  doctor with NO connection        → empty list, overview denied
 *   CASE B  doctor + ACTIVE connection       → visible, overview allowed,
 *                                              health.view audit = 1/attempt
 *   CASE C  doctor B probes doctor A's patient → 403 (A/B isolation)
 *   CASE D  connection REVOKED              → next read DENIED immediately
 *   CASE E  arbitrary unrelated patient UUID → canonical non-disclosing 403
 *   CASE F  A∩B intersection = exactly the co-connected patient
 * Every decision on the overview path is policy-decided (OPS-015) and
 * view-audited; the audit row count is asserted against view counts.
 *
 * Run (requires PostgreSQL + Redis):
 *   DB_HOST=… DB_NAME=… DB_USERNAME=… DB_PASSWORD=… \
 *   npm run test:e2e -- test/doctor-patients.e2e-spec.ts
 * Without a database the file reports BLOCKED_ENVIRONMENT and skips.
 */
const DB_READY = Boolean(process.env.DB_HOST && process.env.DB_NAME);
const describeDb = DB_READY ? describe : describe.skip;

if (!DB_READY) {
  console.warn(
    'BLOCKED_ENVIRONMENT: doctor-patients e2e did not run — DB_HOST/DB_NAME are not set.',
  );
}

const PASSWORD = 'Verify!2026-pass';

describeDb(
  'OPS-081 doctor patients (relationship isolation, real HTTP)',
  () => {
    let app: INestApplication;
    let db: DataSource;
    let seq = 0;
    const RUN = Date.now().toString(36);
    const sql = (text: string, params?: unknown[]) =>
      db.query(text, params as never[]);
    const body = (res: request.Response): Record<string, unknown> =>
      res.body as Record<string, unknown>;

    const created = {
      users: [] as string[],
      doctors: [] as string[],
      patients: [] as string[],
      connections: [] as string[],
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
        await sql(`DELETE FROM connections WHERE id = ANY($1)`, [
          created.connections,
        ]);
        await sql(
          `DELETE FROM user_profiles.patients WHERE patient_id = ANY($1)`,
          [created.patients],
        );
        await sql(
          `DELETE FROM user_profiles.doctors WHERE doctor_id = ANY($1)`,
          [created.doctors],
        );
        await cleanupMutableTestUsers(db, created.users);
      } finally {
        await app.close();
      }
    });

    async function seedDoctor(
      label: string,
    ): Promise<{ token: string; user_id: string }> {
      seq += 1;
      const email = `ops081-${RUN}-${label}-${seq}@verify-doctor.local`;
      const phone = `+3283${RUN.slice(-6)}${String(seq).padStart(3, '0')}`;
      const salt = '13'.repeat(16);
      const user_id = (
        (await sql(
          `INSERT INTO auth.users (phone_number, email, password_hash, salt, role, status, onboarding_completed, preferred_language)
         VALUES ($1, $2, $3, $4, 'doctor', 'active', true, 'fa') RETURNING user_id`,
          [phone, email, await bcrypt.hash(PASSWORD + salt, 4), salt],
        )) as Array<{ user_id: string }>
      )[0].user_id;
      created.users.push(user_id);
      const license = `MD-OPS081-${RUN}-${seq}`;
      const doctorRow = (await sql(
        `INSERT INTO user_profiles.doctors (user_id, first_name, last_name, license_number)
       VALUES ($1, 'Ops081', $2, $3) RETURNING doctor_id`,
        [user_id, `Dr-${label}-${seq}`, license],
      )) as Array<{ doctor_id: string }>;
      created.doctors.push(doctorRow[0].doctor_id);
      const login = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email, password: PASSWORD });
      if (login.status !== 200) throw new Error(`login failed for ${email}`);
      const token = (body(login) as { access_token: string }).access_token;
      await verifyProviderCanonically(app, db, {
        userId: user_id,
        token,
        providerType: 'doctor',
        firstName: 'Ops081',
        lastName: `Dr-${label}-${seq}`,
        licenseNumber: license,
      });
      return {
        token,
        user_id,
      };
    }

    /** a patient WITH a user account (needed as the messaging/participant side later) */
    async function seedPatient(
      label: string,
    ): Promise<{ patient_id: string; user_id: string }> {
      seq += 1;
      const email = `ops081-p-${RUN}-${label}-${seq}@verify-doctor.local`;
      const phone = `+3284${RUN.slice(-6)}${String(seq).padStart(3, '0')}`;
      const salt = '13'.repeat(16);
      const user_id = (
        (await sql(
          `INSERT INTO auth.users (phone_number, email, password_hash, salt, role, status, onboarding_completed, preferred_language)
         VALUES ($1, $2, $3, $4, 'patient', 'active', true, 'fa') RETURNING user_id`,
          [phone, email, await bcrypt.hash(PASSWORD + salt, 4), salt],
        )) as Array<{ user_id: string }>
      )[0].user_id;
      created.users.push(user_id);

      const patient_id = (
        (await sql(
          `INSERT INTO user_profiles.patients (user_id, first_name, last_name)
         VALUES ($1, 'Ops081', $2) RETURNING patient_id`,
          [user_id, `Patient-${label}-${seq}`],
        )) as Array<{ patient_id: string }>
      )[0].patient_id;
      created.patients.push(patient_id);
      return { patient_id, user_id };
    }

    /** the REAL relationship shape: doctor accepts → acceptor=doctor user, target=patient profile */
    async function connect(
      doctorUserId: string,
      patientId: string,
      opts?: { status?: string },
    ): Promise<string> {
      seq += 1;
      const id = (
        (await sql(
          `INSERT INTO connections (requester_person_id, acceptor_account_id, acceptor_person_id, target_person_id, connection_type, permissions, status)
         VALUES ($1, $2, $2, $3, 'doctor', $4, $5) RETURNING id`,
          [
            patientId,
            doctorUserId,
            patientId,
            'view_profile,view_medications',
            opts?.status ?? 'active',
          ],
        )) as Array<{ id: string }>
      )[0].id;
      created.connections.push(id);
      return id;
    }

    const listPatients = (token: string, query = '') =>
      request(app.getHttpServer())
        .get(`/doctor/patients${query}`)
        .set('Authorization', `Bearer ${token}`);
    const overview = (token: string, patientId: string) =>
      request(app.getHttpServer())
        .get(`/doctor/patients/${patientId}/overview`)
        .set('Authorization', `Bearer ${token}`);
    const allowedViews = async (doctorUserId: string) =>
      Number(
        (
          (await sql(
            `SELECT COUNT(*)::int AS c FROM audit.medical_audit_log
            WHERE action = 'health.view' AND performed_by = $1 AND payload->>'result' = 'allowed'`,
            [doctorUserId],
          )) as Array<{ c: number }>
        )[0].c,
      );

    let A: { token: string; user_id: string };
    let B: { token: string; user_id: string };
    let X: { patient_id: string; user_id: string };
    let Y: { patient_id: string; user_id: string };
    let Z: { patient_id: string; user_id: string };
    let revokeTarget: string;

    beforeAll(async () => {
      A = await seedDoctor('A');
      B = await seedDoctor('B');
      X = await seedPatient('X');
      Y = await seedPatient('Y');
      Z = await seedPatient('Z');
      await connect(A.user_id, X.patient_id);
      await connect(A.user_id, Z.patient_id);
      await connect(B.user_id, Y.patient_id);
      await connect(B.user_id, Z.patient_id);
      revokeTarget = await connect(A.user_id, Y.patient_id);
      // CASE D prep: A→Y exists but is about to be revoked in the test below
    }, 120_000);

    it('CASE A — a doctor with no connection sees an EMPTY list and a denied overview', async () => {
      const C = await seedDoctor('C');
      const list = await listPatients(C.token);
      expect(list.status).toBe(200);
      expect(body(list).total).toBe(0);
      expect(body(list).patients).toEqual([]);

      const view = await overview(C.token, X.patient_id);
      expect(view.status).toBe(403);
      expect(body(view).code).toBe('HEALTH_ACCESS_DENIED');
      expect(
        (body(view).details as Record<string, unknown> | undefined)
          ?.reason_code,
      ).toBe('NO_ACTIVE_CONNECTION');
    });

    it('CASE B — A sees exactly its connected patients and the overview is allowed + audited', async () => {
      const before = await allowedViews(A.user_id);

      const list = await listPatients(A.token);
      expect(list.status).toBe(200);
      const ids = (body(list).patients as Array<{ patient_id: string }>)
        .map((p) => p.patient_id)
        .sort();
      expect(ids).toEqual([X.patient_id, Y.patient_id, Z.patient_id].sort());

      const view = await overview(A.token, X.patient_id);
      expect(view.status).toBe(200);
      expect((body(view).patient as Record<string, unknown>).patient_id).toBe(
        X.patient_id,
      );
      expect(body(view).relationship).toMatchObject({
        type: 'doctor',
        status: 'active',
      });
      // The count now carries the honesty marker for the RLS-protected join: on
      // a superuser test role the policies are bypassed, and the response says
      // `NOT_ENFORCED` rather than implying that isolation was proven.
      expect(body(view).care_summary).toEqual({
        medication_plans: { total: 0, policy: 'NOT_ENFORCED' },
      });

      const after = await allowedViews(A.user_id);
      expect(after).toBe(before + 1); // EXACTLY one allowed audit per view
    });

    it('CASE C — Doctor B canNOT read Doctor A patient X (A/B isolation, both directions)', async () => {
      const bx = await overview(B.token, X.patient_id);
      expect(bx.status).toBe(403);
      expect(body(bx).code).toBe('HEALTH_ACCESS_DENIED');

      // and B's LIST never contains X (server-scoped result set)
      const list = await listPatients(B.token);
      const ids = (body(list).patients as Array<{ patient_id: string }>).map(
        (p) => p.patient_id,
      );
      expect(ids).toContain(Y.patient_id);
      expect(ids).not.toContain(X.patient_id);
    });

    it('CASE D — revocation takes effect on the NEXT read (no cache)', async () => {
      const pre = await overview(A.token, Y.patient_id);
      expect(pre.status).toBe(200); // still connected

      await sql(
        `UPDATE connections SET status = 'revoked', revoked_at = now() WHERE id = $1`,
        [revokeTarget],
      );

      const post = await overview(A.token, Y.patient_id);
      expect(post.status).toBe(403);
      expect(body(post).code).toBe('HEALTH_ACCESS_DENIED');

      const list = await listPatients(A.token);
      const ids = (body(list).patients as Array<{ patient_id: string }>).map(
        (p) => p.patient_id,
      );
      expect(ids).not.toContain(Y.patient_id);
    });

    it('CASE E — an arbitrary unrelated patient UUID gets the canonical non-disclosing 403', async () => {
      const view = await overview(A.token, randomUUID());
      expect(view.status).toBe(403);
      expect(body(view).code).toBe('HEALTH_ACCESS_DENIED');
    });

    it('CASE F — A∩B = exactly the legitimately co-connected patient Z', async () => {
      const a = (
        body(await listPatients(A.token)).patients as Array<{
          patient_id: string;
        }>
      ).map((p) => p.patient_id);
      const b = (
        body(await listPatients(B.token)).patients as Array<{
          patient_id: string;
        }>
      ).map((p) => p.patient_id);
      const inter = a.filter((id) => b.includes(id));
      expect(inter.sort()).toEqual([Z.patient_id].sort());
    });

    it('audit honesty: denied overviews NEVER write an allowed health.view row', async () => {
      const beforeAllowed = await allowedViews(A.user_id);
      const beforeDenied = Number(
        (
          (await sql(
            `SELECT COUNT(*)::int AS c FROM audit.medical_audit_log
            WHERE action = 'health.view' AND performed_by = $1 AND payload->>'result' = 'denied'`,
            [A.user_id],
          )) as Array<{ c: number }>
        )[0].c,
      );

      await overview(A.token, randomUUID()); // denied

      expect(await allowedViews(A.user_id)).toBe(beforeAllowed);
      const afterDenied = Number(
        (
          (await sql(
            `SELECT COUNT(*)::int AS c FROM audit.medical_audit_log
            WHERE action = 'health.view' AND performed_by = $1 AND payload->>'result' = 'denied'`,
            [A.user_id],
          )) as Array<{ c: number }>
        )[0].c,
      );
      expect(afterDenied).toBe(beforeDenied + 1);
    });

    it('route permission gate: a doctor WITHOUT doctor.patients.view gets 403 PERMISSION_DENIED', async () => {
      seq += 1;
      const email = `ops081-noperm-${RUN}-${seq}@verify-doctor.local`;
      const salt = '13'.repeat(16);
      const user_id = (
        (await sql(
          `INSERT INTO auth.users (phone_number, email, password_hash, salt, role, status, onboarding_completed, preferred_language)
         VALUES ($1, $2, $3, $4, 'doctor', 'active', true, 'fa') RETURNING user_id`,
          [
            `+3285${RUN.slice(-6)}${String(seq).padStart(3, '0')}`,
            email,
            await bcrypt.hash(PASSWORD + salt, 4),
            salt,
          ],
        )) as Array<{ user_id: string }>
      )[0].user_id;
      created.users.push(user_id);
      // NO doctor.patients.view grant for this one (revoked just below)

      const login = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email, password: PASSWORD });
      const token = (body(login) as { access_token: string }).access_token;
      const nopermLicense = `MD-NOPERM-${RUN}-${seq}`;
      const nopermDocRow = (await sql(
        `INSERT INTO user_profiles.doctors (user_id, first_name, last_name, license_number)
       VALUES ($1, 'Ops081', $2, $3) RETURNING doctor_id`,
        [user_id, `NoPerm-${seq}`, nopermLicense],
      )) as Array<{ doctor_id: string }>;
      created.doctors.push(nopermDocRow[0].doctor_id);
      await verifyProviderCanonically(app, db, {
        userId: user_id,
        token,
        providerType: 'doctor',
        firstName: 'Ops081',
        lastName: `NoPerm-${seq}`,
        licenseNumber: nopermLicense,
      });

      // revoke the role grant PER REQUEST resolution: delete then call
      await sql(
        `DELETE FROM auth.role_permissions WHERE role='doctor'
       AND permission_id IN (SELECT permission_id FROM auth.permissions WHERE code='doctor.patients.view')`,
      );

      const res = await listPatients(token);
      expect(res.status).toBe(403);
      expect(body(res).code).toBe('PERMISSION_DENIED');

      // restore for other tests/suites sharing this DB
      await sql(
        `INSERT INTO auth.role_permissions (role, permission_id)
       SELECT 'doctor', permission_id FROM auth.permissions WHERE code='doctor.patients.view'
       ON CONFLICT DO NOTHING`,
      );
    });

    it('401 without a token', async () => {
      const res = await request(app.getHttpServer()).get('/doctor/patients');
      expect(res.status).toBe(401);
    });
  },
);
