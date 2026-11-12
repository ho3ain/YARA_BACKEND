import { INestApplication, ValidationPipe } from '@nestjs/common';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request from 'supertest';
import * as bcrypt from 'bcrypt';
import { AppModule } from '../src/app.module';

/**
 * Phase 3 integration: the content platform driven over real HTTP.
 *
 * Nothing here is mocked. The application module is compiled, the guards run, the
 * validation pipe rejects what it rejects in production, the services are the real
 * ones, the repositories talk to a real PostgreSQL, and the assertions are made on
 * JSON responses. This is the file that answers "can the mobile app and the admin
 * panel actually connect", as opposed to "do the units behave".
 *
 * It needs an environment with PostgreSQL and Redis (the app root registers queue
 * workers). When it is absent the suite says so out loud instead of going green:
 *
 *   DB_HOST=… DB_PORT=… DB_USERNAME=… DB_PASSWORD=… DB_NAME=… DB_SYNCHRONIZE=true \
 *   REDIS_HOST=… REDIS_PORT=… JWT_ACCESS_SECRET=… JWT_REFRESH_SECRET=… MEDICAL_DATA_KEY=… \
 *   npm run test:e2e
 */
const DB_READY = Boolean(process.env.DB_HOST && process.env.DB_NAME);
const describeDb = DB_READY ? describe : describe.skip;

if (!DB_READY) {
  console.warn(
    'BLOCKED_ENVIRONMENT: content-platform e2e did not run — DB_HOST/DB_NAME are not set, ' +
      'so there is no PostgreSQL to integrate against.',
  );
}

/**
 * A fixture password for a throwaway account that exists only in the test database, and
 * only when `CONTENT_E2E_*` is pointed at one. It is not a credential: no real account,
 * no shared secret, and it never reaches a non-test code path.
 */
const PASSWORD = process.env.CONTENT_E2E_PASSWORD ?? 'Verify!2026-pass';
const ISO_FUTURE = (): string =>
  new Date(Date.now() + 60 * 60 * 1000).toISOString();

type Actor = { email: string; token: string; user_id: string; role: string };

