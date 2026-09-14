import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request from 'supertest';
import * as bcrypt from 'bcrypt';

import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';

/**
 * OPS-080 gate — the doctor profile surface over REAL HTTP + REAL rows.
 *
 * The backend capability ALREADY exists (OPS-013): `GET/PATCH
 * /doctor/profile/me` with current-actor semantics; another doctor's profile
 * is reachable ONLY through the admin routes gated by `users.manage`. This
 * spec pins the workspace matrix without inventing a duplicate API:
 *
 *   - a real doctor reads their own profile (license + verification state)
 *   - the profile payload has NO specialty field (the contract does not
 *     carry one — documented mismatch, never fabricated)
 *   - verification state is READ-ONLY: a smuggled verification_status in
 *     PATCH is stripped by the whitelist and never reaches the DB
 *   - Doctor B canNOT read Doctor A's profile through the doctor routes
 *     (403 — the admin lookup requires users.manage + ADMIN role)
 *   - non-doctors are denied the doctor surface (role gate)
 *
 * Run (requires PostgreSQL + Redis):
 *   DB_HOST=… DB_NAME=… DB_USERNAME=… DB_PASSWORD=… \
 *   npm run test:e2e -- test/doctor-profile.e2e-spec.ts
 * Without a database the file reports BLOCKED_ENVIRONMENT and skips.
 */
const DB_READY = Boolean(process.env.DB_HOST && process.env.DB_NAME);
const describeDb = DB_READY ? describe : describe.skip;

if (!DB_READY) {
  console.warn(
    'BLOCKED_ENVIRONMENT: doctor-profile e2e did not run — DB_HOST/DB_NAME are not set.',
  );
}

const PASSWORD = 'Verify!2026-pass';

