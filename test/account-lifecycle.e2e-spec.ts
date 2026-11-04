import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request from 'supertest';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';

import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { readExportPolicy } from '../src/modules/account-data/account-data.config';
import { ERASE_CONFIRM_PHRASE } from '../src/modules/account-data/dto/erase-account-data.dto';

/**
 * The parts of the product that are not content: the guest installation, the export
 * allowance, the merge that happens when a guest registers, the consent record, and the
 * erasure. These are the flows where a wrong answer is a privacy or money bug rather
 * than a bad card, so they are driven over real HTTP against real rows: the app module
 * is compiled, the guards and the validation pipe run, and every expectation below is
 * read back from PostgreSQL rather than from a stub.
 *
 * Requires a database; without one the file says so out loud instead of passing:
 *
 *   DB_HOST=… DB_NAME=… DB_USERNAME=… DB_PASSWORD=… DB_SYNCHRONIZE=true \
 *   REDIS_HOST=127.0.0.1 JWT_ACCESS_SECRET=… JWT_REFRESH_SECRET=… MEDICAL_DATA_KEY=<64 hex> \
 *   npm run test:e2e -- test/account-lifecycle.e2e-spec.ts
 */
const DB_READY = Boolean(process.env.DB_HOST && process.env.DB_NAME);
const describeDb = DB_READY ? describe : describe.skip;

if (!DB_READY) {
  // eslint-disable-next-line no-console
  console.warn(
    'BLOCKED_ENVIRONMENT: account-lifecycle e2e did not run — DB_HOST/DB_NAME are not set.',
  );
}

/** Test-only password for throwaway accounts created in the test database. */
const PASSWORD = process.env.CONTENT_E2E_PASSWORD ?? 'Verify!2026-pass';

type Actor = { email: string; token: string; user_id: string };

