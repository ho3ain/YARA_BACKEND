import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request from 'supertest';
import * as bcrypt from 'bcrypt';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { AppModule } from '../src/app.module';
import { randomUUID } from 'crypto';

/**
 * OPS-063 e2e — the FULL customer journey over real HTTP + real PostgreSQL:
 *
 *   customer creates (with context_page) → idempotent replay → agent queue →
 *   agent INTERNAL note → agent CUSTOMER reply → customer sees reply but
 *   NEVER the INTERNAL note → customer replies → agent resolves → customer
 *   sees RESOLVED — plus the authorization fences: own-tickets-only and
 *   the additive context_page contract (optional; locked vocabulary;
 *   persisted; DB CHECK).
 *
 * Two execution modes over the SAME test bodies (nothing is mocked):
 *  - default (the house pattern, same as content-platform e2e): boot
 *    AppModule in-process; needs DB_* + Redis + JWT secrets;
 *  - JOURNEY_BASE_URL: drive an ALREADY-RUNNING compiled server
 *    (`node dist/src/main.js`) over real HTTP. Fixtures are still seeded
 *    through a direct DataSource — the assertions are identical.
 *
 * Without PostgreSQL the suite says so out loud (BLOCKED_ENVIRONMENT).
 */

// NOTE: `pg` is imported at module-evaluation time ON PURPOSE. Environments
// whose node lacks VM-module support (jest >= 30.5 lazy-require gate) reject
// UNCACHED lazy `require`s that happen between test phases — the driver's
// PlatformTools.load('pg') inside AppModule/DataSource boot is exactly such
// a lazy require. Pre-loading it here keeps the journey runnable everywhere
// without weakening anything.
import 'pg';

const BASE_URL = process.env.JOURNEY_BASE_URL;
const DB_READY = Boolean(process.env.DB_HOST && process.env.DB_NAME);
const describeDb = DB_READY || BASE_URL ? describe : describe.skip;

if (!DB_READY && !BASE_URL) {
  console.warn(
    'BLOCKED_ENVIRONMENT: support-ticket journey e2e did not run — neither JOURNEY_BASE_URL nor DB_HOST/DB_NAME are set.',
  );
}

const PASSWORD = 'Journey!2026-pass';

/**
 * The ONE handling support_team organization. A FIXED id (never random) so
 * SUPPORT_ORG_ID can pin ticket routing to it deterministically — stray
 * active support orgs from other suites can never break the
 * unique-handling-organization rule.
 */
const SUPPORT_ORG_ID = 'b3a1d0c5-4e2f-4a97-8b6d-1c0f2e3a4b5c';
if (!process.env.SUPPORT_ORG_ID) process.env.SUPPORT_ORG_ID = SUPPORT_ORG_ID;

type Actor = { email: string; token: string; user_id: string; role: string };

const nextPhone = () =>
  `+316${Math.floor(10000000 + Math.random() * 89999999)}`;

async function insert(
  db: DataSource,
  table: string,
  values: Record<string, unknown>,
  pk: string,
): Promise<string> {
  const keys = Object.keys(values);
  const sql = `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys
    .map((_, i) => `$${i + 1}`)
    .join(', ')}) RETURNING ${pk}`;
  const rows: Array<Record<string, unknown>> = await db.query(
    sql,
    keys.map((key) => values[key]),
  );
  const first = rows[0];
  return String(first[pk]);
}

/** Assigned in beforeAll — module scope so seedActor can log in. */
let httpCall: HttpCaller;

async function seedActor(
  db: DataSource,
  email: string,
  role: string,
): Promise<Actor> {
  const salt = '22'.repeat(16);
  const user_id = await insert(
    db,
    'auth.users',
    {
      phone_number: nextPhone(),
      email,
      password_hash: await bcrypt.hash(PASSWORD + salt, 4),
      salt,
      role,
      status: 'active',
      onboarding_completed: true,
      preferred_language: 'fa',
    },
    'user_id',
  );
  const res = await httpCall()
    .post('/auth/login')
    .send({ email, password: PASSWORD });
  if (res.status !== 200) {
    throw new Error(
      `login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`,
    );
  }
  return { email, token: body(res).access_token as string, user_id, role };
}

/** Typed view over a supertest JSON body (keeps no-unsafe-* honest). */
type Json = Record<string, unknown>;
const body = (res: request.Response): Json => res.body as Json;