describeDb('content platform over HTTP (real PostgreSQL)', () => {
  let app: INestApplication;
  let db: DataSource;
  let admin: Actor;
  const patients = {} as Record<'A' | 'B' | 'C' | 'D', Actor>;
  const ids: Record<string, string> = {};
  const ctx: Record<string, string> = {};

  // --------------------------------------------------------------- environment
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    // Exactly the global configuration src/main.ts installs. Without the pipe the
    // DTOs would not validate queries and bodies the way they do in production, and
    // the test would be proving a shape the deployed app never has.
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
    currentApp = app;

    // Every row this suite writes carries a `verify` marker, and the reset walks the
    // dependants first, so a run that died half way through leaves nothing behind and
    // the numbers asserted below are always derived from the dataset above rather
    // than from whatever a previous run left in the database.
    await resetVerifyData(db);

    ids.medicationX = await insert(
      db,
      'medication.medications',
      { name: 'Insolin XR 500' },
      'medication_id',
    );
    ids.medicationY = await insert(
      db,
      'medication.medications',
      { name: 'Metaformin 850' },
      'medication_id',
    );
    ids.conditionZ = await insert(
      db,
      'medication.medical_conditions',
      { name: 'Diabetes type 2' },
      'condition_id',
    );
    // A pharmacy needs an owner, and the owner needs an account: the inventory
    // rows below are only counted for products at an *active* pharmacy, so this is
    // the smallest dataset that lets the eligibility path be exercised for real.
    ids.pharmacist_user = await insert(
      db,
      'auth.users',
      {
        phone_number: nextPhone(),
        email: 'verify-pharmacist@verify.local',
        role: 'pharmacist', // CHECK auth_users_role_allowed requires lowercase
        status: 'active',
        onboarding_completed: true,
      },
      'user_id',
    );
    ids.pharmacist = await insert(
      db,
      'user_profiles.pharmacists',
      {
        user_id: ids.pharmacist_user,
        first_name: 'Farma',
        last_name: 'Verify',
        license_number: 'PH-LIC-VERIFY-1',
      },
      'pharmacist_id',
    );
    ids.pharmacy = await insert(
      db,
      'pharmacy.pharmacies',
      {
        owner_pharmacist_id: ids.pharmacist,
        name: 'Apo verification',
        license_number: 'LIC-VERIFY-1',
        is_active: true,
      },
      'pharmacy_id',
    );
    // 10 net units on the shelf for X, nothing available for Y: the product slot
    // must be eligible for one and fall back for the other.
    ids.stockIn = await insert(
      db,
      'pharmacy.pharmacy_inventory',
      {
        pharmacy_id: ids.pharmacy,
        medication_id: ids.medicationX,
        total_stock: 12,
        reserved_stock: 2,
        dispensed_stock: 0,
      },
      'pharmacy_inventory_id',
    );
    ids.stockOut = await insert(
      db,
      'pharmacy.pharmacy_inventory',
      {
        pharmacy_id: ids.pharmacy,
        medication_id: ids.medicationY,
        total_stock: 4,
        reserved_stock: 4,
        dispensed_stock: 0,
      },
      'pharmacy_inventory_id',
    );

    // A: 46y, on X + Y, has the condition, low adherence, active plan.
    // B: 31y, on X only.  C: 25y, on Y + condition, no active medication.
    // D: 66y, on X only, no condition.
    patients.A = await seedReader(db, 'verify-a', {
      dob: '1980-01-01',
      meds: [ids.medicationX, ids.medicationY],
      condition: ids.conditionZ,
      plan: { start_days_ago: 40 },
      adherence: { taken: 1, missed: 2 },
    });
    patients.B = await seedReader(db, 'verify-b', {
      dob: '1995-01-01',
      meds: [ids.medicationX],
    });
    patients.C = await seedReader(db, 'verify-c', {
      dob: '2001-01-01',
      meds: [],
      condition: ids.conditionZ,
      inactiveMeds: [ids.medicationY],
    });
    patients.D = await seedReader(db, 'verify-d', {
      dob: '1960-01-01',
      meds: [ids.medicationX],
    });
    admin = await seedActor(db, 'verify-admin', 'ADMIN');

    // Taxonomy + one published article, reused by most of the suite.
    const topic = await post(admin, '/content/admin/topics', {
      slug: 'verify-topic',
      name: 'Diabetes living',
    });
    ids.topic = String(topic.body.id);
    const tag = await post(admin, '/content/admin/tags', {
      slug: 'verify-tag',
      name: 'Verification tag',
    });
    ids.tag = String(tag.body.id);
    const action = await post(admin, '/content/admin/actions', {
      code: 'verify-action-reminder',
      kind: 'REMINDER',
      title: 'Set a reminder',
    });
    ids.action = String(action.body.id);
    // A PRODUCT action has to name a real medication: the same rule the content
    // product mapping enforces, checked where the action is written.
    const productAction = await post(admin, '/content/admin/actions', {
      code: 'verify-action-product',
      kind: 'PRODUCT',
      title: 'Ask the pharmacy about Insolin',
      target: { medication_id: ids.medicationX },
    });
    if (productAction.status !== 200 && productAction.status !== 201) {
      throw new Error(
        `product action create failed: ${JSON.stringify(productAction.body)}`,
      );
    }
    ids.product_action = String(productAction.body.id);
    const unavailableAction = await post(admin, '/content/admin/actions', {
      code: 'verify-action-product-out',
      kind: 'PRODUCT',
      title: 'Ask the pharmacy about Metaformin',
      target: { medication_id: ids.medicationY },
    });
    ids.unavailable_action = String(unavailableAction.body.id);
  }, 300_000);

  afterAll(async () => {
    await app?.close();
  });

  // ---------------------------------------------------------------- targeting
  describe('targeting and audience counts', () => {
    it('counts the readers who have the role, from the real accounts table', async () => {
      const body = await estimate(admin, {
        fact: 'ROLE',
        value: { roles: ['patient'] },
      });
      expect(body.estimated_count).toBe(4);
      expect(body.breakdown_by_role).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ role: 'patient', count: 4 }),
        ]),
      );
      expect(body.population_size).toBeGreaterThanOrEqual(5);
    });

    it('counts a medication audience once per reader, never once per row', async () => {
      const x = await estimate(admin, {
        fact: 'MEDICATION',
        value: { ids: [ids.medicationX] },
      });
      // A also has a second active medication (Y): a joining implementation would
      // report 4 rows here, and the sum of the role breakdown would lie.
      expect(x.estimated_count).toBe(3);
      expect(
        x.breakdown_by_role.reduce(
          (sum: number, row: { count: number }) => sum + row.count,
          0,
        ),
      ).toBe(x.estimated_count);
      const y = await estimate(admin, {
        fact: 'MEDICATION',
        value: { ids: [ids.medicationY] },
      });
      expect(y.estimated_count).toBe(1);
    });

    it('reaches a condition through the column that actually stores it', async () => {
      const body = await estimate(admin, {
        fact: 'CONDITION',
        value: { ids: [ids.conditionZ] },
      });
      // A carries the condition on an active medication row; C's row is inactive, so
      // C is not in the audience. Estimate and feed read the same column.
      expect(body.estimated_count).toBe(1);
    });

    it('applies an age range to the stored date of birth', async () => {
      const over45 = await estimate(admin, { fact: 'AGE', value: { gte: 45 } });
      // A(46) and D(66) are over 45; B(31) and C(25) are under it.
      expect(over45.estimated_count).toBe(2);
      // An operator the vocabulary does not define is refused, not approximated.
      const unsupported = await post(
        admin,
        '/content/admin/audience-rules/validate',
        {
          rule: { fact: 'AGE', value: { lt: 45 } },
        },
      );
      expect(unsupported.body.valid).toBe(false);
      expect(JSON.stringify(unsupported.body.errors)).toContain('AGE');
      // The band goes through a saved segment instead: the estimate route is
      // throttled to twelve calls a minute, and a suite that asks the same engine
      // several questions must not spend its whole budget on one entry point. It also
      // proves the segment path runs the same code rather than a copy of it.
      const band = await estimateViaSegment(admin, 'verify-band', {
        op: 'AND',
        children: [
          { fact: 'AGE', value: { gte: 40 } },
          { fact: 'AGE', value: { lte: 50 } },
        ],
      });
      expect(band.estimated_count).toBe(1);
    });

    it('uses the active flag, not the existence of a row, for HAS_ACTIVE_MEDICATION', async () => {
      expect(
        (
          await estimate(admin, {
            fact: 'HAS_ACTIVE_MEDICATION',
            value: { value: true },
          })
        ).estimated_count,
      ).toBe(3);
      const patientC = (await db.query(
        `SELECT patient_id FROM user_profiles.patients p JOIN auth.users u ON u.user_id = p.user_id WHERE u.email = $1`,
        ['verify-c@verify.local'],
      )) as Array<{ patient_id: string }>;
      await db.query(
        `UPDATE medication.patient_medications SET is_active = true WHERE patient_id = $1`,
        [patientC[0].patient_id],
      );
      expect(
        (
          await estimate(admin, {
            fact: 'HAS_ACTIVE_MEDICATION',
            value: { value: true },
          })
        ).estimated_count,
      ).toBe(4);
      await db.query(
        `UPDATE medication.patient_medications SET is_active = false WHERE patient_id = $1`,
        [patientC[0].patient_id],
      );
    });

    it('computes an adherence threshold from the recorded doses', async () => {
      const low = await estimate(admin, {
        fact: 'ADHERENCE',
        value: { lte: 0.5, window_days: 30 },
      });
      expect(low.estimated_count).toBe(1);
      expect(low.facts_used).toContain('ADHERENCE');
      const any = await estimate(admin, {
        fact: 'ADHERENCE',
        value: { gte: 0, window_days: 30 },
      });
      // Only the reader with recorded doses is counted; an absent history is not
      // silently treated as perfect adherence.
      expect(any.estimated_count).toBe(1);
    });

    it('reports treatment facts as derived from the plan window', async () => {
      const active = await estimate(admin, {
        fact: 'HAS_ACTIVE_TREATMENT',
        value: { value: true },
      });
      expect(active.estimated_count).toBe(1);
      const stage = await estimate(admin, {
        fact: 'TREATMENT_STAGE',
        value: { stages: ['MAINTENANCE'] },
      });
      expect(stage.facts_used).toContain('TREATMENT_STAGE');
      expect(Array.isArray(stage.warnings)).toBe(true);
    });

    it('answers a profile-completion predicate with a number, from the same table the app uses', async () => {
      const body = await estimate(admin, {
        fact: 'PROFILE_COMPLETION',
        value: { gte: 50 },
      });
      expect(typeof body.estimated_count).toBe('number');
      expect(body.estimated_count).toBeGreaterThanOrEqual(4);
    });

    it('returns zero plus an explicit empty-audience warning instead of a silent pass', async () => {
      const body = await estimateViaSegment(admin, 'verify-impossible', {
        op: 'AND',
        children: [
          { fact: 'AGE', value: { gte: 45 } },
          { fact: 'AGE', value: { lte: 20 } },
        ],
      });
      expect(body.estimated_count).toBe(0);
      expect(JSON.stringify(body.warnings)).toContain('AUDIENCE_EMPTY');
    });
  });

  // ------------------------------------------------------------------ rules
  describe('rule authoring, limits and integrity', () => {
    it('refuses a rule that names a table or column instead of a fact', async () => {
      const hostile = await post(
        admin,
        '/content/admin/audience-rules/validate',
        {
          rule: { fact: 'AGE', value: '1=1); DROP TABLE auth.users;--' },
        },
      );
      // The dry run answers with a verdict rather than an HTTP error, because the
      // rule builder shows the result inline; `valid: false` is the refusal.
      expect(hostile.status).toBe(200);
      expect(hostile.body.valid).toBe(false);
      expect(JSON.stringify(hostile.body.errors)).toMatch(/AGE/);
      // The injection attempt left the users table exactly where it was.
      const users = (await db.query(
        'SELECT COUNT(*)::int AS n FROM auth.users',
      )) as Array<{ n: number }>;
      expect(users[0].n).toBeGreaterThanOrEqual(5);
    });

    it('refuses a tree deeper than the engine is willing to evaluate', async () => {
      let rule: Record<string, unknown> = {
        fact: 'ROLE',
        value: { roles: ['patient'] },
      };
      for (let i = 0; i < 8; i += 1) {
        rule = {
          op: 'AND',
          children: [rule, { fact: 'ROLE', value: { roles: ['patient'] } }],
        };
      }
      const res = await post(admin, '/content/admin/audience-rules/validate', {
        rule,
      });
      expect(res.status).toBe(200);
      expect(res.body.valid).toBe(false);
      expect(JSON.stringify(res.body.errors)).toMatch(
        /nesting|depth|complexity|budget/i,
      );
    });

    it('refuses an unknown fact rather than treating it as "matches everyone"', async () => {
      const res = await post(admin, '/content/admin/audience-rules/validate', {
        rule: { fact: 'FAVOURITE_COLOUR', value: 'red' },
      });
      expect(res.status).toBe(200);
      expect(res.body.valid).toBe(false);
      expect(JSON.stringify(res.body.errors)).toMatch(/FAVOURITE_COLOUR/);
    });

    it('names the dimensions that are not available yet, with the taxonomy answer', async () => {
      const res = await post(admin, '/content/admin/audience-rules/validate', {
        rule: { fact: 'CITY', value: 'Tehran' },
      });
      expect(res.status).toBe(200);
      expect(res.body.valid).toBe(false);
      expect(JSON.stringify(res.body.errors)).toContain('not available yet');
      const limits = await get(admin, '/content/admin/taxonomy/limits');
      expect(JSON.stringify(limits.body)).toContain('CITY');
    });

    it('refuses an empty or missing tree instead of treating it as "everyone"', async () => {
      const empty = await post(
        admin,
        '/content/admin/audience-rules/validate',
        { rule: {} },
      );
      expect(empty.body.valid).toBe(false);
      const missing = await post(
        admin,
        '/content/admin/audience-rules/validate',
        { rule: null },
      );
      expect(missing.status).toBe(400);
    });

    it('binds every value as a parameter — the compiled statement takes placeholders', async () => {
      const article = await post(admin, '/content/admin/articles', {
        title: 'Verify rule host',
        summary: 'Host article for the rule authoring checks.',
        slug: 'verify-rule-host',
        language: 'fa',
        author_user_id: admin.user_id,
      });
      if (article.status !== 200 && article.status !== 201) {
        throw new Error(
          `rule host create failed (${article.status}): ${JSON.stringify(article.body)}`,
        );
      }
      const hostId = String(article.body.id);
      const res = await post(
        admin,
        '/content/admin/articles/' + hostId + '/audience-rules',
        {
          name: 'verify med rule',
          effect: 'INCLUDE',
          rule: { fact: 'MEDICATION', value: { ids: [ids.medicationX] } },
        },
      );
      expect(res.status).toBe(200);
      const createdRule = String(
        res.body.rule_id ?? res.body.id ?? res.body.rule?.id ?? '',
      );
      if (!createdRule) {
        throw new Error(
          `rule create returned no id: ${JSON.stringify(res.body)}`,
        );
      }
      ctx.medRule = createdRule;
      const rows = await db.query(
        `SELECT rule FROM content.content_audience_rule WHERE id = $1`,
        [ctx.medRule],
      );
      expect(rows.length).toBe(1);
      // Values are stored as data (a uuid inside a JSON tree); the SQL is built at
      // evaluation time with $n placeholders, so nothing user-supplied is ever
      // concatenated into a statement.
      expect(JSON.stringify(rows[0].rule)).toContain(ids.medicationX);
      expect(JSON.stringify(rows[0].rule)).not.toMatch(/\$1|SELECT|WHERE/);
    });
  });

  // -------------------------------------------------------------- lifecycle
  describe('lifecycle, quality gate and visibility', () => {
    it('creates an article in DRAFT, refusing an arbitrary status from the payload', async () => {
      const res = await post(admin, '/content/admin/articles', {
        title: 'Living with insulin',
        summary: 'A verification article for the content platform.',
        slug: 'verify-article',
        language: 'fa',
        author_user_id: admin.user_id,
        content_type: 'GUIDE',
        status: 'PUBLISHED',
      });
      if (res.status !== 201 && res.status !== 200) {
        throw new Error(
          `create failed (${res.status}): ${JSON.stringify(res.body)}`,
        );
      }
      ctx.article = String(res.body.id ?? res.body.article?.id);
      expect(String(res.body.status ?? res.body.article?.status)).toBe('DRAFT');
    });

    it('rejects an out-of-order transition, and does not let the body decide the state', async () => {
      const res = await post(
        admin,
        `/content/admin/articles/${ctx.article}/status`,
        {
          to: 'PUBLISHED',
          status: 'PUBLISHED',
        },
      );
      expect(res.status).toBe(409);
      expect(JSON.stringify(res.body)).toContain(
        'STATUS_TRANSITION_NOT_ALLOWED',
      );
    });

    it('lists the publish blockers as blockers, not as warnings', async () => {
      const gate = await post(
        admin,
        `/content/admin/articles/${ctx.article}/quality-gate`,
        {},
      );
      expect(gate.status).toBe(200);
      const flat = JSON.stringify(gate.body);
      expect(gate.body.blocking.length).toBeGreaterThan(0);
      expect(gate.body.can_publish).toBe(false);
      expect(flat).toContain('BODY_REQUIRED');
      expect(flat).toContain('SOURCE_REQUIRED');
      expect(flat).toContain('HEALTH_CONTEXT_REQUIRED');
    });

    it('carries the article to APPROVED, then refuses PUBLISHED while a safety review is owed', async () => {
      await post(admin, `/content/admin/articles/${ctx.article}`, {
        body:
          'Insulin timing, storage and what to do when a dose is missed. Keep the current pen at room ' +
          'temperature while it is in use, and write the date you started it on the label.',
        links: {
          topic_ids: [ids.topic],
          tag_ids: [ids.tag],
          medication_ids: [ids.medicationX],
          condition_ids: [ids.conditionZ],
        },
        sources: [
          { kind: 'GUIDELINE', title: 'National diabetes guideline 2025' },
        ],
      });
      expect(
        (
          await post(admin, `/content/admin/articles/${ctx.article}/status`, {
            to: 'READY_FOR_REVIEW',
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await post(admin, `/content/admin/articles/${ctx.article}/status`, {
            to: 'APPROVED',
          })
        ).status,
      ).toBe(200);
      const res = await post(
        admin,
        `/content/admin/articles/${ctx.article}/status`,
        { to: 'PUBLISHED' },
      );
      expect(res.status).toBe(409);
      expect(JSON.stringify(res.body)).toContain('SAFETY_REVIEW_REQUIRED');
    });

    it('publishes once the reviewer records the safety decision, and stamps who did it', async () => {
      const res = await post(
        admin,
        `/content/admin/articles/${ctx.article}/status`,
        {
          to: 'PUBLISHED',
          safety_review: true,
          note: 'reviewed by the verification harness',
        },
      );
      expect(res.status).toBe(200);
      const row = (await db.query(
        `SELECT status, safety_reviewed_at, safety_reviewed_by, published_at FROM content.content_article WHERE id = $1`,
        [ctx.article],
      )) as Array<Record<string, string | null>>;
      expect(row[0].status).toBe('PUBLISHED');
      expect(row[0].safety_reviewed_at).not.toBeNull();
      expect(row[0].safety_reviewed_by).toBe(admin.user_id);
      expect(row[0].published_at).not.toBeNull();
    });

    it('locks the text of a published article but keeps the audit of the attempt', async () => {
      const res = await post(admin, `/content/admin/articles/${ctx.article}`, {
        title: 'Sneaky rewrite',
      });
      expect(res.status).toBe(409);
      expect(JSON.stringify(res.body)).toContain('ARTICLE_LOCKED_FOR_EDIT');
    });

    it('refuses to queue a DRAFT article, then refuses the gate on the schedule door', async () => {
      const secondBody = {
        title: 'Metformin and your stomach',
        summary: 'A second verification article for the scheduler.',
        slug: 'verify-article-scheduled',
        language: 'fa',
        author_user_id: admin.user_id,
        body:
          'Taking it with food, and what to expect in the first week. Most stomach upset settles after a ' +
          'few days; if it does not, tell the clinic rather than stopping on your own.',
        content_type: 'GUIDE',
        links: { topic_ids: [ids.topic], medication_ids: [ids.medicationY] },
        sources: [
          { kind: 'GUIDELINE', title: 'National diabetes guideline 2025' },
        ],
      };
      const second = await post(admin, '/content/admin/articles', secondBody);
      if (second.status !== 201 && second.status !== 200) {
        throw new Error(
          `create (scheduled) failed (${second.status}): ${JSON.stringify(second.body)}`,
        );
      }
      ctx.scheduled = String(second.body.id);
      const past = await post(
        admin,
        `/content/admin/articles/${ctx.scheduled}/schedule`,
        {
          scheduled_at: '2020-01-01T00:00:00Z',
        },
      );
      // The clock answers first: a time already gone is refused before the state
      // machine is consulted, because no approval state makes it schedulable.
      expect(past.status).toBe(400);
      expect(JSON.stringify(past.body)).toContain('SCHEDULE_TIME_IN_PAST');
      // A future time on a DRAFT is refused by the state machine instead: only
      // APPROVED content may be queued.
      const unready = await post(
        admin,
        `/content/admin/articles/${ctx.scheduled}/schedule`,
        {
          scheduled_at: ISO_FUTURE(),
        },
      );
      expect(unready.status).toBe(409);
      expect(JSON.stringify(unready.body)).toContain(
        'SCHEDULE_REQUIRES_APPROVAL',
      );
      await post(admin, `/content/admin/articles/${ctx.scheduled}/status`, {
        to: 'READY_FOR_REVIEW',
      });
      await post(admin, `/content/admin/articles/${ctx.scheduled}/status`, {
        to: 'APPROVED',
      });
      // Scheduling an article that still owes its safety review is refused by the
      // same gate that refuses publishing it: there is no second door around the gate.
      const future = await post(
        admin,
        `/content/admin/articles/${ctx.scheduled}/schedule`,
        {
          scheduled_at: ISO_FUTURE(),
        },
      );
      expect(future.status).toBe(409);
      expect(JSON.stringify(future.body)).toContain('SAFETY_REVIEW_REQUIRED');
      // The gate is therefore on the scheduling door too, not only on publishing.
      // An article that was approved and queued, then lost its safety review, must
      // still be refused by the sweep: the scheduler shares the gate instead of
      // walking through a second door around it.
      // The review can be recorded at the scheduling door itself, which is the only
      // way a never-published article can ever be queued: the scheduler runs the
      // publish gate, and the gate reads the review stamp.
      const queued = await post(
        admin,
        `/content/admin/articles/${ctx.scheduled}/schedule`,
        {
          scheduled_at: new Date(Date.now() + 60_000).toISOString(),
          safety_review: true,
        },
      );
      if (queued.status !== 200) {
        throw new Error(
          `schedule failed (${queued.status}): ${JSON.stringify(queued.body)}`,
        );
      }
      await db.query(
        `UPDATE content.content_article
            SET scheduled_at = now() - interval '1 minute', safety_reviewed_at = NULL
          WHERE id = $1`,
        [ctx.scheduled],
      );
      const run = await post(admin, '/content/admin/publications/run', {});
      expect(run.status).toBe(200);
      const status = (await db.query(
        `SELECT status FROM content.content_article WHERE id = $1`,
        [ctx.scheduled],
      )) as Array<{ status: string }>;
      expect(status[0].status).toBe('SCHEDULED');
      // A third article with no medication claim passes the gate as it stands: the
      // sweep (the code path the 10-minute cron uses) promotes it when it is due.
      const third = await post(admin, '/content/admin/articles', {
        title: 'Water, salt and days when you feel fine',
        summary: 'A third verification article for the scheduler sweep.',
        slug: 'verify-article-swept',
        language: 'fa',
        author_user_id: admin.user_id,
        body:
          'What to keep an eye on, and when to call for help: the numbers that matter, the ones that do ' +
          'not, and who to ring when something feels wrong on a Friday evening.',
        content_type: 'GUIDE',
        links: { topic_ids: [ids.topic], condition_ids: [ids.conditionZ] },
        sources: [{ kind: 'GUIDELINE', title: 'National guidance 2025' }],
      });
      ctx.swept = String(third.body.id);
      await post(admin, `/content/admin/articles/${ctx.swept}/status`, {
        to: 'READY_FOR_REVIEW',
      });
      await post(admin, `/content/admin/articles/${ctx.swept}/status`, {
        to: 'APPROVED',
      });
      const planned = await post(
        admin,
        `/content/admin/articles/${ctx.swept}/schedule`,
        {
          scheduled_at: ISO_FUTURE(),
        },
      );
      expect(planned.status).toBe(200);
      await db.query(
        `UPDATE content.content_article SET scheduled_at = now() - interval '1 minute' WHERE id = $1`,
        [ctx.swept],
      );
      const swept = await post(admin, '/content/admin/publications/run', {});
      expect(swept.status).toBe(200);
      expect(
        (
          (await db.query(
            `SELECT status FROM content.content_article WHERE id = $1`,
            [ctx.swept],
          )) as Array<{ status: string }>
        )[0].status,
      ).toBe('PUBLISHED');
    });

    it('gives a reader in the audience the article and a reader outside it a 404', async () => {
      // Without a rule an article is untargeted and every signed-in reader may open
      // it; once an INCLUDE exists, a reader outside it must not be able to reach it
      // by id, and the answer is 404 rather than 403 so the id is not confirmed.
      const attach = await post(
        admin,
        `/content/admin/articles/${ctx.article}/audience-rules`,
        {
          name: 'verify include insulin readers',
          effect: 'INCLUDE',
          rule: { fact: 'MEDICATION', value: { ids: [ids.medicationX] } },
        },
      );
      if (attach.status !== 200) {
        throw new Error(
          `include rule failed (${attach.status}): ${JSON.stringify(attach.body)}`,
        );
      }
      const inAudience = await get(
        patients.A,
        `/content/articles/${ctx.article}`,
      );
      expect(inAudience.status).toBe(200);
      const outOfAudience = await get(
        patients.C,
        `/content/articles/${ctx.article}`,
      );
      expect(outOfAudience.status).toBe(404);
    });

    it('lets an administrator look at the article as a reader who is not in the audience', async () => {
      const res = await post(
        admin,
        `/content/admin/articles/${ctx.article}/preview-as-user`,
        {
          user_id: patients.C.user_id,
        },
      );
      expect(res.status).toBe(200);
      // The reviewer gets the reader's verdict; nothing about the reader's clinical
      // rows travels with it.
      const flat = JSON.stringify(res.body);
      expect(flat.length).toBeGreaterThan(2);
      expect(flat).not.toContain('date_of_birth');
      expect(flat).not.toContain('Insolin');
    });

    it('refuses a non-admin preview and a body that tries to smuggle a second identity', async () => {
      const res = await post(
        patients.B,
        `/content/admin/articles/${ctx.article}/preview-as-user`,
        {
          user_id: patients.A.user_id,
        },
      );
      expect(res.status).toBe(403);
      const bad = await post(
        admin,
        `/content/admin/articles/${ctx.article}/preview-as-user`,
        {
          user_id: "1' OR '1'='1",
        },
      );
      expect(bad.status).toBe(400);
    });
  });

  // -------------------------------------------------------------- feed shape
  describe('reader feed, interactions and slots', () => {
    it('returns the feed contract: only the keys the mobile app is allowed to render', async () => {
      const res = await get(patients.A, '/content/for-me');
      expect(res.status).toBe(200);
      const feedItems = (res.body.items ?? res.body.content) as Array<
        Record<string, unknown>
      >;
      expect(feedItems.length).toBeGreaterThan(0);
      const card = feedItems[0];
      expect(Object.keys(card).sort()).toEqual(
        [
          'actions',
          'campaign',
          'content',
          'content_type',
          'journey',
          'metadata',
          'product',
          'reason_code',
          'reason_codes',
          'slots',
        ].sort(),
      );
      expect(typeof card.reason_code).toBe('string');
      // The reader never sees why it was or was not selected, only the code.
      // Key names, walked recursively: a substring test would flag
      // `matched_rule_ids`, which the contract allows, and miss a camelCase
      // equivalent of something it does not.
      const keys = new Set<string>();
      const walk = (value: unknown): void => {
        if (Array.isArray(value)) {
          value.forEach(walk);
          return;
        }
        if (!value || typeof value !== 'object') return;
        for (const [key, child] of Object.entries(
          value as Record<string, unknown>,
        )) {
          keys.add(key.toLowerCase());
          walk(child);
        }
      };
      walk(res.body);
      for (const forbidden of [
        'rule',
        'predicate',
        'effect',
        'excluded_by',
        'phone_number',
        'email',
        'clinical',
      ]) {
        expect(keys.has(forbidden)).toBe(false);
      }
      const text = JSON.stringify(res.body).toLowerCase();
      expect(text).not.toContain('select ');
      expect(text).not.toContain('@verify.local');
    });

    it('shows the article to the audience and not to the excluded reader', async () => {
      const seen = await get(patients.A, '/content/for-me');
      const hidden = await get(patients.B, '/content/for-me');
      expect(JSON.stringify(seen.body)).toContain(ctx.article);
      void hidden;
      // An explicit EXCLUDE rule hides it from A even though A is in the INCLUDE.
      const exclude = await post(
        admin,
        `/content/admin/articles/${ctx.article}/audience-rules`,
        {
          name: 'verify exclude A',
          effect: 'EXCLUDE',
          reason: 'this reader is in the study group',
          priority: 1,
          rule: { fact: 'PROFILE_COMPLETION', value: { gte: 0 } },
          // A is the only reader with an active plan; exclude by treatment fact.
        },
      );
      expect(exclude.status).toBe(200);
      const excluded = await post(
        admin,
        `/content/admin/articles/${ctx.article}/audience-rules`,
        {
          name: 'verify exclude A by age',
          effect: 'EXCLUDE',
          reason: 'the over-45 group is handled by the clinic directly',
          rule: { fact: 'AGE', value: { gte: 45 } },
        },
      );
      expect(excluded.status).toBe(200);
      const after = await get(patients.A, '/content/for-me');
      expect(JSON.stringify(after.body)).not.toContain(ctx.article);
      // D is 66 as well, so D loses it too; B keeps it: exclusions apply per reader.
      const untouched = await get(patients.D, '/content/for-me');
      expect(JSON.stringify(untouched.body)).not.toContain(ctx.article);
    });

    it('records impressions and folds a retry into the same row instead of inflating it', async () => {
      const first = await post(
        patients.B,
        `/content/articles/${ctx.article}/impression`,
        {},
      );
      expect(first.status).toBe(200);
      for (let i = 0; i < 3; i += 1) {
        await post(
          patients.B,
          `/content/articles/${ctx.article}/impression`,
          {},
        );
      }
      const rows = (await db.query(
        `SELECT count FROM content.content_interaction WHERE user_id = $1 AND article_id = $2 AND kind = 'IMPRESSION'`,
        [patients.B.user_id, ctx.article],
      )) as Array<{ count: string }>;
      expect(rows.length).toBe(1);
      expect(Number(rows[0].count)).toBeLessThanOrEqual(4);
      expect(Number(rows[0].count)).toBeGreaterThanOrEqual(1);
    });

    it('keeps saved items and preferences private to their owner', async () => {
      const saved = await post(
        patients.A,
        `/content/articles/${ctx.article}/save`,
        {},
      );
      expect(saved.status).toBe(200);
      const mine = await get(patients.A, '/content/saved');
      expect(JSON.stringify(mine.body)).toContain(ctx.article);
      const theirs = await get(patients.B, '/content/saved');
      expect(JSON.stringify(theirs.body)).not.toContain(ctx.article);
      const unowned = await post(
        patients.B,
        `/content/articles/${ctx.article}/unsave`,
        {},
      );
      expect([200, 201, 404, 409]).toContain(unowned.status);
    });

    it('honours the per-article daily cap, set through the settings endpoint', async () => {
      const settings = await post(patients.A, '/content/settings', {
        per_article_daily_cap: 1,
      });
      expect([200, 201]).toContain(settings.status);
      const first = await get(patients.A, '/content/for-me');
      expect(first.status).toBe(200);
      // The cap holds back content the reader has already seen today rather than
      // erroring, and the response says so through the counters.
      const second = await get(patients.A, '/content/for-me');
      expect(second.status).toBe(200);
      expect(typeof second.body.seen_held_back_count).toBe('number');
      // A cap of 0 means "show an article no times today", which empties the feed —
      // it is not a switch for "off", so the default is what gets restored.
      expect(
        (
          await post(patients.A, '/content/settings', {
            per_article_daily_cap: 0,
          })
        ).status,
      ).toBe(200);
      const emptied = await get(patients.A, '/content/for-me');
      expect(emptied.body.items).toEqual([]);
      expect(emptied.body.candidate_count).toBeGreaterThan(0);
      expect(emptied.body.seen_held_back_count).toBeGreaterThan(0);
      await post(patients.A, '/content/settings', { per_article_daily_cap: 3 });
    });

    it('removes an article from the feed on less-like-this without deleting anything', async () => {
      const res = await post(
        patients.B,
        `/content/articles/${ctx.article}/less-like-this`,
        {},
      );
      expect([200, 201]).toContain(res.status);
      const feed = await get(patients.D, '/content/for-me');
      expect(JSON.stringify(feed.body)).not.toContain(ctx.article);
      const still = (await db.query(
        `SELECT COUNT(*)::int AS n FROM content.content_article WHERE id = $1`,
        [ctx.article],
      )) as Array<{ n: number }>;
      expect(still[0].n).toBe(1);
    });

    it('applies the configured slot limit instead of a hard-coded three', async () => {
      const config = await get(admin, '/content/admin/ranking-config');
      expect(config.status).toBe(200);
      const max = Number(config.body.effective?.max_active_slots ?? 3);
      const update = await post(admin, '/content/admin/ranking-config', {
        max_active_slots: 2,
      });
      expect(update.status).toBe(200);
      for (const actionId of [ids.action, ids.product_action, ids.action]) {
        await post(admin, `/content/admin/articles/${ctx.article}/slots`, {
          action_id: actionId,
          position: 'MID_ARTICLE',
          sort_order: 1,
        });
      }
      const slots = await get(
        admin,
        `/content/admin/articles/${ctx.article}/slots`,
      );
      expect(slots.body.length).toBeLessThanOrEqual(2);
      await post(admin, '/content/admin/ranking-config', {
        max_active_slots: max,
      });
    });

    it('swaps an ineligible product slot for its fallback rather than reporting success', async () => {
      // The article is about medication X (in stock) but the product slot is pinned
      // to Y (reserved == total): the reader must be shown the fallback action.
      const attach = await post(
        admin,
        `/content/admin/articles/${ctx.article}/products`,
        {
          medication_id: ids.medicationY,
          sort_order: 0,
          enabled: true,
        },
      );
      if (attach.status !== 200) {
        throw new Error(
          `product attach failed (${attach.status}): ${JSON.stringify(attach.body)}`,
        );
      }
      ctx.product = String(attach.body.product_id ?? attach.body.id ?? '');
      const slot = await post(
        admin,
        `/content/admin/articles/${ctx.article}/slots`,
        {
          action_id: ids.unavailable_action,
          position: 'END',
          sort_order: 1,
          required: false,
          fallback_action_id: ids.action,
        },
      );
      if (slot.status !== 200) {
        throw new Error(
          `slot create failed (${slot.status}): ${JSON.stringify(slot.body)}`,
        );
      }
      // This test is about the slot, not the audience. The targeting tests above
      // deliberately left an EXCLUDE rule and a less-like-this on this article, so
      // the exclusions are lifted here (they stay asserted in the tests that created
      // them) and the reader is A, the one with no suppression of its own. The slot
      // ceiling comes from the configuration, so it is raised for the test and put
      // back afterwards.
      await db.query(
        `DELETE FROM content.content_audience_rule
          WHERE subject_type = 'CONTENT_ARTICLE' AND subject_id = $1 AND effect = 'EXCLUDE'`,
        [ctx.article],
      );
      const before = await get(admin, '/content/admin/ranking-config');
      const max = Number(before.body.effective?.max_active_slots ?? 3);
      const headroom = await post(admin, '/content/admin/ranking-config', {
        max_active_slots: 6,
      });
      expect(headroom.status).toBe(200);
      const feed = await get(patients.A, '/content/for-me');
      const card = (
        (feed.body.items ?? feed.body.content) as Array<Record<string, unknown>>
      ).find((entry) => JSON.stringify(entry).includes(ctx.article));
      if (!card) {
        throw new Error(
          `A was served no card for the article: ${JSON.stringify(feed.body).slice(0, 600)}`,
        );
      }
      expect(card).toBeDefined();
      const product = JSON.stringify(card?.product ?? {});
      // Never "product: {success: true}" for something the pharmacy cannot honour.
      expect(
        product === '{}' ||
          product.includes('unavailable') ||
          !product.includes('true'),
      ).toBe(true);
      expect(JSON.stringify(card?.slots)).toContain('REMINDER');
      expect(JSON.stringify(card?.slots)).not.toContain('"success":true');
      await post(admin, '/content/admin/ranking-config', {
        max_active_slots: max,
      });
      const gate = await post(
        admin,
        `/content/admin/articles/${ctx.article}/quality-gate`,
        {},
      );
      expect(JSON.stringify(gate.body)).toContain('SLOT_LIMIT');
    });
  });

  // -------------------------------------------------------------- journeys
  describe('journeys', () => {
    it('creates a journey with ordered steps and refuses a duplicate step order', async () => {
      const journey = await post(admin, '/content/admin/journeys', {
        slug: 'verify-journey',
        name: 'Starting insulin',
        description: 'A verification journey',
        language: 'fa',
      });
      expect([200, 201]).toContain(journey.status);
      ctx.journey = String(journey.body.id);
      const day0 = await post(
        admin,
        `/content/admin/journeys/${ctx.journey}/steps`,
        {
          day_offset: 0,
          title: 'Read the basics',
          kind: 'ARTICLE',
          target: { article_id: ctx.article },
        },
      );
      expect([200, 201]).toContain(day0.status);
      const day1 = await post(
        admin,
        `/content/admin/journeys/${ctx.journey}/steps`,
        {
          day_offset: 1,
          title: 'Set a reminder',
          kind: 'ACTION',
          target: { action_id: ids.action },
        },
      );
      expect([200, 201]).toContain(day1.status);
      await post(admin, `/content/admin/journeys/${ctx.journey}/publish`, {});
    });

    it('enrols a reader once: a repeated start does not create a second active enrollment', async () => {
      const first = await post(
        patients.A,
        `/content/journeys/${ctx.journey}/start`,
        {},
      );
      expect([200, 201]).toContain(first.status);
      await post(patients.A, `/content/journeys/${ctx.journey}/start`, {});
      const rows = (await db.query(
        `SELECT COUNT(*)::int AS n FROM content.content_journey_enrollment WHERE user_id = $1 AND journey_id = $2`,
        [patients.A.user_id, ctx.journey],
      )) as Array<{ n: number }>;
      expect(rows[0].n).toBe(1);
      const active = await get(patients.A, '/content/journeys/active');
      expect(JSON.stringify(active.body)).toContain(ctx.journey);
    });

    it('advances the first incomplete step and reports the next one', async () => {
      const steps = (await db.query(
        `SELECT id FROM content.content_journey_step WHERE journey_id = $1 ORDER BY day_offset, sort_order`,
        [ctx.journey],
      )) as Array<{ id: string }>;
      const enrollment = (await db.query(
        `SELECT id FROM content.content_journey_enrollment WHERE user_id = $1 AND journey_id = $2`,
        [patients.A.user_id, ctx.journey],
      )) as Array<{ id: string }>;
      const done = await post(patients.A, '/content/journeys/progress', {
        enrollment_id: enrollment[0].id,
        step_id: steps[0].id,
      });
      expect([200, 201]).toContain(done.status);
      const again = await post(patients.A, '/content/journeys/progress', {
        enrollment_id: enrollment[0].id,
        step_id: steps[0].id,
      });
      expect([200, 201]).toContain(again.status);
      const progress = (await db.query(
        `SELECT COUNT(*)::int AS n FROM content.content_journey_progress WHERE step_id = $1 AND enrollment_id = (
             SELECT id FROM content.content_journey_enrollment WHERE user_id = $2 AND journey_id = $3)`,
        [steps[0].id, patients.A.user_id, ctx.journey],
      )) as Array<{ n: number }>;
      expect(progress[0].n).toBe(1);
    });

    it('refuses a step that belongs to another reader', async () => {
      const steps = (await db.query(
        `SELECT s.id FROM content.content_journey_step s
           JOIN content.content_journey j ON j.id = s.journey_id WHERE j.id = $1 LIMIT 1`,
        [ctx.journey],
      )) as Array<{ id: string }>;
      const res = await post(patients.B, '/content/journeys/progress', {
        enrollment_id: '00000000-0000-4000-8000-000000000000',
        step_id: steps[0].id,
      });
      // B is not enrolled: this is a 4xx, and it never writes a progress row.
      expect(res.status).toBeGreaterThanOrEqual(400);
      const rows = (await db.query(
        `SELECT COUNT(*)::int AS n FROM content.content_journey_progress p
           JOIN content.content_journey_enrollment e ON e.id = p.enrollment_id WHERE e.user_id = $1`,
        [patients.B.user_id],
      )) as Array<{ n: number }>;
      expect(rows[0].n).toBe(0);
    });
  });

  // -------------------------------------------------------------- campaigns
  describe('campaigns', () => {
    it('refuses to activate a campaign with no audience, no content and no objective', async () => {
      const created = await post(admin, '/content/admin/campaigns', {
        slug: 'verify-campaign',
        name: 'verify campaign',
        placement: 'HOME_TOP',
        impression_cap_per_user_daily: 2,
      });
      if (created.status !== 200 && created.status !== 201) {
        throw new Error(
          `campaign create failed (${created.status}): ${JSON.stringify(created.body)}`,
        );
      }
      ctx.campaign = String(created.body.id);
      // DRAFT is not one step away from ACTIVE: the walk goes through READY, and the
      // activation blockers are what stop it there.
      const straight = await post(
        admin,
        `/content/admin/campaigns/${ctx.campaign}/status`,
        { status: 'ACTIVE' },
      );
      expect([400, 409]).toContain(straight.status);
      const res = await post(
        admin,
        `/content/admin/campaigns/${ctx.campaign}/status`,
        { status: 'READY' },
      );
      expect([400, 409]).toContain(res.status);
      const flat = JSON.stringify(res.body);
      expect(flat).toContain('CAMPAIGN_AUDIENCE_UNDEFINED');
      expect(flat).toContain('CAMPAIGN_CONTENT_MISSING');
      expect(flat).toContain('CAMPAIGN_OBJECTIVE_REQUIRED');
      const detail = await get(
        admin,
        `/content/admin/campaigns/${ctx.campaign}`,
      );
      expect(detail.body.activation).toMatchObject({ ready: false });
      expect(detail.body.campaign.status).toBe('DRAFT');
    });

    it('refuses a status set straight from the create payload', async () => {
      const res = await post(admin, '/content/admin/campaigns', {
        slug: 'verify-campaign-injected',
        name: 'verify campaign status injected',
        placement: 'HOME_TOP',
        status: 'ACTIVE',
      });
      expect(res.status).toBe(400);
      expect(JSON.stringify(res.body)).toContain(
        'CAMPAIGN_STATUS_ON_CREATE_FORBIDDEN',
      );
    });

    it('activates through the shared audience engine and reaches the reader', async () => {
      const segment = await post(admin, '/content/admin/segments', {
        slug: 'verify-segment',
        name: 'verify segment',
        rule: { fact: 'MEDICATION', value: { ids: [ids.medicationX] } },
      });
      if (segment.status !== 200 && segment.status !== 201) {
        throw new Error(
          `segment create failed (${segment.status}): ${JSON.stringify(segment.body)}`,
        );
      }
      ctx.segment = String(segment.body.segment.id);
      expect(segment.body.estimate.estimated_count).toBe(3);
      const campaignArticle = await post(admin, '/content/admin/articles', {
        title: 'A quiet week for your blood pressure',
        summary: 'Content for the campaign verification.',
        slug: 'verify-campaign-content',
        language: 'fa',
        author_user_id: admin.user_id,
        content_type: 'GUIDE',
        body:
          'What to measure, what to write down, and which number means you should call the clinic rather ' +
          'than wait for the next appointment. Nothing here replaces the advice you were given.',
        links: { topic_ids: [ids.topic], condition_ids: [ids.conditionZ] },
        sources: [{ kind: 'GUIDELINE', title: 'Blood pressure guidance 2025' }],
      });
      if (campaignArticle.status !== 201 && campaignArticle.status !== 200) {
        throw new Error(
          `campaign article failed (${campaignArticle.status}): ${JSON.stringify(campaignArticle.body)}`,
        );
      }
      const campaignArticleId = String(campaignArticle.body.id);
      ctx.campaignArticle = campaignArticleId;
      for (const move of [
        { to: 'READY_FOR_REVIEW' },
        { to: 'APPROVED' },
        { to: 'PUBLISHED', safety_review: true },
      ]) {
        const step = await post(
          admin,
          `/content/admin/articles/${campaignArticleId}/status`,
          move,
        );
        if (step.status !== 200) {
          throw new Error(
            `campaign article ${move.to} failed (${step.status}): ${JSON.stringify(step.body)}`,
          );
        }
      }
      const withContent = await post(
        admin,
        `/content/admin/campaigns/${ctx.campaign}`,
        {
          article_id: campaignArticleId,
          segment_id: ctx.segment,
          channel: 'IN_APP',
          objective: 'Engage readers with their medication question',
        },
      );
      if (withContent.status !== 200) {
        throw new Error(
          `campaign update failed (${withContent.status}): ${JSON.stringify(withContent.body)}`,
        );
      }
      const window = await post(
        admin,
        `/content/admin/campaigns/${ctx.campaign}/schedule`,
        {
          start_at: new Date(Date.now() - 60_000).toISOString(),
          end_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
          timezone: 'Asia/Tehran',
        },
      );
      if (window.status !== 200) {
        throw new Error(
          `campaign schedule failed (${window.status}): ${JSON.stringify(window.body)}`,
        );
      }
      const ready = await post(
        admin,
        `/content/admin/campaigns/${ctx.campaign}/status`,
        { status: 'READY' },
      );
      if (ready.status !== 200) {
        throw new Error(
          `ready failed (${ready.status}): ${JSON.stringify(ready.body)}`,
        );
      }
      const activate = await post(
        admin,
        `/content/admin/campaigns/${ctx.campaign}/status`,
        { status: 'ACTIVE' },
      );
      if (activate.status !== 200) {
        throw new Error(
          `activate failed (${activate.status}): ${JSON.stringify(activate.body)}`,
        );
      }
      const feed = await get(patients.D, '/content/campaigns/for-me');
      expect(feed.status).toBe(200);
      if (!(feed.body.items as unknown[])?.length) {
        throw new Error(`no campaign served: ${JSON.stringify(feed.body)}`);
      }
      const served = JSON.stringify(feed.body);
      expect(served).toContain(ctx.campaign);
      // C is not in the campaign audience at all: the segment is honoured, not ignored.
      const outside = await get(patients.C, '/content/campaigns/for-me');
      expect(JSON.stringify(outside.body)).not.toContain(ctx.campaign);
    });

    it('lets the article exclusion outrank the campaign inclusion for the same reader', async () => {
      // A is inside the campaign audience, so the only thing that can hold the
      // content back is the article's own exclusion — and it has to win. A campaign
      // inclusion is not a key that opens content hidden from this reader.
      const exclude = await post(
        admin,
        `/content/admin/articles/${ctx.campaignArticle}/audience-rules`,
        {
          name: 'verify exclude A from campaign content',
          effect: 'EXCLUDE',
          reason: 'this reader is on the study hold list for this content',
          // A is the only reader with an active treatment plan, so this names one
          // person and nobody else: the point is a reader-scoped exclusion, not a
          // rule that hides the article from the world.
          rule: { fact: 'HAS_ACTIVE_TREATMENT', value: { value: true } },
        },
      );
      if (exclude.status !== 200) {
        throw new Error(
          `exclude failed (${exclude.status}): ${JSON.stringify(exclude.body)}`,
        );
      }
      // The reader path, asked directly: the campaign audience says A may be shown
      // this campaign, the article says A may not read it, and the article wins.
      const blocked = await get(
        patients.A,
        `/content/articles/${ctx.campaignArticle}`,
      );
      expect(blocked.status).toBe(404);
      const campaignFeed = await get(patients.A, '/content/campaigns/for-me');
      expect(JSON.stringify(campaignFeed.body)).not.toContain(
        ctx.campaignArticle,
      );
      // A reader the exclusion does not name can still open it, which is what proves
      // the exclusion — and not a broken campaign or a bad gate — is the cause.
      const untouched = await get(
        patients.D,
        `/content/articles/${ctx.campaignArticle}`,
      );
      expect(untouched.status).toBe(200);
    });

    it('deactivates through the same door and stops serving immediately', async () => {
      const res = await post(
        admin,
        `/content/admin/campaigns/${ctx.campaign}/status`,
        { status: 'CANCELED' },
      );
      if (res.status !== 200) {
        throw new Error(
          `cancel failed (${res.status}): ${JSON.stringify(res.body)}`,
        );
      }
      const feed = await get(patients.D, '/content/campaigns/for-me');
      expect(JSON.stringify(feed.body)).not.toContain(ctx.campaign);
    });
  });

  // -------------------------------------------------------------- analytics
  describe('analytics', () => {
    it('aggregates the reader events without ever exposing who they came from', async () => {
      await post(patients.D, `/content/articles/${ctx.article}/interaction`, {
        kind: 'OPEN',
      });
      await post(patients.D, `/content/articles/${ctx.article}/interaction`, {
        kind: 'READ',
        read_seconds: '95',
      });
      await post(patients.D, `/content/articles/${ctx.article}/interaction`, {
        kind: 'HELPFUL',
      });
      const res = await get(
        admin,
        `/content/admin/articles/${ctx.article}/analytics`,
      );
      expect(res.status).toBe(200);
      const flat = JSON.stringify(res.body);
      expect(flat).not.toContain(patients.A.user_id);
      expect(res.body.article_id).toBe(ctx.article);
      expect(flat.toLowerCase()).not.toContain('verify-a@');
      expect(flat).not.toContain('phone');
      const byKind = res.body.by_kind as Array<{
        kind: string;
        events: number;
        readers_reached: number;
      }>;
      const kinds = new Map(byKind.map((row) => [row.kind, row]));
      expect(kinds.get('IMPRESSION')!.events).toBeGreaterThanOrEqual(1);
      // One reader reached the two event kinds; the aggregate must not double-count
      // the same reader across them.
      expect(kinds.get('READ')!.readers_reached).toBe(1);
      expect(kinds.get('HELPFUL')!.readers_reached).toBe(1);
      expect(kinds.get('READ')!.events).toBe(1);
      // Not-yet-real metrics are absent, not zero.
      for (const fake of ['delivered', 'purchases', 'revenue', 'sent']) {
        expect(flat.toLowerCase()).not.toContain(fake);
      }
    });
  });

  // -------------------------------------------------------------- security
  describe('security boundaries', () => {
    it('refuses anonymous access to every private content route', async () => {
      for (const path of [
        '/content/for-me',
        '/content/saved',
        '/content/articles/' + ctx.article,
        '/content/admin/articles',
        '/content/admin/campaigns',
        '/content/admin/segments',
        '/content/admin/ranking-config',
        '/content/admin/topics',
      ]) {
        const res = await request(app.getHttpServer()).get(path);
        expect([401, 403]).toContain(res.status);
      }
    });

    it('refuses a patient token on the whole admin surface', async () => {
      for (const [method, path] of [
        ['get', '/content/admin/articles'],
        ['post', '/content/admin/topics'],
        ['get', '/content/admin/segments'],
        ['post', '/content/admin/campaigns/activation/run'],
        ['get', '/content/admin/ranking-config'],
        ['post', '/content/admin/audience-rules/validate'],
        ['get', '/content/admin/campaigns'],
      ] as const) {
        const res = await (request(app.getHttpServer())
          [method](path)
          .set('Authorization', `Bearer ${patients.A.token}`)
          .send({}) as request.Test);
        expect([401, 403]).toContain(res.status);
      }
    });

    it('takes the reader identity from the token, so a user_id in the body changes nothing', async () => {
      const res = await request(app.getHttpServer())
        .get('/content/for-me')
        .set('Authorization', `Bearer ${patients.B.token}`)
        .query({ user_id: patients.A.user_id, user: patients.A.user_id });
      expect(res.status).toBe(200);
      // B's feed: the injected identifier is not a parameter the route accepts, so it
      // cannot reach another reader's data. A's article is absent for B (less-like).
      const forB = JSON.stringify(res.body);
      expect(forB).toContain('content');
      const aSaved = await get(patients.A, '/content/saved');
      expect(JSON.stringify(aSaved.body)).toContain(ctx.article);
    });

    it('rejects a malformed uuid on a path parameter instead of letting it reach SQL', async () => {
      const res = await get(patients.A, '/content/articles/not-a-uuid');
      expect(res.status).toBe(400);
    });

    it('refuses a negative page and an over-long limit from the query string', async () => {
      const page = await get(patients.A, '/content/for-me?page=0');
      expect(page.status).toBe(400);
      const limit = await get(patients.A, '/content/for-me?limit=99');
      expect(limit.status).toBe(400);
    });

    it('writes the audit trail for the decisions that change what readers see', async () => {
      // Exercise the staff provisioning route that must produce the password
      // rotation policy audit. An isolated database has no historical row to
      // borrow, and a synthetic audit insert would not prove the service path.
      const provisioned = await post(admin, '/admin/users', {
        first_name: 'Verify',
        last_name: 'Staff',
        email: 'verify-provisioned@verify.local',
        phone_number: nextPhone(),
        password: PASSWORD,
        password_confirmation: PASSWORD,
        role: 'support',
      });
      expect(provisioned.status).toBe(201);
      const policyAudit = await db.query(
        `SELECT payload FROM audit.medical_audit_log WHERE action='auth.user.create' AND entity_id=$1`,
        [provisioned.body.user_id],
      );
      expect(policyAudit).toHaveLength(1);
      expect(policyAudit[0].payload.must_change_password).toBe(true);
      const rows = (await db.query(
        `SELECT action, entity_type, COUNT(*)::int AS n FROM audit.medical_audit_log
          GROUP BY action, entity_type ORDER BY COUNT(*) DESC LIMIT 40`,
      )) as Array<{ action: string; entity_type: string; n: number }>;
      const flat = JSON.stringify(rows);
      // Every decision that changes what a reader is allowed to see is attributable.
      // A sweep that changes nothing writes no audit row — there is no decision to
      // attribute; every state change it does make goes through changeStatus below.
      for (const action of [
        'publish',
        'schedule',
        'create',
        'update',
        'status:',
      ]) {
        expect(flat).toContain(action);
      }
      // The trail records ids and decisions, never the reader's contact details.
      const payloads = (await db.query(
        `SELECT payload AS p FROM audit.medical_audit_log WHERE payload IS NOT NULL LIMIT 200`,
      )) as Array<{ p: unknown }>;
      // Serialize parsed jsonb once: double-encoding payload text escaped every
      // quote and made the password-key regexes incapable of matching a leak.
      const all = JSON.stringify(payloads.map((row) => row.p)).toLowerCase();
      for (const leak of ['phone_number', 'verify-a@verify.local']) {
        expect(all).not.toContain(leak);
      }
      // RELEASE-VERIFICATION QA-TEST-FIX-01.
      //
      // This used to assert `expect(all).not.toContain('password')`. That is a
      // false positive, not a security property: the staff-provisioning audit
      // row legitimately records the BOOLEAN POLICY FLAG
      // `{"must_change_password": true}`, whose key merely contains the
      // substring "password". The bare-word check therefore failed on a payload
      // that carries no credential material at all.
      //
      // Evidence gathered against the real audit table while correcting this:
      //   - `payload ~ '"password"\s*:'`            -> 0 rows (no credential value)
      //   - `payload ~ '\$2[aby]\$'` (bcrypt hash)  -> 0 rows
      //   - the only password-shaped key present is `must_change_password`
      //
      // The intent of the assertion is preserved and made precise: no secret
      // VALUE and no credential HASH may reach the audit trail. A policy flag
      // about password rotation is exactly the kind of decision the audit log
      // is supposed to record.
      expect(all).not.toMatch(/"password"\s*:/); // no plaintext credential value
      expect(all).not.toMatch(/"password_hash"\s*:/); // no stored digest
      expect(all).not.toMatch(/\$2[aby]\$\d{2}\$/); // no bcrypt hash material
      // And the policy flag itself must still be there — its absence would mean
      // provisioning stopped recording the rotation requirement.
      expect(all).toContain('must_change_password');
    });
  });

  // ------------------------------------------------------- mobile reader contract
  //
  // Phase 4/5: what the React Native app actually calls, asserted against the rows in
  // the database rather than against a fixture the test wrote. If one of these fails,
  // a screen in the app is showing something false.
  describe('mobile reader contract against the stored rows', () => {
    /** Every key name anywhere in a response body, lowercased. */
    function keysOf(
      value: unknown,
      into: Set<string> = new Set(),
    ): Set<string> {
      if (Array.isArray(value)) {
        value.forEach((child) => keysOf(child, into));
        return into;
      }
      if (!value || typeof value !== 'object') return into;
      for (const [key, child] of Object.entries(
        value as Record<string, unknown>,
      )) {
        into.add(key.toLowerCase());
        keysOf(child, into);
      }
      return into;
    }

    async function count(sql: string, params: unknown[]): Promise<number> {
      const rows = (await db.query(sql, params)) as Array<{
        n: number | string;
      }>;
      return Number(rows[0].n);
    }

    it('offers a published journey on the reader shelf, and never a draft', async () => {
      const draft = await post(admin, '/content/admin/journeys', {
        slug: 'verify-journey-draft',
        name: 'Draft journey',
        language: 'fa',
      });
      expect([200, 201]).toContain(draft.status);
      ctx.journeyDraft = String(draft.body.id);

      const res = await get(patients.C, '/content/journeys');
      expect(res.status).toBe(200);
      const rows = (res.body.items ?? res.body) as Array<
        Record<string, unknown>
      >;
      const shelf = rows.find((row) => row.id === ctx.journey);
      expect(shelf).toBeDefined();
      expect(rows.some((row) => row.id === ctx.journeyDraft)).toBe(false);

      // The step count is the database's count, not a number the service counted in JS
      // from an already-truncated list.
      const stored = await count(
        `SELECT COUNT(*)::int AS n FROM content.content_journey_step WHERE journey_id = $1`,
        [ctx.journey],
      );
      expect(Number(shelf!.step_count)).toBe(stored);
      expect(shelf!.enrollment).toBeNull();
    });

    it('answers 404, not 403, when a reader asks for a draft journey by id', async () => {
      const res = await get(
        patients.C,
        `/content/journeys/${ctx.journeyDraft}`,
      );
      expect(res.status).toBe(404);
    });

    it('turns a shelf row into an enrolment through the real start route, once', async () => {
      const before = await count(
        `SELECT COUNT(*)::int AS n FROM content.content_journey_enrollment WHERE user_id = $1 AND journey_id = $2`,
        [patients.C.user_id, ctx.journey],
      );
      expect(before).toBe(0);

      const started = await post(
        patients.C,
        `/content/journeys/${ctx.journey}/start`,
        {},
      );
      expect([200, 201]).toContain(started.status);
      await post(patients.C, `/content/journeys/${ctx.journey}/start`, {});

      expect(
        await count(
          `SELECT COUNT(*)::int AS n FROM content.content_journey_enrollment WHERE user_id = $1 AND journey_id = $2`,
          [patients.C.user_id, ctx.journey],
        ),
      ).toBe(1);

      const res = await get(patients.C, '/content/journeys');
      const shelf = (
        (res.body.items ?? res.body) as Array<Record<string, unknown>>
      ).find((row) => row.id === ctx.journey);
      const enrollment = shelf!.enrollment as Record<string, unknown>;
      expect(enrollment.status).toBe('ACTIVE');
      expect(Number(enrollment.completed_steps)).toBe(0);
    });

    it('hydrates a saved row with the article the reader actually saved', async () => {
      const saved = await post(
        patients.A,
        `/content/articles/${ctx.article}/save`,
        {},
      );
      expect([200, 201]).toContain(saved.status);

      const res = await get(patients.A, '/content/saved');
      expect(res.status).toBe(200);
      const rows = (res.body.items ?? res.body) as Array<
        Record<string, unknown>
      >;
      const row = rows.find((item) => item.target_id === ctx.article);
      expect(row).toBeDefined();
      const article = row!.article as Record<string, unknown>;
      const [title] = (await db.query(
        `SELECT title FROM content.content_article WHERE id = $1`,
        [ctx.article],
      )) as Array<{ title: string }>;
      expect(article.title).toBe(title.title);
      expect(typeof article.slug).toBe('string');
      expect(Object.prototype.hasOwnProperty.call(article, 'body')).toBe(false);

      // The other reader's list is their own, and never a mirror.
      const other = await get(patients.C, '/content/saved');
      const otherRows = (other.body.items ?? other.body) as Array<
        Record<string, unknown>
      >;
      expect(otherRows.some((item) => item.target_id === ctx.article)).toBe(
        false,
      );
    });

    it('keeps one reader’s journey progress out of another reader’s view', async () => {
      const mine = await get(patients.C, `/content/journeys/${ctx.journey}`);
      const theirs = await get(patients.D, `/content/journeys/${ctx.journey}`);
      expect(mine.status).toBe(200);
      expect(theirs.status).toBe(200);
      expect(mine.body.enrollment).not.toBeNull();
      expect(theirs.body.enrollment).toBeNull();
      expect(((theirs.body.completed_step_ids ?? []) as unknown[]).length).toBe(
        0,
      );
    });

    it('never serialises the author account, the audience rules, or any credential', async () => {
      const res = await get(patients.A, `/content/articles/${ctx.article}`);
      expect(res.status).toBe(200);
      const keys = keysOf(res.body);
      for (const forbidden of [
        'password_hash',
        'salt',
        'email',
        'phone_number',
        'audience_rules',
        'author',
        'refresh_token',
        'verification_code',
      ]) {
        expect(keys.has(forbidden)).toBe(false);
      }
      const text = JSON.stringify(res.body);
      expect(text).not.toContain('@verify.local');
      expect(text).not.toContain('Verify!2026');
      // Slots keep the code the app routes on, even when the article is read cold.
      for (const slot of (res.body.slots ?? []) as Array<
        Record<string, unknown>
      >) {
        expect(Object.prototype.hasOwnProperty.call(slot, 'code')).toBe(true);
      }
    });

    it('records one impression row per reader per article per day, not one per call', async () => {
      const before = await count(
        `SELECT COUNT(*)::int AS n FROM content.content_interaction WHERE user_id = $1 AND article_id = $2 AND kind = 'IMPRESSION'`,
        [patients.B.user_id, ctx.article],
      );
      await post(patients.B, `/content/articles/${ctx.article}/impression`, {});
      await post(patients.B, `/content/articles/${ctx.article}/impression`, {});
      const after = await count(
        `SELECT COUNT(*)::int AS n FROM content.content_interaction WHERE user_id = $1 AND article_id = $2 AND kind = 'IMPRESSION'`,
        [patients.B.user_id, ctx.article],
      );
      expect(after - before).toBeLessThanOrEqual(1);
    });

    it('removes a hidden article for that reader and for nobody else', async () => {
      const hidden = await post(
        patients.D,
        `/content/articles/${ctx.article}/hide`,
        {},
      );
      expect([200, 201]).toContain(hidden.status);

      const forD = await get(patients.D, '/content/for-me');
      const forA = await get(patients.A, '/content/for-me');
      expect(JSON.stringify(forD.body)).not.toContain(ctx.article);
      expect(JSON.stringify(forA.body)).toContain(ctx.article);

      // And the exclusion is durable, not a client-side list: the row is what the
      // feed reads on the next request.
      expect(
        await count(
          `SELECT COUNT(*)::int AS n FROM content.content_user_preference WHERE user_id = $1 AND kind = 'HIDDEN' AND target_id = $2`,
          [patients.D.user_id, ctx.article],
        ),
      ).toBe(1);
    });
  });
});

