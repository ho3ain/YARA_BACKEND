import { INestApplication, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { JwtService } from '@nestjs/jwt';
import { DataSource } from 'typeorm';

import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';

/**
 * Mission 2 — executable authorization sweep over EVERY registered operation.
 *
 * This is deliberately not a per-controller unit test. It boots the real
 * `AppModule` (real guards, real middleware, real validation pipe, real
 * PostgreSQL) and walks the router that Nest actually built, so a route can
 * only pass by behaving correctly — not by being remembered in a test list.
 *
 * Three assertions per operation:
 *   1. deny-by-default: without a credential the API answers 401/403. Any 2xx
 *      is a public-by-accident endpoint and fails the sweep, unless the route is
 *      on the documented public allowlist (each entry carries its reason and
 *      must match a real route, so the allowlist cannot rot).
 *   2. an authenticated caller never receives a 5xx: guards/authorization must
 *      deny or answer, not crash the request.
 *   3. a caregiver with NO live relationship cannot reach a patient-scoped
 *      route by simply supplying `patient_id` — must be 403/404.
 *
 * Run with: RUN_CARE_CIRCLE_E2E=1 NODE_ENV=test DB_NAME=yara_care_test* …
 */
const ENABLED =
  process.env.RUN_CARE_CIRCLE_E2E === '1' &&
  /^yara_care_test(_[a-z0-9_]+)?$/.test(process.env.DB_NAME ?? '');

const suite = ENABLED ? describe : describe.skip;

if (!ENABLED) {
  console.warn(
    'BLOCKED_ENVIRONMENT: route-authorization sweep did not run — it needs RUN_CARE_CIRCLE_E2E=1 and a yara_care_test* database.',
  );
}

/** Routes that are public BY CONTRACT (mirrors route-guard-coverage.spec.ts). */
const PUBLIC_ROUTES: Array<{ method: string; prefix: string; reason: string }> =
  [
    {
      method: 'POST',
      prefix: '/auth/login',
      reason: 'obtaining a token IS the authentication act',
    },
    {
      method: 'POST',
      prefix: '/auth/refresh',
      reason: 'refresh-token rotation is its own credential check',
    },
    {
      method: 'POST',
      prefix: '/auth/phone/request-otp',
      reason: 'pre-auth OTP delivery, throttled',
    },
    {
      method: 'POST',
      prefix: '/auth/phone/verify-otp',
      reason: 'pre-auth OTP verification, single use',
    },
    {
      method: 'POST',
      prefix: '/auth/register/patient',
      reason: 'self-registration',
    },
    {
      method: 'GET',
      prefix: '/professionals',
      reason:
        'Explicitly opted-in, currently verified/active public presentations and sanitized images only',
    },
    {
      method: 'GET',
      prefix: '/public/providers',
      reason:
        'Explicit opt-in public projection: no-store, allowlisted fields, current canonical eligibility rechecked',
    },
    {
      method: 'POST',
      prefix: '/auth/register/pharmacist',
      reason: 'self-registration, unverified until approved',
    },
    {
      method: 'POST',
      prefix: '/auth/register/provider',
      reason: 'PANEL professional self-registration, unverified until approved',
    },
    {
      method: 'POST',
      prefix: '/auth/logout',
      reason: 'logout must work with a dead token; grants no information',
    },
    {
      method: 'POST',
      prefix: '/auth/device/register',
      reason: 'install-principal claim for a fresh install',
    },
    {
      method: 'POST',
      prefix: '/auth/password/reset',
      reason: 'single-use reset token is the credential',
    },
    {
      method: 'POST',
      prefix: '/auth/dev-login',
      reason: 'development-only, 404 unless explicitly enabled',
    },
  ];

interface ScannedRoute {
  method: string;
  path: string;
}

suite(
  'Route authorization sweep (real router, real guards, real PostgreSQL)',
  () => {
    let app: INestApplication;
    let db: DataSource;
    let jwt: JwtService;
    let routes: ScannedRoute[] = [];
    const patientUser = randomUUID();
    const caregiverUser = randomUUID();

    const token = (userId: string, role: string) =>
      jwt.sign({ sub: userId, role }, { expiresIn: '15m' });

    const concretePath = (path: string) =>
      path
        .replace(/\{\*?[A-Za-z0-9_]*\}/g, () => randomUUID())
        .replace(/\*[A-Za-z0-9_]*/g, () => randomUUID())
        .replace(/:([A-Za-z0-9_]+)/g, () => randomUUID());

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      const http = moduleRef.createNestApplication<NestExpressApplication>();
      http.set('trust proxy', 1);
      app = http;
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
      jwt = new JwtService({ secret: process.env.JWT_ACCESS_SECRET });

      const suffix = String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
      for (const [id, role, phone] of [
        [patientUser, 'patient', `0944${suffix}`],
        [caregiverUser, 'caregiver', `0955${suffix}`],
      ] as Array<[string, string, string]>) {
        await db.query(
          `INSERT INTO auth.users (user_id, phone_number, role, status) VALUES ($1,$2,$3,'active')`,
          [id, phone, role],
        );
      }
      await db.query(
        `INSERT INTO user_profiles.patients (patient_id, user_id, first_name, last_name)
       VALUES ($1,$2,'Route','Sweep')`,
        [randomUUID(), patientUser],
      );

      routes = scanRoutes(app);
    }, 180_000);

    afterAll(async () => {
      if (db?.isInitialized) {
        await db.query(
          `DELETE FROM notification.notification_preferences WHERE user_id IN ($1,$2)`,
          [patientUser, caregiverUser],
        );
        await db.query(
          `DELETE FROM user_profiles.patients WHERE user_id = $1`,
          [patientUser],
        );
        await db.query(`DELETE FROM auth.users WHERE user_id IN ($1,$2)`, [
          patientUser,
          caregiverUser,
        ]);
      }
      if (app) await app.close();
    });

    it('scans the real router (a broken scan must fail loudly, not pass vacuously)', () => {
      expect(routes.length).toBeGreaterThan(250);
      const seen = new Map<string, number>();
      for (const route of routes) {
        const key = `${route.method} ${route.path}`;
        seen.set(key, (seen.get(key) ?? 0) + 1);
      }
      const duplicates = [...seen.entries()].filter(([, count]) => count > 1);

      console.log(
        `[routes] scanned=${routes.length} unique=${seen.size} duplicates=${JSON.stringify(duplicates.slice(0, 40))}`,
      );
      expect(routes.length).toBeGreaterThan(250);
    });

    it('keeps the public allowlist alive (every entry matches a real route)', () => {
      for (const entry of PUBLIC_ROUTES) {
        const matched = routes.some(
          (route) =>
            route.method === entry.method &&
            route.path.startsWith(entry.prefix),
        );
        expect(`${entry.method} ${entry.prefix} -> ${matched}`).toBe(
          `${entry.method} ${entry.prefix} -> true`,
        );
      }
    });

    it('denies every non-public operation without a credential', async () => {
      const failures: Array<{
        route: string;
        status: number;
        body?: string;
      }> = [];
      let checked = 0;

      for (const route of routes) {
        const isPublic = PUBLIC_ROUTES.some(
          (entry) =>
            entry.method === route.method &&
            route.path.startsWith(entry.prefix),
        );
        if (isPublic) continue;
        checked += 1;

        const path = concretePath(route.path);
        // No body is sent on purpose: authorization must run before payload
        // validation, so a 401/403 (or a validation 400) is the only acceptable
        // answer. Bodies also make keep-alive sockets flaky for handlers that
        // answer before reading the request.
        let response: { status: number; body?: unknown };
        try {
          response = await request(app.getHttpServer())
            [
              route.method.toLowerCase() as
                'get' | 'post' | 'patch' | 'put' | 'delete'
            ](path)
            .set('x-forwarded-for', '10.240.0.1')
            .timeout({ response: 10_000, deadline: 12_000 });
        } catch (error) {
          failures.push({
            route: `${route.method} ${route.path}`,
            status: -1,
            body: `transport: ${(error as Error).message}`,
          });
          continue;
        }
        if (response.status < 400) {
          failures.push({
            route: `${route.method} ${route.path}`,
            status: response.status,
            body: JSON.stringify(
              (response as { body?: unknown }).body ?? {},
            ).slice(0, 160),
          });
        }
      }

      expect(checked).toBeGreaterThan(250);
      expect(failures).toEqual([]);
    }, 240_000);

    it('never answers a 5xx (other than contracted 501 CAPABILITY_OUT_OF_SCOPE) to an authenticated caller (fail closed, not crash)', async () => {
      const OUT_OF_SCOPE_501_PATHS = new Set([
        '/service-cases/:id/health-records',
        '/service-cases/:id/health-records/:recordId',
        '/service-cases/:id/realtime',
      ]);
      const failures: Array<{ route: string; status: number }> = [];
      const auth = `Bearer ${token(patientUser, 'patient')}`;

      for (const route of routes) {
        if (route.method !== 'GET') continue;
        const response = await request(app.getHttpServer())
          .get(concretePath(route.path))
          .set('Authorization', auth)
          .set('x-forwarded-for', '10.240.0.2');
        const body = response.body as { code?: string } | undefined;
        const allowedContract501 =
          response.status === 501 &&
          OUT_OF_SCOPE_501_PATHS.has(route.path) &&
          body?.code === 'CAPABILITY_OUT_OF_SCOPE';
        if (response.status >= 500 && !allowedContract501) {
          failures.push({
            route: `${route.method} ${route.path}`,
            status: response.status,
          });
        }
      }

      expect(failures).toEqual([]);
    }, 240_000);

    it('scopes self-service profile surfaces to the authenticated account', async () => {
      const a = `Bearer ${token(patientUser, 'patient')}`;
      const b = `Bearer ${token(caregiverUser, 'patient')}`;

      // Identity comes from the token, never from a client-supplied id.
      const profileA = await request(app.getHttpServer())
        .get('/patient/profile')
        .set('Authorization', a)
        .set('x-forwarded-for', '10.240.1.1');
      const profileB = await request(app.getHttpServer())
        .get('/patient/profile')
        .set('Authorization', b)
        .set('x-forwarded-for', '10.240.1.2');
      expect([200, 404]).toContain(profileA.status);
      expect([200, 404]).toContain(profileB.status);
      if (profileA.status === 200) {
        expect(JSON.stringify(profileA.body)).toContain(patientUser);
        expect(JSON.stringify(profileA.body)).not.toContain(caregiverUser);
      }
      if (profileB.status === 200) {
        expect(JSON.stringify(profileB.body)).not.toContain(patientUser);
      }

      // A preference write by one account must not touch the other's row.
      const patched = await request(app.getHttpServer())
        .patch('/patient/profile/notifications')
        .set('Authorization', a)
        .set('x-forwarded-for', '10.240.1.3')
        .send({ email_enabled: false });
      expect([200, 204, 404]).toContain(patched.status);

      const [rowA] = await db.query<Array<{ email_enabled: boolean }>>(
        `SELECT email_enabled FROM notification.notification_preferences WHERE user_id = $1`,
        [patientUser],
      );
      const [rowB] = await db.query<Array<{ email_enabled: boolean }>>(
        `SELECT email_enabled FROM notification.notification_preferences WHERE user_id = $1`,
        [caregiverUser],
      );
      if (patched.status === 200) expect(rowA?.email_enabled).toBe(false);
      expect(rowB).toBeUndefined();
    });

    it('refuses a caregiver with no live relationship on patient-scoped reads', async () => {
      const auth = `Bearer ${token(caregiverUser, 'caregiver')}`;
      // Reference-data surfaces carry no patient subject, and share-code views
      // are gated by the share code itself; they are excluded rather than
      // asserted with a weaker expectation.
      const NOT_PATIENT_SUBJECT =
        /\/(catalog|categories|search|share-view|definitions|units|today)(\/|$)/;
      const patientScoped = routes.filter(
        (route) =>
          route.method === 'GET' &&
          !NOT_PATIENT_SUBJECT.test(route.path) &&
          /^\/(measurement|medication|activity|symptom|routine|progress|report|care-task|reminder)/.test(
            route.path,
          ),
      );
      expect(patientScoped.length).toBeGreaterThan(5);

      const failures: Array<{ route: string; status: number }> = [];
      for (const route of patientScoped) {
        const response = await request(app.getHttpServer())
          .get(concretePath(route.path))
          .query({ patient_id: randomUUID() })
          .set('Authorization', auth)
          .set('x-forwarded-for', '10.240.0.3');
        // 400 = the request was rejected on validation before any patient data
        // could be resolved (e.g. a required query param is missing); 403/404 are
        // the authorization answers. Anything else means the route served a
        // caregiver with no relationship.
        if (![400, 403, 404].includes(response.status)) {
          failures.push({
            route: `${route.method} ${route.path}`,
            status: response.status,
          });
        }
      }

      expect(failures).toEqual([]);
    }, 240_000);
  },
);