/** Supertest-style caller bound to the in-process app or the remote server. */
type HttpCaller = (token?: string) => {
  get: (path: string) => request.Test;
  post: (path: string) => request.Test;
  patch: (path: string) => request.Test;
};

const makeCaller = (target: () => string | request.Test): HttpCaller => {
  const req = (method: 'get' | 'post' | 'patch', path: string) => {
    const base = target();
    const r =
      typeof base === 'string'
        ? (
            request(base) as unknown as Record<
              string,
              (p: string) => request.Test
            >
          )[method](path)
        : // an http.Server must be WRAPPED by supertest before the method
          // dispatch (request(server).get/post/...) - the pre-Phase-9 harness
          // dispatched on the raw Test object, which has no path methods.
          (request(base as never) as unknown as Record<
            string,
            (p: string) => request.Test
          >)[method](path);
    return r;
  };
  return (token) => ({
    get: (path) => {
      const r = req('get', path);
      return token ? r.set('Authorization', `Bearer ${token}`) : r;
    },
    post: (path) => {
      const r = req('post', path);
      return token ? r.set('Authorization', `Bearer ${token}`) : r;
    },
    patch: (path) => {
      const r = req('patch', path);
      return token ? r.set('Authorization', `Bearer ${token}`) : r;
    },
  });
};