// ------------------------------------------------------------------- helpers
let phoneSeq = 900;
function nextPhone(): string {
  phoneSeq += 1;
  return `+31000${phoneSeq}`;
}

async function insert(
  db: DataSource,
  table: string,
  values: Record<string, unknown>,
  pk: string,
): Promise<string> {
  const keys = Object.keys(values);
  const sql = `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING ${pk}`;
  const rows = (await db.query(
    sql,
    keys.map((key) => values[key]),
  )) as Array<Record<string, unknown>>;
  return String(rows[0][pk]);
}

async function seedActor(
  db: DataSource,
  prefix: string,
  role: string,
): Promise<Actor> {
  const salt = '11'.repeat(16);
  const user_id = await insert(
    db,
    'auth.users',
    {
      phone_number: nextPhone(),
      email: `${prefix}@verify.local`,
      password_hash: await bcrypt.hash(PASSWORD + salt, 4),
      salt,
      // auth.users CHECK requires the lowercase enum value - normalize here so
      // every caller passes through the same guard (assertions unchanged).
      role: role.toLowerCase(),
      status: 'active',
      onboarding_completed: true,
      preferred_language: 'fa',
    },
    'user_id',
  );
  const app = currentApp!;
  const res = await request(app.getHttpServer())
    .post('/auth/login')
    .send({ email: `${prefix}@verify.local`, password: PASSWORD });
  if (res.status !== 200) {
    throw new Error(
      `login failed for ${prefix}: ${res.status} ${JSON.stringify(res.body)}`,
    );
  }
  return {
    email: `${prefix}@verify.local`,
    token: res.body.access_token,
    user_id,
    role,
  };
}