describeDb(
  'OPS-080 doctor profile surface (real HTTP, real PostgreSQL)',
  () => {
    let app: INestApplication;
    let db: DataSource;
    let seq = 0;
    const RUN = Date.now().toString(36);
    const sql = (text: string, params?: unknown[]) =>
      db.query(text, params as never[]);

    type Json = Record<string, unknown>;
    const body = (res: request.Response): Json => res.body as Json;

    const created: { users: string[]; doctors: string[] } = {
      users: [],
      doctors: [],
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
      await sql(`DELETE FROM user_profiles.doctors WHERE doctor_id = ANY($1)`, [
        created.doctors,
      ]);
      await sql(`DELETE FROM auth.users WHERE user_id = ANY($1)`, [
        created.users,
      ]);
      await app.close();
    });

    /** a REAL doctor account (auth user + doctors profile row) */
    async function seedDoctor(
      label: string,
      verification = 'PENDING',
    ): Promise<{
      token: string;
      user_id: string;
      doctor_id: string;
      license_number: string;
    }> {
      seq += 1;
      const email = `ops080-${RUN}-${label}-${seq}@verify-doctor.local`;
      const phone = `+3281${RUN.slice(-6)}${String(seq).padStart(3, '0')}`;
      const salt = '13'.repeat(16);
      const user_id = (
        (await sql(
          `INSERT INTO auth.users (phone_number, email, password_hash, salt, role, status, onboarding_completed, preferred_language)
         VALUES ($1, $2, $3, $4, 'doctor', 'active', true, 'fa') RETURNING user_id`,
          [phone, email, await bcrypt.hash(PASSWORD + salt, 4), salt],
        )) as Array<{ user_id: string }>
      )[0].user_id;
      created.users.push(user_id);

      const license = `MD-OPS080-${RUN}-${label}-${seq}`;
      const doctor_id = (
        (await sql(
          `INSERT INTO user_profiles.doctors (user_id, first_name, last_name, license_number, verification_status)
         VALUES ($1, 'Ops080', $2, $3, $4) RETURNING doctor_id`,
          [user_id, `Dr-${label}-${seq}`, license, verification],
        )) as Array<{ doctor_id: string }>
      )[0].doctor_id;
      created.doctors.push(doctor_id);

      const login = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email, password: PASSWORD });
      if (login.status !== 200) {
        throw new Error(
          `login failed for ${email}: ${JSON.stringify(body(login))}`,
        );
      }
      return {
        token: (body(login) as { access_token: string }).access_token,
        user_id,
        doctor_id,
        license_number: license,
      };
    }

    async function seedRoleUser(label: string, role: string): Promise<string> {
      seq += 1;
      const email = `ops080-${role}-${RUN}-${seq}@verify-doctor.local`;
      const phone = `+3282${RUN.slice(-6)}${String(seq).padStart(3, '0')}`;
      const salt = '13'.repeat(16);
      const user_id = (
        (await sql(
          `INSERT INTO auth.users (phone_number, email, password_hash, salt, role, status, onboarding_completed, preferred_language)
         VALUES ($1, $2, $3, $4, $5, 'active', true, 'fa') RETURNING user_id`,
          [phone, email, await bcrypt.hash(PASSWORD + salt, 4), salt, role],
        )) as Array<{ user_id: string }>
      )[0].user_id;
      created.users.push(user_id);
      const login = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email, password: PASSWORD });
      if (login.status !== 200) {
        throw new Error(`login failed for ${email}`);
      }
      return (body(login) as { access_token: string }).access_token;
    }

    it('a real doctor reads their OWN profile with license + verification state', async () => {
      const doc = await seedDoctor('self', 'APPROVED');
      const res = await request(app.getHttpServer())
        .get('/doctor/profile/me')
        .set('Authorization', `Bearer ${doc.token}`);
      expect(res.status).toBe(200);
      expect(body(res).license_number).toBe(doc.license_number);
      expect(body(res).verification_status).toBe('APPROVED');
      expect(body(res).verified_at).toBeNull();
    });

    it('the profile payload carries NO specialty field (contract truth — never fabricated)', async () => {
      const doc = await seedDoctor('spec');
      const res = await request(app.getHttpServer())
        .get('/doctor/profile/me')
        .set('Authorization', `Bearer ${doc.token}`);
      expect(res.status).toBe(200);
      expect('specialty' in body(res)).toBe(false);
      expect(JSON.stringify(body(res)).toLowerCase()).not.toContain(
        'specialty',
      );
    });

    it('verification state is READ-ONLY: a smuggled verification_status never reaches the DB', async () => {
      const doc = await seedDoctor('ro');
      const res = await request(app.getHttpServer())
        .patch('/doctor/profile/me')
        .set('Authorization', `Bearer ${doc.token}`)
        .send({
          verification_status: 'APPROVED',
          verified_at: new Date().toISOString(),
        });
      // the whitelist DTO strips unknown fields — the PATCH itself may succeed
      // as a no-op or 400, but the DB MUST be untouched either way
      expect([200, 201, 400]).toContain(res.status);
      const row = (
        (await sql(
          `SELECT verification_status, verified_at FROM user_profiles.doctors WHERE doctor_id = $1`,
          [doc.doctor_id],
        )) as Array<{ verification_status: string; verified_at: string | null }>
      )[0];
      expect(row.verification_status).toBe('PENDING');
      expect(row.verified_at).toBeNull();
    });

    it('Doctor B canNOT read Doctor A through the doctor routes (403 — admin-only lookup)', async () => {
      const a = await seedDoctor('victim');
      const b = await seedDoctor('attacker');
      const res = await request(app.getHttpServer())
        .get(`/doctor/profile/${a.user_id}`)
        .set('Authorization', `Bearer ${b.token}`);
      expect(res.status).toBe(403);
      expect(body(res).code).toBe('FORBIDDEN');
      // and the response must not carry A's profile data
      expect(JSON.stringify(body(res))).not.toContain(a.license_number);
    });

    it('a patient is denied the doctor profile surface (role gate)', async () => {
      const patientToken = await seedRoleUser('patient', 'patient');
      const res = await request(app.getHttpServer())
        .get('/doctor/profile/me')
        .set('Authorization', `Bearer ${patientToken}`);
      expect(res.status).toBe(403);
    });

    it('401 without a token', async () => {
      const res = await request(app.getHttpServer()).get('/doctor/profile/me');
      expect(res.status).toBe(401);
    });
  },
);