describeDb(
  'guest, export, consent and erasure over HTTP (real PostgreSQL)',
  () => {
    let app: INestApplication;
    let db: DataSource;
    let seq = 0;
    const createdUsers: string[] = [];
    const createdPrincipals: string[] = [];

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
    });

    afterAll(async () => {
      // Leave nothing behind for the next run: jobs first (they point at the rows below),
      // then the principals, then the accounts.
      for (const principal of createdPrincipals) {
        await db.query(
          `DELETE FROM auth.data_export_jobs WHERE principal_id = $1`,
          [principal],
        );
        await db.query(
          `DELETE FROM auth.device_principals WHERE principal_id = $1`,
          [principal],
        );
      }
      for (const user of createdUsers) {
        await db.query(`DELETE FROM auth.data_export_jobs WHERE user_id = $1`, [
          user,
        ]);
        await db.query(`DELETE FROM auth.users WHERE user_id = $1`, [user]);
      }
      await app.close();
    });

    async function seedUser(role = 'patient'): Promise<Actor> {
      seq += 1;
      const email = `lifecycle-${seq}@mobile.local`;
      const salt = '13'.repeat(16);
      const user_id = (
        (await db.query(
          `INSERT INTO auth.users (phone_number, email, password_hash, salt, role, status, onboarding_completed, preferred_language)
         VALUES ($1, $2, $3, $4, $5, 'active', true, 'fa') RETURNING user_id`,
          [
            `+320000${seq}`,
            email,
            await bcrypt.hash(PASSWORD + salt, 4),
            salt,
            role,
          ],
        )) as Array<{ user_id: string }>
      )[0]!.user_id;
      createdUsers.push(user_id);

      const res = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email, password: PASSWORD });
      if (res.status !== 200) {
        throw new Error(
          `login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`,
        );
      }
      return { email, token: res.body.access_token, user_id };
    }

    async function registerInstall(): Promise<{
      principal_id: string;
      secret: string;
    }> {
      const secret = randomBytes(32).toString('hex');
      const res = await request(app.getHttpServer())
        .post('/auth/device/register')
        .send({
          secret,
          platform: 'android',
          app_version: 'e2e',
        });
      expect([200, 201]).toContain(res.status);
      const principal_id = String(res.body.principal_id);
      createdPrincipals.push(principal_id);
      return { principal_id, secret };
    }

    const as = (token: string) => ({ Authorization: `Bearer ${token}` });
    const asInstall = (actor: { principal_id: string; secret: string }) => ({
      'X-Install-Principal': actor.principal_id,
      'X-Install-Secret': actor.secret,
    });

    // ------------------------------------------------------------------ guest
    it('gives an installation an identity that survives a restart, and only one', async () => {
      const install = await registerInstall();
      const again = await request(app.getHttpServer())
        .post('/auth/device/register')
        .send({
          secret: install.secret,
          platform: 'android',
          app_version: 'e2e',
        });
      expect(again.status).toBe(200);
      expect(String(again.body.principal_id)).toBe(install.principal_id);
      expect(again.body.created).toBe(false);
    });

    it('answers the guest quota from the server policy, not from a number the client holds', async () => {
      const install = await registerInstall();
      const res = await request(app.getHttpServer())
        .get('/account/export/status')
        .set(asInstall(install));

      expect(res.status).toBe(200);
      expect(res.body.identity).toBe('device');
      expect(Number(res.body.limit)).toBe(readExportPolicy().guestLimit);
      expect(Number(res.body.used)).toBe(0);
      expect(Number(res.body.remaining)).toBe(readExportPolicy().guestLimit);
      expect(res.body.allowed).toBe(true);
      expect(res.body.reason).toBe('ok');
    });

    it('refuses to answer a data-portability call with no identity at all', async () => {
      const res = await request(app.getHttpServer()).get(
        '/account/export/status',
      );
      expect(res.status).toBe(401);
      expect(res.body.code ?? res.body.error?.code).toBe(
        'AUTH_OR_INSTALL_REQUIRED',
      );
    });

    it('treats a copied principal id as nothing without its secret', async () => {
      const install = await registerInstall();
      const res = await request(app.getHttpServer())
        .get('/account/export/status')
        .set({
          'X-Install-Principal': install.principal_id,
          'X-Install-Secret': 'deadbeef',
        });
      expect(res.status).toBe(401);
      expect(res.body.code ?? res.body.error?.code).toBe('BAD_INSTALL_SECRET');
    });

    // ------------------------------------------------------------------ export limit
    it('spends the guest allowance from rows, blocks the next request, and sends the reader to registration', async () => {
      const install = await registerInstall();
      const policy = readExportPolicy();

      // The allowance is counted from `auth.data_export_jobs`; inserting the rows is how
      // the same state is produced without a mail transport in the test environment.
      for (let i = 0; i < policy.guestLimit; i += 1) {
        await db.query(
          `INSERT INTO auth.data_export_jobs (principal_id, recipient_email, format, status)
         VALUES ($1, $2, 'csv', 'pending') -- CHECK requires lowercase`,
          [install.principal_id, `guest${i}@mobile.local`],
        );
      }

      const status = await request(app.getHttpServer())
        .get('/account/export/status')
        .set(asInstall(install));
      expect(status.body.used).toBe(policy.guestLimit);
      expect(Number(status.body.remaining)).toBe(0);
      expect(status.body.allowed).toBe(false);
      expect(status.body.reason).toBe('limit_reached');
      expect(status.body.requires_registration).toBe(true);

      const refused = await request(app.getHttpServer())
        .post('/account/export/csv')
        .set(asInstall(install))
        .send({ email: 'guest@mobile.local' });
      expect(refused.status).toBe(429);
      expect(refused.body.code).toBe('EXPORT_LIMIT_REACHED');

      // Another installation is not punished for this one's spending: the count is per
      // principal, which is what makes a reinstall useless as a bypass rather than a
      // way to hand out infinite exports.
      const other = await registerInstall();
      const fresh = await request(app.getHttpServer())
        .get('/account/export/status')
        .set(asInstall(other));
      expect(Number(fresh.body.used)).toBe(0);
      expect(fresh.body.allowed).toBe(true);
    });

    it('carries a spent guest allowance into the account it registers, instead of resetting it', async () => {
      const install = await registerInstall();
      const policy = readExportPolicy();
      for (let i = 0; i < 2; i += 1) {
        await db.query(
          `INSERT INTO auth.data_export_jobs (principal_id, recipient_email, format, status)
         VALUES ($1, $2, 'csv', 'pending') -- CHECK requires lowercase`,
          [install.principal_id, `merge${i}@mobile.local`],
        );
      }
      const user = await seedUser();

      const linked = await request(app.getHttpServer())
        .post('/auth/device/link')
        .set(as(user.token))
        .send({
          principal_id: install.principal_id,
          install_secret: install.secret,
        });
      expect(linked.status).toBe(200);
      expect(linked.body.linked).toBe(true);

      const status = await request(app.getHttpServer())
        .get('/account/export/status')
        .set(as(user.token));
      expect(status.body.identity).toBe('account');
      expect(Number(status.body.used)).toBe(2);
      expect(Number(status.body.limit)).toBe(policy.accountLimit);

      // And the merge cannot be repeated onto somebody else's account.
      const other = await seedUser();
      const steal = await request(app.getHttpServer())
        .post('/auth/device/link')
        .set(as(other.token))
        .send({
          principal_id: install.principal_id,
          install_secret: install.secret,
        });
      expect(steal.status).toBe(409);
      expect(steal.body.code ?? steal.body.error?.code).toBe(
        'INSTALL_ALREADY_LINKED',
      );
    });

    it('requires proof of the installation secret before linking a principal ID to an account', async () => {
      const install = await registerInstall();
      const attacker = await seedUser();
      const missingSecret = await request(app.getHttpServer())
        .post('/auth/device/link')
        .set(as(attacker.token))
        .send({ principal_id: install.principal_id });
      expect(missingSecret.status).toBe(401);

      const wrongSecret = await request(app.getHttpServer())
        .post('/auth/device/link')
        .set(as(attacker.token))
        .set('X-Install-Secret', randomBytes(32).toString('hex'))
        .send({ principal_id: install.principal_id });
      expect(wrongSecret.status).toBe(401);

      // A caller cannot prove possession by echoing the id in the body either.
      const bodyOnlySecret = await request(app.getHttpServer())
        .post('/auth/device/link')
        .set(as(attacker.token))
        .send({
          principal_id: install.principal_id,
          install_secret: 'f'.repeat(64),
        });
      expect(bodyOnlySecret.status).toBe(401);

      const [before] = (await db.query(
        'SELECT linked_user_id FROM auth.device_principals WHERE principal_id = $1',
        [install.principal_id],
      )) as Array<{ linked_user_id: string | null }>;
      expect(before.linked_user_id).toBeNull();

      const owner = await seedUser();
      const claimed = await request(app.getHttpServer())
        .post('/auth/device/link')
        .set(as(owner.token))
        .set('X-Install-Secret', install.secret)
        .send({
          principal_id: install.principal_id,
          install_secret: install.secret,
        });
      expect(claimed.status).toBe(200);
      expect(claimed.body.linked).toBe(true);
      const [after] = (await db.query(
        'SELECT linked_user_id FROM auth.device_principals WHERE principal_id = $1',
        [install.principal_id],
      )) as Array<{ linked_user_id: string | null }>;
      expect(after.linked_user_id).toBe(owner.user_id);
    });

    it('atomically links a shared-secret installation to only one account under concurrent claims', async () => {
      const install = await registerInstall();
      const first = await seedUser();
      const second = await seedUser();
      await db.query(
        `INSERT INTO auth.data_export_jobs (principal_id, recipient_email, format, status)
       VALUES ($1, 'race@mobile.local', 'csv', 'pending')`,
        [install.principal_id],
      );
      const claim = (token: string) =>
        request(app.getHttpServer())
          .post('/auth/device/link')
          .set(as(token))
          .set('X-Install-Secret', install.secret)
          .send({ principal_id: install.principal_id });
      const responses = await Promise.all([
        claim(first.token),
        claim(second.token),
      ]);
      expect(responses.map((response) => response.status).sort()).toEqual([
        200, 409,
      ]);
      expect(
        responses.filter((response) => response.body.linked === true),
      ).toHaveLength(1);
      const loser = responses.find((response) => response.status === 409);
      expect(loser?.body.code ?? loser?.body.error?.code).toBe(
        'INSTALL_ALREADY_LINKED',
      );
      const [state] = (await db.query(
        `SELECT p.linked_user_id, j.user_id AS export_owner
       FROM auth.device_principals p JOIN auth.data_export_jobs j USING (principal_id)
       WHERE p.principal_id = $1`,
        [install.principal_id],
      )) as Array<{ linked_user_id: string; export_owner: string }>;
      expect([first.user_id, second.user_id]).toContain(state.linked_user_id);
      expect(state.export_owner).toBe(state.linked_user_id);
    });

    it('will not link an installation to an account without proof of the account', async () => {
      const install = await registerInstall();
      const res = await request(app.getHttpServer())
        .post('/auth/device/link')
        .send({ principal_id: install.principal_id });
      expect(res.status).toBe(401);
    });

    // ------------------------------------------------------------------ settings
    it('persists a content-setting change and does not apply it to another account', async () => {
      const a = await seedUser();
      const b = await seedUser();

      const before = await request(app.getHttpServer())
        .get('/content/settings')
        .set(as(a.token));
      expect(before.status).toBe(200);

      const updated = await request(app.getHttpServer())
        .post('/content/settings')
        .set(as(a.token))
        .send({ personalization_enabled: false });
      expect([200, 201]).toContain(updated.status);

      const after = await request(app.getHttpServer())
        .get('/content/settings')
        .set(as(a.token));
      expect(after.body.personalization_enabled).toBe(false);

      const untouched = await request(app.getHttpServer())
        .get('/content/settings')
        .set(as(b.token));
      expect(untouched.body.personalization_enabled).not.toBe(false);

      const row = (await db.query(
        `SELECT personalization_enabled FROM content.content_user_settings WHERE user_id = $1`,
        [a.user_id],
      )) as Array<{ personalization_enabled: boolean }>;
      expect(row[0]!.personalization_enabled).toBe(false);
    });

    // ------------------------------------------------------------------ consents
    it('records a consent decision with its version, source and time, and records the withdrawal too', async () => {
      const user = await seedUser();

      const granted = await request(app.getHttpServer())
        .put('/account/consents')
        .set(as(user.token))
        .send({
          changes: [
            { purpose: 'analytics', granted: true, policy_version: 'v1.1' },
          ],
          source: 'settings',
        });
      expect(granted.status).toBe(200);
      expect(granted.body.policy_version).toBeTruthy();
      const analytics = (
        granted.body.consents as Array<Record<string, unknown>>
      ).find((row) => row.purpose === 'analytics');
      expect(analytics).toBeDefined();
      expect(analytics!.granted).toBe(true);
      expect(
        String(analytics!.policy_version ?? analytics!.version ?? ''),
      ).toContain('v1.1');

      const read = await request(app.getHttpServer())
        .get('/account/consents')
        .set(as(user.token));
      const same = (read.body.consents as Array<Record<string, unknown>>).find(
        (row) => row.purpose === 'analytics',
      );
      expect(same!.granted).toBe(true);

      const withdrawn = await request(app.getHttpServer())
        .put('/account/consents')
        .set(as(user.token))
        .send({
          changes: [
            { purpose: 'analytics', granted: false, policy_version: 'v1.1' },
          ],
          source: 'settings',
        });
      const after = (
        withdrawn.body.consents as Array<Record<string, unknown>>
      ).find((row) => row.purpose === 'analytics');
      expect(after!.granted).toBe(false);
    });

    it('refuses to record consent about a policy version the reader was not shown', async () => {
      const user = await seedUser();
      const res = await request(app.getHttpServer())
        .put('/account/consents')
        .set(as(user.token))
        .send({
          changes: [
            { purpose: 'analytics', granted: true, policy_version: '' },
          ],
          source: 'settings',
        });
      expect(res.status).toBe(400);
    });

    // ------------------------------------------------------------------ erasure
    it('erases the rows an account owns when the confirmation and password are both right', async () => {
      const user = await seedUser();
      const survivor = await seedUser();

      // Real ownership rows, written the way the app writes them.
      await db.query(
        `INSERT INTO content.content_user_settings (user_id, personalization_enabled)
       VALUES ($1, false) ON CONFLICT (user_id) DO UPDATE SET personalization_enabled = false`,
        [user.user_id],
      );
      await db.query(
        `INSERT INTO content.content_user_settings (user_id, personalization_enabled)
       VALUES ($1, true) ON CONFLICT (user_id) DO UPDATE SET personalization_enabled = true`,
        [survivor.user_id],
      );

      const preview = await request(app.getHttpServer())
        .post('/account/data/erase?preview=1')
        .set(as(user.token))
        .send({ confirm_text: ERASE_CONFIRM_PHRASE, password: PASSWORD });
      expect(preview.status).toBe(200);

      const wrongPhrase = await request(app.getHttpServer())
        .post('/account/data/erase')
        .set(as(user.token))
        .send({ confirm_text: 'حذف', password: PASSWORD });
      expect(wrongPhrase.status).toBeGreaterThanOrEqual(400);

      const erased = await request(app.getHttpServer())
        .post('/account/data/erase')
        .set(as(user.token))
        .send({ confirm_text: ERASE_CONFIRM_PHRASE, password: PASSWORD });
      expect(erased.status).toBe(200);

      const accounts = (await db.query(
        `SELECT COUNT(*)::int AS n FROM auth.users WHERE user_id = $1`,
        [user.user_id],
      )) as Array<{ n: number }>;
      expect(Number(accounts[0]!.n)).toBe(0);
      const orphans = (await db.query(
        `SELECT COUNT(*)::int AS n FROM content.content_user_settings WHERE user_id = $1`,
        [user.user_id],
      )) as Array<{ n: number }>;
      expect(Number(orphans[0]!.n)).toBe(0);

      // The neighbour is untouched, and so is its data — erasure is per account.
      const kept = (await db.query(
        `SELECT COUNT(*)::int AS n FROM content.content_user_settings WHERE user_id = $1`,
        [survivor.user_id],
      )) as Array<{ n: number }>;
      expect(Number(kept[0]!.n)).toBe(1);
    });

    it('requires a second factor for erasure rather than trusting the token alone', async () => {
      const user = await seedUser();
      const res = await request(app.getHttpServer())
        .post('/account/data/erase')
        .set(as(user.token))
        .send({ confirm_text: ERASE_CONFIRM_PHRASE });
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
      const still = (await db.query(
        `SELECT COUNT(*)::int AS n FROM auth.users WHERE user_id = $1`,
        [user.user_id],
      )) as Array<{ n: number }>;
      expect(Number(still[0]!.n)).toBe(1);
    });
  },
);