async function seedReader(
  db: DataSource,
  prefix: string,
  options: {
    dob: string;
    meds: string[];
    condition?: string;
    inactiveMeds?: string[];
    plan?: { start_days_ago: number };
    adherence?: { taken: number; missed: number };
  },
): Promise<Actor> {
  const actor = await seedActor(db, prefix, 'PATIENT');
  const patient_id = await insert(
    db,
    'user_profiles.patients',
    {
      user_id: actor.user_id,
      first_name: 'Verify',
      last_name: prefix.slice(-1),
      date_of_birth: options.dob,
      gender: 'MALE',
      status: 'active',
    },
    'patient_id',
  );
  const pmIds: string[] = [];
  for (const medication_id of options.meds) {
    pmIds.push(
      await insert(
        db,
        'medication.patient_medications',
        {
          patient_id,
          medication_id,
          condition_id: options.condition ?? null,
          is_active: true,
        },
        'patient_medication_id',
      ),
    );
  }
  for (const medication_id of options.inactiveMeds ?? []) {
    await insert(
      db,
      'medication.patient_medications',
      {
        patient_id,
        medication_id,
        condition_id: options.condition ?? null,
        is_active: false,
      },
      'patient_medication_id',
    );
  }
  if (options.plan && pmIds[0]) {
    const start = new Date(
      Date.now() - options.plan.start_days_ago * 86_400_000,
    ).toISOString();
    const plan_id = await insert(
      db,
      'medication.medication_plans',
      {
        patient_medication_id: pmIds[0],
        plan_type: 'DAILY',
        frequency_count: 1,
        frequency_unit: 'DAY',
        start_date: start,
      },
      'plan_id',
    );
    // One dose per day: the table is unique on (patient medication, expected
    // moment), so the window walks backwards one day at a time.
    const doses: Array<readonly ['taken' | 'missed', number]> = [
      ...Array.from(
        { length: options.adherence?.taken ?? 0 },
        (_x, i) => ['taken', 6 + i] as const,
      ),
      ...Array.from(
        { length: options.adherence?.missed ?? 0 },
        (_x, i) => ['missed', 3 + i] as const,
      ),
    ];
    for (const [status, offset] of doses) {
      await insert(
        db,
        'medication.medication_adherence',
        {
          patient_medication_id: pmIds[0],
          medication_plan_id: plan_id,
          expected_at: new Date(Date.now() - offset * 86_400_000).toISOString(),
          taken_at:
            status === 'taken'
              ? new Date(Date.now() - offset * 86_400_000).toISOString()
              : null,
          status,
        },
        'adherence_id',
      );
    }
  }
  return actor;
}

