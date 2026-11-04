import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request from 'supertest';
import * as bcrypt from 'bcrypt';
import { createHash } from 'crypto';
import { randomUUID } from 'crypto';
import { JwtService } from '@nestjs/jwt';

import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';

/**
 * Session credential storage, rotation and revocation over real HTTP and a real
 * PostgreSQL row — not a mock.
 *
 * Reproduced defect behind this file: `auth.user_sessions.refresh_token` kept
 * the raw bearer string in a `varchar(255)` column. A 30-day HS256 token that
 * carries a UUID `jti` is ~273 characters; `jsonwebtoken` silently ignores a
 * `length` option, so the stored value was truncated, the token could never be
 * found again (refresh always 401) and it could never be revoked either. The
 * raw row was also directly replayable by anyone who could read the table.
 *
 * Requires an isolated local database whose name starts with `yara_care_test`.
 */
const READY =
  Boolean(process.env.DB_HOST && process.env.DB_NAME) &&
  process.env.DB_HOST === '127.0.0.1' &&
  /^yara_care_test(?:_[a-z0-9_]+)?$/.test(process.env.DB_NAME ?? '') &&
  Boolean(process.env.JWT_REFRESH_SECRET);

const suite = READY ? describe : describe.skip;

if (!READY) {
  // eslint-disable-next-line no-console
  console.warn(
    'BLOCKED_ENVIRONMENT: auth-session-security e2e did not run — set DB_HOST=127.0.0.1 and an isolated DB_NAME starting with yara_care_test.',
  );
}

const PASSWORD = 'Verify!2026-pass';
const sha256 = (value: string) =>
  createHash('sha256').update(value, 'utf8').digest('hex');

suite(
  'refresh-token storage, rotation and revocation (real PostgreSQL)',
  () => {
    let app: INestApplication;
    let db: DataSource;
    let seq = 0;
    const createdUsers: string[] = [];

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
      for (const user of createdUsers) {
        await db.query(`DELETE FROM auth.user_sessions WHERE user_id = $1`, [
          user,
        ]);
        await db.query(`DELETE FROM auth.users WHERE user_id = $1`, [user]);
      }
      await app.close();
    });

    async function seedUser(): Promise<{
      user_id: string;
      email: string;
      token: string;
      refresh: string;
    }> {
      seq += 1;
      const email = `session-${seq}-${Date.now()}@mobile.local`;
      const salt = '17'.repeat(16);
      const [row] = await db.query<Array<{ user_id: string }>>(
        `INSERT INTO auth.users (phone_number, email, password_hash, salt, role, status, onboarding_completed, preferred_language)
       VALUES ($1, $2, $3, $4, 'patient', 'active', true, 'fa') RETURNING user_id`,
        [
          `+3290${seq}${Date.now() % 10000}`,
          email,
          await bcrypt.hash(PASSWORD + salt, 4),
          salt,
        ],
      );
      createdUsers.push(row.user_id);
      const login = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email, password: PASSWORD });
      if (login.status !== 200) {
        throw new Error(`login failed: ${login.status}`);
      }
      const tokens = login.body as {
        access_token: string;
        refresh_token: string;
      };
      return {
        user_id: row.user_id,
        email,
        token: tokens.access_token,
        refresh: tokens.refresh_token,
      };
    }

    it('stores only a digest of the refresh token, never the bearer value', async () => {
      const user = await seedUser();
      const [row] = await db.query<Array<{ refresh_token_hash: string }>>(
        `SELECT refresh_token_hash FROM auth.user_sessions WHERE user_id = $1`,
        [user.user_id],
      );
      expect(row.refresh_token_hash).toBe(sha256(user.refresh));
      expect(row.refresh_token_hash).not.toBe(user.refresh);

      const plaintextColumn = await db.query<Array<{ exists: number }>>(
        `SELECT 1 AS exists FROM information_schema.columns
        WHERE table_schema = 'auth' AND table_name = 'user_sessions' AND column_name = 'refresh_token'`,
      );
      expect(plaintextColumn).toHaveLength(0);
    });

    it('rotates on refresh: the presented token dies and the replacement is stored as a digest', async () => {
      const user = await seedUser();
      const refreshed = await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refresh_token: user.refresh });
      expect(refreshed.status).toBe(200);
      const rotated = refreshed.body as {
        access_token: string;
        refresh_token: string;
      };
      // Same user, same second: without a `jti` the "rotated" token could be
      // byte-identical to the one just revoked (reproduced), which silently
      // re-enables a replay of the presented token. Rotation must always mint a
      // distinct credential.
      expect(rotated.refresh_token).not.toBe(user.refresh);
      const rotatedBody = refreshed.body as { refresh_token: string };

      const replay = await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refresh_token: user.refresh });
      expect(replay.status).toBe(401);

      const rows = await db.query<Array<{ refresh_token_hash: string }>>(
        `SELECT refresh_token_hash FROM auth.user_sessions WHERE user_id = $1`,
        [user.user_id],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].refresh_token_hash).toBe(
        sha256(rotatedBody.refresh_token),
      );

      const stillUsable = await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refresh_token: rotatedBody.refresh_token });
      expect(stillUsable.status).toBe(200);
    });

    it('accepts and revokes a refresh token longer than the old 255-character column', async () => {
      const user = await seedUser();
      const longToken = new JwtService({
        secret: process.env.JWT_REFRESH_SECRET,
      }).sign(
        { sub: user.user_id, role: 'patient', jti: randomUUID() },
        { expiresIn: '30d' },
      );
      expect(longToken.length).toBeGreaterThan(255);

      await db.query(`DELETE FROM auth.user_sessions WHERE user_id = $1`, [
        user.user_id,
      ]);
      await db.query(
        `INSERT INTO auth.user_sessions (user_id, refresh_token_hash, expires_at)
       VALUES ($1, $2, now() + interval '30 days')`,
        [user.user_id, sha256(longToken)],
      );

      const refreshed = await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refresh_token: longToken });
      expect(refreshed.status).toBe(200);
      expect(
        typeof (refreshed.body as { access_token: string }).access_token,
      ).toBe('string');

      const replayed = await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refresh_token: longToken });
      expect(replayed.status).toBe(401);
    });

    it('revokes the session on logout so the refresh token cannot be replayed', async () => {
      const user = await seedUser();
      const loggedOut = await request(app.getHttpServer())
        .post('/auth/logout')
        .send({ refresh_token: user.refresh });
      expect([200, 201]).toContain(loggedOut.status);

      const replay = await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refresh_token: user.refresh });
      expect(replay.status).toBe(401);
      const rows = await db.query<Array<{ session: number }>>(
        `SELECT 1 AS session FROM auth.user_sessions WHERE user_id = $1`,
        [user.user_id],
      );
      expect(rows).toHaveLength(0);
    });

    it('rejects a refresh token signed with the wrong secret and leaves other sessions untouched', async () => {
      const user = await seedUser();
      const forged = new JwtService({ secret: 'not-the-refresh-secret' }).sign(
        { sub: user.user_id, role: 'patient' },
        { expiresIn: '30d' },
      );
      const res = await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refresh_token: forged });
      expect(res.status).toBe(401);

      const stillValid = await request(app.getHttpServer())
        .post('/auth/refresh')
        .send({ refresh_token: user.refresh });
      expect(stillValid.status).toBe(200);
    });
  },
);