describeDb(
  'support ticket journey over HTTP (real PostgreSQL) — OPS-063',
  () => {
    let app: INestApplication | undefined;
    let db: DataSource;
    let customer: Actor;
    let stranger: Actor;
    let agent: Actor;
    let categoryA: string;
    let categoryB: string;
    let categoryC: string;
    let categoryD: string;
    let categoryE: string;
    let ticketId: string;

    /** Build a request against the in-process app or the remote server. */
    // LAZY by design: at describe-body time the app does not exist yet
    // (beforeAll boots it) - eager evaluation could never run in-process.
    const server = (): request.Test | undefined =>
      (BASE_URL
        ? undefined
        : (app as INestApplication).getHttpServer()) as unknown as
        request.Test | undefined;
    const call = makeCaller((): string | request.Test => {
      if (BASE_URL) return BASE_URL;
      const s = server();
      if (!s) throw new Error('in-process app missing');
      return s;
    });
    httpCall = call;

    beforeAll(async () => {
      if (BASE_URL) {
        // Remote mode: drive the already-running compiled server over HTTP;
        // fixtures go through a direct DataSource to the SAME database the
        // server is bound to.
        db = new DataSource({
          type: 'postgres',
          host: process.env.DB_HOST ?? '127.0.0.1',
          port: Number(process.env.DB_PORT ?? 5432),
          username: process.env.DB_USERNAME ?? 'postgres',
          password: process.env.DB_PASSWORD ?? '',
          database: process.env.DB_NAME ?? 'salamat_application',
          synchronize: false,
        });
        await db.initialize();
      } else {
        const moduleRef = await Test.createTestingModule({
          imports: [AppModule],
        }).compile();
        app = moduleRef.createNestApplication();
        // Exactly the global configuration src/main.ts installs — prove the shape
        // the deployed app actually has.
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
      }

      customer = await seedActor(
        db,
        `cust-${Date.now()}@journey.local`,
        'patient',
      );
      stranger = await seedActor(
        db,
        `stranger-${Date.now()}@journey.local`,
        'patient',
      );
      agent = await seedActor(
        db,
        `agent-${Date.now()}@journey.local`,
        'support',
      );

      // the ONE handling support_team organization (FIXED id — see
      // SUPPORT_ORG_ID above) + the agent's membership
      await db.query(
        `INSERT INTO organization.organization (org_id, kind, name, status)
       VALUES ($1, 'support_team', 'ops063-journey-support', 'active')
       ON CONFLICT (org_id) DO NOTHING`,
        [SUPPORT_ORG_ID],
      );
      await insert(
        db,
        'organization.organization_member',
        {
          organization_id: SUPPORT_ORG_ID,
          user_id: agent.user_id,
          role_in_org: 'agent',
          status: 'active',
        },
        'member_id',
      );

      // the support.* permission grant for the agent ROLE (fixture seeding of
      // the existing registry — no new permission is invented here)
      await db.query(
        `INSERT INTO auth.role_permissions (role, permission_id)
       SELECT 'support', permission_id FROM auth.permissions
       WHERE code IN ('support.ticket.read', 'support.ticket.reply', 'support.ticket.status', 'support.ticket.note_internal')
       ON CONFLICT DO NOTHING`,
      );

      // one OPEN ticket per category (the seeded case-limit rule) — two real
      // enabled categories for the journey
      categoryA = await insert(
        db,
        'communication.support_categories',
        {
          slug: `journey-a-${Date.now()}`,
          name_fa: `پشتیبانی سفر`,
          enabled: true,
        },
        'id',
      );
      categoryB = await insert(
        db,
        'communication.support_categories',
        {
          slug: `journey-b-${Date.now()}`,
          name_fa: `پشتیبانی گزارش`,
          enabled: true,
        },
        'id',
      );
      // tests 3 and 6 each need their own category: UQ_support_one_open_case
      // allows only ONE ACTIVE ticket per (customer, category).
      categoryC = await insert(
        db,
        'communication.support_categories',
        {
          slug: `journey-c-${Date.now()}`,
          name_fa: `پشتیبانی تکرار`,
          enabled: true,
        },
        'id',
      );
      categoryD = await insert(
        db,
        'communication.support_categories',
        {
          slug: `journey-d-${Date.now()}`,
          name_fa: `پشتیبانی سازگاری`,
          enabled: true,
        },
        'id',
      );
      // test 11b (negative state-machine pin) needs its OWN category —
      // one ACTIVE ticket per (customer, category) would otherwise 409.
      categoryE = await insert(
        db,
        'communication.support_categories',
        {
          slug: `journey-e-${Date.now()}`,
          name_fa: `پشتیبانی پین`,
          enabled: true,
        },
        'id',
      );
    });

    afterAll(async () => {
      // Teardown hygiene (OPS-090 gate repair): this suite was the one
      // fixture leak — its seeded users stayed behind and broke the OTHER
      // suites' DB-wide absolute-count assertions on any second run. Delete
      // this suite's OWN rows in FK-safe order. No assertion changes.
      try {
        const mine = [
          customer?.user_id,
          stranger?.user_id,
          agent?.user_id,
        ].filter(Boolean);
        if (mine.length > 0) {
          // db is a TypeORM DataSource: query() returns the rows array directly
          const convos: Array<{ conversation_id: string }> = await db.query(
            `SELECT conversation_id FROM communication.chat_conversations
             WHERE opened_by = ANY($1::uuid[]) OR organization_id = $2`,
            [mine, SUPPORT_ORG_ID],
          );
          const ids = convos.map((r) => r.conversation_id);
          if (ids.length > 0) {
            await db.query(
              `DELETE FROM communication.support_ticket_events WHERE ticket_id = ANY($1::uuid[])`,
              [ids],
            );
            await db.query(
              `DELETE FROM communication.chat_messages WHERE conversation_id = ANY($1::uuid[])`,
              [ids],
            );
            await db.query(
              `DELETE FROM communication.conversation_participants WHERE conversation_id = ANY($1::uuid[])`,
              [ids],
            );
            await db.query(
              `DELETE FROM communication.chat_conversations WHERE conversation_id = ANY($1::uuid[])`,
              [ids],
            );
          }
          await db.query(
            `DELETE FROM organization.organization_member WHERE organization_id = $1 AND user_id = ANY($2::uuid[])`,
            [SUPPORT_ORG_ID, mine],
          );
          await db.query(
            `DELETE FROM organization.organization WHERE org_id = $1`,
            [SUPPORT_ORG_ID],
          );
          await db.query(
            `DELETE FROM auth.users WHERE user_id = ANY($1::uuid[])`,
            [mine],
          );
        }
      } catch (error) {
        // teardown must never mask the suite's real results
        process.stderr.write(
          `[journey teardown] ${(error as Error).message}\n`,
        );
      }
      if (BASE_URL) await db?.destroy();
      await app?.close();
    });

    it('1. customer creates a ticket with context_page + initial message (201, NEW, CUSTOMER participant)', async () => {
      const res = await call(customer.token)
        .post('/support/tickets')
        .set('Authorization', `Bearer ${customer.token}`)
        .set('Idempotency-Key', `journey-${randomUUID()}`)
        .send({
          subject: 'امروز صفحه امروز خطا می‌دهد',
          category_id: categoryA,
          initial_message: 'هنگام ثبت دارو پیام خطا می‌بینم.',
          context_page: 'today',
        });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        subject: 'امروز صفحه امروز خطا می‌دهد',
        status: 'NEW',
      });
      ticketId = body(res).conversation_id as string;
      expect(ticketId).toBeTruthy();
    });

    it('2. the SAME Idempotency-Key + payload replays the ORIGINAL response (same ticket id)', async () => {
      const key = `journey-replay-${randomUUID()}`;
      const payload = {
        subject: 'پاسخ تکراری',
        category_id: categoryB,
        context_page: 'settings',
      };
      const first = await call(customer.token)
        .post('/support/tickets')
        .set('Authorization', `Bearer ${customer.token}`)
        .set('Idempotency-Key', key)
        .send(payload);
      expect(first.status).toBe(201);
      const replay = await call(customer.token)
        .post('/support/tickets')
        .set('Authorization', `Bearer ${customer.token}`)
        .set('Idempotency-Key', key)
        .send(payload);
      expect(replay.status).toBe(201);
      expect(body(replay).conversation_id).toBe(body(first).conversation_id);
    });

    it('3. the SAME key with a DIFFERENT payload is a 409 idempotency conflict', async () => {
      const key = `journey-conflict-${randomUUID()}`;
      const first = await call(customer.token)
        .post('/support/tickets')
        .set('Authorization', `Bearer ${customer.token}`)
        .set('Idempotency-Key', key)
        .send({ subject: 'نخست', category_id: categoryC });
      expect(first.status).toBe(201);
      const second = await call(customer.token)
        .post('/support/tickets')
        .set('Authorization', `Bearer ${customer.token}`)
        .set('Idempotency-Key', key)
        .send({ subject: 'متفاوت', category_id: categoryB });
      expect(second.status).toBe(409);
    });

    it('4. an unknown context_page is rejected by validation (400) — locked six-screen vocabulary', async () => {
      const res = await call(customer.token)
        .post('/support/tickets')
        .set('Authorization', `Bearer ${customer.token}`)
        .set('Idempotency-Key', `journey-bad-${randomUUID()}`)
        .send({
          subject: 'صفحهٔ نامعتبر',
          category_id: categoryB,
          context_page: 'pharmacy',
        });
      expect(res.status).toBe(400);
    });

    it('5. context_page is persisted and readable on DETAIL (provenance shown to its owner)', async () => {
      const res = await call(customer.token)
        .get(`/support/tickets/${ticketId}`)
        .set('Authorization', `Bearer ${customer.token}`);
      expect(res.status).toBe(200);
      expect(body(res).context_page).toBe('today');
    });

    it('6. BACKWARD COMPAT: a ticket created WITHOUT context_page reads context_page = null', async () => {
      const created = await call(customer.token)
        .post('/support/tickets')
        .set('Authorization', `Bearer ${customer.token}`)
        .set('Idempotency-Key', `journey-noc-${randomUUID()}`)
        .send({ subject: 'بدون زمینه', category_id: categoryD });
      expect(created.status).toBe(201);
      const detail = await call(customer.token)
        .get(`/support/tickets/${body(created).conversation_id as string}`)
        .set('Authorization', `Bearer ${customer.token}`);
      expect(detail.status).toBe(200);
      expect(body(detail).context_page).toBeNull();
    });

    it('7. the AGENT sees the ticket in the staff queue (support-team org scope)', async () => {
      const res = await call(agent.token)
        .get('/support/tickets')
        .set('Authorization', `Bearer ${agent.token}`);
      expect(res.status).toBe(200);
      const items = (body(res).items ?? []) as Array<{
        conversation_id: string;
      }>;
      expect(items.map((t) => t.conversation_id)).toContain(ticketId);
    });

    it('8. the agent takes the ticket (NEW → OPEN) then posts an INTERNAL note and a CUSTOMER reply', async () => {
      // The locked transition map allows NEW → OPEN|IN_PROGRESS|WAITING_USER
      // only — realistic staff flow starts by taking the ticket.
      const take = await call(agent.token)
        .patch(`/support/tickets/${ticketId}/status`)
        .send({ status: 'OPEN' });
      expect([200, 201]).toContain(take.status);
      expect(body(take).status).toBe('OPEN');

      const internal = await call(agent.token)
        .post(`/support/tickets/${ticketId}/messages`)
        .set('Authorization', `Bearer ${agent.token}`)
        .set('Idempotency-Key', `journey-msg-${randomUUID()}`)
        .send({
          content: 'یادداشت داخلی: بررسی شد؛ برای کاربر ارسال نشود.',
          visibility: 'INTERNAL',
        });
      expect(internal.status).toBe(201);
      expect(body(internal).author_role).toBe('AGENT');

      const reply = await call(agent.token)
        .post(`/support/tickets/${ticketId}/messages`)
        .set('Authorization', `Bearer ${agent.token}`)
        .set('Idempotency-Key', `journey-msg-${randomUUID()}`)
        .send({
          content: 'مشکل شما بررسی شد؛ لطفاً برنامه را دوباره باز کنید.',
          visibility: 'CUSTOMER',
        });
      expect(reply.status).toBe(201);
    });

    it('9. the customer sees the agent reply but NEVER the INTERNAL note', async () => {
      const res = await call(customer.token)
        .get(`/support/tickets/${ticketId}/messages`)
        .set('Authorization', `Bearer ${customer.token}`);
      expect(res.status).toBe(200);
      const items = (body(res).items ?? []) as Array<{
        content: string;
        visibility: string;
      }>;
      const contents = items.map((m) => m.content);
      expect(contents).toContain(
        'مشکل شما بررسی شد؛ لطفاً برنامه را دوباره باز کنید.',
      );
      expect(JSON.stringify(body(res))).not.toContain('یادداشت داخلی');
      for (const m of items) expect(m.visibility).not.toBe('INTERNAL');
    });

    it('10. the customer replies to the ticket', async () => {
      const res = await call(customer.token)
        .post(`/support/tickets/${ticketId}/messages`)
        .set('Authorization', `Bearer ${customer.token}`)
        .set('Idempotency-Key', `journey-msg-${randomUUID()}`)
        .send({ content: 'انجام دادم؛ مشکل حل شد، ممنون.' });
      expect(res.status).toBe(201);
      expect(body(res).author_role).toBe('CUSTOMER');
    });

    it('11. the agent RESOLVES the ticket (OPEN → RESOLVED via the state machine + audit)', async () => {
      const res = await call(agent.token)
        .patch(`/support/tickets/${ticketId}/status`)
        .set('Authorization', `Bearer ${agent.token}`)
        .send({
          status: 'RESOLVED',
          resolution_summary: 'با راهنمای کاربر حل شد.',
        });
      expect([200, 201]).toContain(res.status);
      expect(body(res).status).toBe('RESOLVED');
    });

    it('11b. the locked map FORBIDS NEW → RESOLVED (state-machine pin, negative case)', async () => {
      const created = await call(customer.token)
        .post('/support/tickets')
        .set('Idempotency-Key', `journey-pin-${randomUUID()}`)
        .send({ subject: 'پین ماشین وضعیت', category_id: categoryE });
      expect(created.status).toBe(201);
      const res = await call(agent.token)
        .patch(
          `/support/tickets/${body(created).conversation_id as string}/status`,
        )
        .send({
          status: 'RESOLVED',
          resolution_summary: 'تلاش برای پرش از NEW',
        });
      expect(res.status).toBe(400);
    });

    it('12. the customer sees the ticket as RESOLVED', async () => {
      const res = await call(customer.token)
        .get(`/support/tickets/${ticketId}`)
        .set('Authorization', `Bearer ${customer.token}`);
      expect(res.status).toBe(200);
      expect(body(res).status).toBe('RESOLVED');
      expect(body(res).resolution_summary).toBeUndefined(); // staff-only field stays ABSENT
    });

    it('13. OWN-TICKETS-ONLY: another customer gets 403/404 on this ticket and never lists it', async () => {
      const detail = await call(stranger.token)
        .get(`/support/tickets/${ticketId}`)
        .set('Authorization', `Bearer ${stranger.token}`);
      expect([403, 404]).toContain(detail.status);

      const list = await call(stranger.token)
        .get('/support/tickets')
        .set('Authorization', `Bearer ${stranger.token}`);
      expect(list.status).toBe(200);
      const items = (body(list).items ?? []) as Array<{
        conversation_id: string;
      }>;
      expect(items.map((t) => t.conversation_id)).not.toContain(ticketId);
    });

    it('14. the DB CHECK pins the context_page vocabulary (raw insert of a bogus value fails)', async () => {
      await expect(
        db.query(
          `INSERT INTO communication.chat_conversations
           (type, subject, status, priority, category_id, context_page)
         VALUES ('support_ticket','x','NEW','NORMAL', $1, 'pharmacy')`,
          [categoryB],
        ),
      ).rejects.toThrow(/chk_support_ticket_context_page/i);
    });
  },
);