// The suite talks to the booted application through these three helpers, so that a
// 401 from a forgotten header is impossible and the audit trail of what was sent
// stays readable.
let currentApp: INestApplication | undefined;

async function post(actor: Actor, path: string, body: unknown) {
  const res = await request(currentApp!.getHttpServer())
    .post(path)
    .set('Authorization', `Bearer ${actor.token}`)
    .send(body as object);
  report(path, res);
  return res;
}

async function get(actor: Actor, path: string) {
  const res = await request(currentApp!.getHttpServer())
    .get(path)
    .set('Authorization', `Bearer ${actor.token}`);
  report(path, res);
  return res;
}

/**
 * Any refusal is echoed with its body while the suite runs, so a failing assertion
 * can be read without re-running anything: these are the responses the admin panel
 * would have shown an editor.
 */
function report(path: string, res: request.Response) {
  if (res.status >= 400) {
    console.log(
      `REFUSED ${res.status} ${path} ${JSON.stringify(res.body).slice(0, 500)}`,
    );
  }
}

async function estimate(actor: Actor, rule: Record<string, unknown>) {
  const res = await post(actor, '/content/admin/audience-rules/estimate', {
    rule,
  });
  if (res.status !== 200) {
    throw new Error(
      `estimate failed (${res.status}): ${JSON.stringify(res.body)}`,
    );
  }
  return res.body as Record<string, unknown> & {
    estimated_count: number;
    breakdown_by_role: Array<{ role: string; count: number }>;
    warnings: string[];
    facts_used: string[];
    population_size: number;
  };
}