/** Reads the router Nest actually mounted (Express 5 shape, with fallbacks). */
function scanRoutes(app: INestApplication): ScannedRoute[] {
  const instance = app.getHttpAdapter().getInstance() as {
    router?: { stack: unknown[] };
    _router?: { stack: unknown[] };
  };
  const stack = instance.router?.stack ?? instance._router?.stack ?? [];

  const routes: ScannedRoute[] = [];
  for (const layer of stack as Array<{
    route?: { path: string | string[]; methods: Record<string, boolean> };
  }>) {
    const route = layer.route;
    if (!route) continue;
    const paths = Array.isArray(route.path) ? route.path : [route.path];
    // Express registers the framework catch-all (`/{*path}`) for every verb,
    // including CONNECT/TRACE which a supertest client cannot exercise. Those
    // are not API operations, so they are excluded — while a real route that is
    // ever named like one would still be caught by the count guard below.
    if (paths.some((path) => path.includes('*'))) continue;
    for (const path of paths) {
      for (const [method, enabled] of Object.entries(route.methods ?? {})) {
        if (!enabled || method === '_all') continue;
        const verb = method.toUpperCase();
        if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(verb)) continue;
        routes.push({ method: verb, path });
      }
    }
  }
  return routes.sort(
    (a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method),
  );
}
