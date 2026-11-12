import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request from 'supertest';

import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';

/**
 * OPS-072 gate — the pharmacist license_number lifecycle, over REAL HTTP and
 * REAL PostgreSQL.
 *
 * The registration gap: POST /auth/register/pharmacist accepts ONLY
 * {email, phone_number, password} and creates ONLY the auth user — the
 * license number a pharmacist types at registration used to be discarded.
 * The canonical persistence path is PATCH /pharmacist/profile/me, which now
 * CREATES the profile row on first save. This spec proves the FULL chain:
 *
 *   register → login → GET 404 (no profile yet) → PATCH create
 *   → GET 200 with license_number → DIRECT DB SELECT shows the row
 *   (write→read persistence), plus 409 on a duplicate license.
 *
 * Run (requires PostgreSQL + Redis):
 *   DB_HOST=… DB_NAME=… DB_USERNAME=… DB_PASSWORD=… \
 *   npm run test:e2e -- test/pharmacist-profile.e2e-spec.ts
 * Without a database the file reports BLOCKED_ENVIRONMENT and skips.
 */
const DB_READY = Boolean(process.env.DB_HOST && process.env.DB_NAME);
const describeDb = DB_READY ? describe : describe.skip;

if (!DB_READY) {
  console.warn(
    'BLOCKED_ENVIRONMENT: pharmacist-profile e2e did not run — DB_HOST/DB_NAME are not set.',
  );
}

const PASSWORD = 'Verify!2026-pass';

describeDb(
  'OPS-072 pharmacist license_number lifecycle (real HTTP + DB)',
  () => {
    let app: INestApplication;
    let db: DataSource;
    let seq = 0;
    const RUN = Date.now().toString(36);

    const createdUserIds: string[] = [];
    const createdLicenses: string[] = [];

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
        // FK-safe: profile & registration channel rows first, then the users.
        for (const license of createdLicenses) {
          await db.query(
            `DELETE FROM user_profiles.pharmacists WHERE license_number = $1`,
            [license],
          );
        }
        for (const user_id of createdUserIds) {
          await db.query(
            `DELETE FROM user_profiles.pharmacists WHERE user_id = $1`,
            [user_id],
          );
          await db.query(
            `DELETE FROM auth.provider_registration_channels WHERE user_id = $1`,
            [user_id],
          );
          await db.query(`DELETE FROM auth.users WHERE user_id = $1`, [
            user_id,
          ]);
        }
      } finally {
        await app.close();
      }
    });

    /** the REAL registration path — no profile row is created by design */
    async function registerPharmacist(
      label: string,
    ): Promise<{ token: string; user_id: string }> {
      seq += 1;
      const email = `ops072-${RUN}-${label}-${seq}@verify.local`;
      const phone = `+3279${RUN.slice(-6)}${String(seq).padStart(3, '0')}`;

      const reg = await request(app.getHttpServer())
        .post('/auth/register/pharmacist')
        .send({ email, phone_number: phone, password: PASSWORD });
      if (![200, 201].includes(reg.status)) {
        throw new Error(
          `register failed: ${reg.status} ${JSON.stringify(reg.body)}`,
        );
      }

      const login = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email, password: PASSWORD });
      if (login.status !== 200) {
        throw new Error(
          `login failed: ${login.status} ${JSON.stringify(login.body)}`,
        );
      }

      const userRow = (
        (await db.query(`SELECT user_id FROM auth.users WHERE email = $1`, [
          email,
        ])) as Array<{
          user_id: string;
        }>
      )[0];
      createdUserIds.push(userRow.user_id);

      return { token: login.body.access_token, user_id: userRow.user_id };
    }

    const dbProfile = async (user_id: string) =>
      (
        (await db.query(
          `SELECT first_name, last_name, license_number FROM user_profiles.pharmacists WHERE user_id = $1`,
          [user_id],
        )) as Array<{
          first_name: string;
          last_name: string;
          license_number: string;
        }>
      )[0] ?? null;

    it('a freshly registered pharmacist has NO profile row (the documented registration gap)', async () => {
      const p1 = await registerPharmacist('gap');
      const row = await dbProfile(p1.user_id);
      expect(row).toBeNull(); // no row: the documented registration gap
    });

    it('GET before first save → 404 (existing contract preserved)', async () => {
      const p1 = await registerPharmacist('pre404');
      const res = await request(app.getHttpServer())
        .get('/pharmacist/profile/me')
        .set('Authorization', `Bearer ${p1.token}`);
      expect(res.status).toBe(404);
    });

    it('create without identity names → 400 (the server never fabricates placeholder names)', async () => {
      const p1 = await registerPharmacist('noNames');
      const res = await request(app.getHttpServer())
        .patch('/pharmacist/profile/me')
        .set('Authorization', `Bearer ${p1.token}`)
        .send({ license_number: `LIC-${RUN}-nonames` });
      expect(res.status).toBe(400);
    });

    it('WRITE→READ: PATCH (create-if-absent) persists license_number; GET and a DIRECT DB SELECT agree', async () => {
      const p1 = await registerPharmacist('persist');
      const license = `LIC-OPS072-${RUN}-persist`;

      const created = await request(app.getHttpServer())
        .patch('/pharmacist/profile/me')
        .set('Authorization', `Bearer ${p1.token}`)
        .send({
          first_name: 'زهرا',
          last_name: 'کاویانی',
          license_number: license,
        });
      expect([200, 201]).toContain(created.status);
      expect(created.body.license_number).toBe(license);
      createdLicenses.push(license);

      // read path 1: the API
      const read = await request(app.getHttpServer())
        .get('/pharmacist/profile/me')
        .set('Authorization', `Bearer ${p1.token}`);
      expect(read.status).toBe(200);
      expect(read.body.license_number).toBe(license);
      expect(read.body.first_name).toBe('زهرا');

      // read path 2: DIRECT DB — the persistence proof
      const row = await dbProfile(p1.user_id);
      expect(row).not.toBeNull();
      expect(row.license_number).toBe(license);
      expect(row.first_name).toBe('زهرا');
      expect(row.last_name).toBe('کاویانی');
    });

    it('a SECOND pharmacist cannot claim the same license → 409 (UNIQUE surfaced honestly)', async () => {
      const p1 = await registerPharmacist('dupA');
      const p2 = await registerPharmacist('dupB');
      const license = `LIC-OPS072-${RUN}-dup`;

      const first = await request(app.getHttpServer())
        .patch('/pharmacist/profile/me')
        .set('Authorization', `Bearer ${p1.token}`)
        .send({ first_name: 'الف', last_name: 'ب', license_number: license });
      expect([200, 201]).toContain(first.status);
      createdLicenses.push(license);

      const second = await request(app.getHttpServer())
        .patch('/pharmacist/profile/me')
        .set('Authorization', `Bearer ${p2.token}`)
        .send({ first_name: 'ج', last_name: 'د', license_number: license });
      expect(second.status).toBe(409);

      // and no phantom row for the loser
      const row = await dbProfile(p2.user_id);
      expect(row).toBeNull();
    });

    it('401 without a token', async () => {
      const res = await request(app.getHttpServer()).get(
        '/pharmacist/profile/me',
      );
      expect(res.status).toBe(401);
    });
  },
);