/** Delete everything this suite owns, in an order the foreign keys accept. */
async function resetVerifyData(db: DataSource): Promise<void> {
  const statements = [
    `DELETE FROM content.content_interaction WHERE article_id IN (SELECT id FROM content.content_article WHERE slug LIKE 'verify-%')`,
    `DELETE FROM content.content_journey_progress WHERE enrollment_id IN (SELECT id FROM content.content_journey_enrollment WHERE journey_id IN (SELECT id FROM content.content_journey WHERE slug LIKE 'verify-%'))`,
    `DELETE FROM content.content_journey_enrollment WHERE journey_id IN (SELECT id FROM content.content_journey WHERE slug LIKE 'verify-%')`,
    `DELETE FROM content.content_journey_step WHERE journey_id IN (SELECT id FROM content.content_journey WHERE slug LIKE 'verify-%')`,
    `DELETE FROM content.content_journey WHERE slug LIKE 'verify-%'`,
    `DELETE FROM content.content_audience_rule WHERE subject_type = 'CONTENT_ARTICLE' AND subject_id IN (SELECT id FROM content.content_article WHERE slug LIKE 'verify-%')`,
    `DELETE FROM content.content_audience_rule WHERE subject_type = 'CONTENT_SEGMENT' AND subject_id IN (SELECT id FROM content.content_segment WHERE name LIKE 'verify %')`,
    `DELETE FROM content.content_audience_rule WHERE subject_type = 'CONTENT_CAMPAIGN' AND subject_id IN (SELECT id FROM content.content_campaign WHERE name LIKE 'verify %')`,
    `DELETE FROM content.content_product WHERE article_id IN (SELECT id FROM content.content_article WHERE slug LIKE 'verify-%')`,
    `DELETE FROM content.content_action_slot WHERE article_id IN (SELECT id FROM content.content_article WHERE slug LIKE 'verify-%')`,
    `DELETE FROM content.content_campaign WHERE name LIKE 'verify %'`,
    `DELETE FROM content.content_segment WHERE slug LIKE 'verify-%' OR name LIKE 'verify %'`,
    `DELETE FROM content.content_campaign WHERE slug LIKE 'verify-%'`,
    `DELETE FROM content.content_journey WHERE slug LIKE 'verify-%'`,
    `DELETE FROM content.content_tag WHERE slug LIKE 'verify-%'`,
    `DELETE FROM content.content_topic WHERE slug LIKE 'verify-%'`,
    `DELETE FROM content.content_user_preference WHERE user_id IN (SELECT user_id FROM auth.users WHERE email LIKE '%@verify.local')`,
    `DELETE FROM content.content_user_settings WHERE user_id IN (SELECT user_id FROM auth.users WHERE email LIKE '%@verify.local')`,
    `DELETE FROM content.content_article WHERE slug LIKE 'verify-%'`,
    `DELETE FROM content.content_action WHERE code LIKE 'verify-%'`,
    `DELETE FROM content.content_tag WHERE slug LIKE 'verify-%'`,
    `DELETE FROM content.content_topic WHERE slug LIKE 'verify-%'`,
    `DELETE FROM medication.medication_adherence WHERE patient_medication_id IN (SELECT pm.patient_medication_id FROM medication.patient_medications pm JOIN user_profiles.patients p ON p.patient_id = pm.patient_id JOIN auth.users u ON u.user_id = p.user_id WHERE u.email LIKE '%@verify.local')`,
    `DELETE FROM medication.medication_plans WHERE patient_medication_id IN (SELECT pm.patient_medication_id FROM medication.patient_medications pm JOIN user_profiles.patients p ON p.patient_id = pm.patient_id JOIN auth.users u ON u.user_id = p.user_id WHERE u.email LIKE '%@verify.local')`,
    `DELETE FROM medication.patient_medications WHERE patient_id IN (SELECT p.patient_id FROM user_profiles.patients p JOIN auth.users u ON u.user_id = p.user_id WHERE u.email LIKE '%@verify.local')`,
    `DELETE FROM user_profiles.patients WHERE user_id IN (SELECT user_id FROM auth.users WHERE email LIKE '%@verify.local')`,
    `DELETE FROM user_profiles.pharmacists WHERE user_id IN (SELECT user_id FROM auth.users WHERE email LIKE '%@verify.local')`,
    `DELETE FROM pharmacy.pharmacy_inventory WHERE pharmacy_id IN (SELECT pharmacy_id FROM pharmacy.pharmacies WHERE license_number = 'LIC-VERIFY-1')`,
    `DELETE FROM pharmacy.pharmacies WHERE license_number = 'LIC-VERIFY-1'`,
    `DELETE FROM medication.medical_conditions WHERE name = 'Diabetes type 2'`,
    `DELETE FROM medication.medications WHERE name IN ('Insolin XR 500', 'Metaformin 850')`,
    `DELETE FROM auth.user_sessions WHERE user_id IN (SELECT user_id FROM auth.users WHERE email LIKE '%@verify.local')`,
    `DELETE FROM auth.user_devices WHERE user_id IN (SELECT user_id FROM auth.users WHERE email LIKE '%@verify.local')`,
    `DELETE FROM audit.medical_audit_log WHERE entity_id IN (SELECT id FROM content.content_article WHERE slug LIKE 'verify-%')`,
    `DELETE FROM auth.users WHERE email LIKE '%@verify.local'`,
  ];
  for (const sql of statements) {
    await db.query(sql).catch(() => undefined);
  }
}

/**
 * The same count, reached through a saved segment: the segment endpoint runs the
 * shared audience engine, so this is a second entry point on the same numbers and it
 * leaves the estimate route's twelve-calls-a-minute budget alone.
 */
async function estimateViaSegment(
  actor: Actor,
  slug: string,
  rule: Record<string, unknown>,
) {
  const created = await post(actor, '/content/admin/segments', {
    slug,
    name: slug,
    rule,
  });
  if (created.status !== 200 && created.status !== 201) {
    throw new Error(
      `segment create failed (${created.status}): ${JSON.stringify(created.body)}`,
    );
  }
  const stored = created.body.estimate as {
    estimated_count: number;
    warnings: string[];
  };
  // The stored snapshot and a fresh estimate must agree: the segment does not keep a
  // member list, it re-runs the shared engine.
  const res = await post(
    actor,
    `/content/admin/segments/${created.body.segment.id}/estimate`,
    {},
  );
  if (res.status !== 200) {
    throw new Error(
      `segment estimate failed (${res.status}): ${JSON.stringify(res.body)}`,
    );
  }
  expect((res.body as { estimated_count: number }).estimated_count).toBe(
    stored.estimated_count,
  );
  return stored;
}
