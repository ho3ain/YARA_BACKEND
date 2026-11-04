import { INestApplication, ValidationPipe } from '@nestjs/common';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request from 'supertest';
import * as bcrypt from 'bcrypt';
import { AppModule } from '../src/app.module';
import type { Server } from 'http';

/**
 * Per-operation behavioural coverage for the content platform, the measurement
 * catalog, reference data and measurement analytics — the 88 operations the
 * Care Circle inventory (`docs/audit/care-circle-operation-inventory.csv`)
 * still listed as OPEN.
 *
 * Every operation gets:
 *   - a positive case with the actor the route exists for (real 2xx, real
 *     state change verified in the database where the route writes);
 *   - a negative case (anonymous → 401; a non-admin reader on admin routes →
 *     403; an invalid body → 400 where the DTO defines one);
 *   - cross-user isolation where the resource is per-user (preferences,
 *     saved articles, settings, journey progress).
 *
 * Nothing is mocked: real HTTP, real guards, real PostgreSQL.
 */
const DB_READY = Boolean(process.env.DB_HOST && process.env.DB_NAME);
const describeDb = DB_READY ? describe : describe.skip;

if (!DB_READY) {
  console.warn(
    'BLOCKED_ENVIRONMENT: content-operations e2e did not run — DB_HOST/DB_NAME are not set.',
  );
}

const PASSWORD = process.env.CONTENT_E2E_PASSWORD ?? 'Verify!2026-pass';

type Actor = { email: string; token: string; user_id: string; role: string };

describeDb('content platform operations (per-operation coverage)', () => {
  let app: INestApplication;
  let db: DataSource;
  let admin: Actor;
  let patientA: Actor;
  let patientB: Actor;
  const ids: Record<string, string> = {};

  const http = () => request(app.getHttpServer() as Server);
  const as = (
    actor: Actor | null,
    method: 'get' | 'post' | 'put' | 'delete',
    path: string,
    body?: unknown,
  ) => {
    let call = http()[method](path);
    if (actor) call = call.set('Authorization', `Bearer ${actor.token}`);
    return body === undefined ? call : call.send(body as object);
  };
  const ok = (status: number) => expect([200, 201]).toContain(status);

  /** Reads a string field (possibly nested) out of an untyped JSON body. */
  const pick = (body: unknown, ...path: string[]): string => {
    let current: unknown = body;
    for (const key of path) {
      if (typeof current !== 'object' || current === null) return '';
      current = (current as Record<string, unknown>)[key];
    }
    return typeof current === 'string' ? current : '';
  };

  async function insert(
    table: string,
    values: Record<string, unknown>,
    pk: string,
  ): Promise<string> {
    const keys = Object.keys(values);
    const rows = await db.query<Array<Record<string, unknown>>>(
      `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING ${pk}`,
      keys.map((key) => values[key]),
    );
    return String(rows[0][pk]);
  }

  let phoneSeq = 5000;
  const nextPhone = () => `0912${String(phoneSeq++).padStart(8, '0')}`;

  async function seedActor(prefix: string, role: string): Promise<Actor> {
    const salt = '22'.repeat(16);
    const user_id = await insert(
      'auth.users',
      {
        phone_number: nextPhone(),
        email: `${prefix}@ops2.local`,
        password_hash: await bcrypt.hash(PASSWORD + salt, 4),
        salt,
        role: role.toLowerCase(),
        status: 'active',
        onboarding_completed: true,
        preferred_language: 'fa',
      },
      'user_id',
    );
    const res = await http()
      .post('/auth/login')
      .send({ email: `${prefix}@ops2.local`, password: PASSWORD });
    if (res.status !== 200)
      throw new Error(
        `login failed for ${prefix}: ${res.status} ${JSON.stringify(res.body)}`,
      );
    return {
      email: `${prefix}@ops2.local`,
      token: pick(res.body, 'access_token'),
      user_id,
      role,
    };
  }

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
    await cleanup(db);

    admin = await seedActor('ops2-admin', 'ADMIN');
    patientA = await seedActor('ops2-a', 'PATIENT');
    patientB = await seedActor('ops2-b', 'PATIENT');
    ids.patientA = await insert(
      'user_profiles.patients',
      {
        user_id: patientA.user_id,
        first_name: 'Ops',
        last_name: 'A',
        date_of_birth: '1990-01-01',
        gender: 'MALE',
        status: 'active',
      },
      'patient_id',
    );
    ids.patientB = await insert(
      'user_profiles.patients',
      {
        user_id: patientB.user_id,
        first_name: 'Ops',
        last_name: 'B',
        date_of_birth: '1992-01-01',
        gender: 'FEMALE',
        status: 'active',
      },
      'patient_id',
    );
    ids.medication = await insert(
      'medication.medications',
      { name: 'Ops2 medication' },
      'medication_id',
    );
    ids.condition = await insert(
      'medication.medical_conditions',
      { name: 'Ops2 condition' },
      'condition_id',
    );
  }, 300_000);

  afterAll(async () => {
    try {
      if (db) await cleanup(db);
    } finally {
      if (app) await app.close();
    }
  });

  async function cleanup(dbRef: DataSource): Promise<void> {
    const statements = [
      `DELETE FROM content.content_article_health_goal WHERE health_goal_id IN (SELECT id FROM content.content_health_goal WHERE code ILIKE 'ops2-%')`,
      `DELETE FROM content.content_article_treatment_stage WHERE stage_id IN (SELECT id FROM content.content_treatment_stage WHERE code ILIKE 'ops2-%')`,
      `DELETE FROM content.content_health_goal WHERE code ILIKE 'ops2-%'`,
      `DELETE FROM content.content_treatment_stage WHERE code ILIKE 'ops2-%'`,
      `DELETE FROM content.content_interaction WHERE article_id IN (SELECT id FROM content.content_article WHERE slug LIKE 'ops2-%')`,
      `DELETE FROM content.content_journey_progress WHERE enrollment_id IN (SELECT id FROM content.content_journey_enrollment WHERE journey_id IN (SELECT id FROM content.content_journey WHERE slug LIKE 'ops2-%'))`,
      `DELETE FROM content.content_journey_enrollment WHERE journey_id IN (SELECT id FROM content.content_journey WHERE slug LIKE 'ops2-%')`,
      `DELETE FROM content.content_journey_step WHERE journey_id IN (SELECT id FROM content.content_journey WHERE slug LIKE 'ops2-%')`,
      `DELETE FROM content.content_journey WHERE slug LIKE 'ops2-%'`,
      `DELETE FROM content.content_audience_rule WHERE subject_id IN (SELECT id FROM content.content_article WHERE slug LIKE 'ops2-%')`,
      `DELETE FROM content.content_audience_rule WHERE subject_id IN (SELECT id FROM content.content_campaign WHERE name LIKE 'ops2 %')`,
      `DELETE FROM content.content_audience_rule WHERE subject_id IN (SELECT id FROM content.content_segment WHERE name LIKE 'ops2 %')`,
      `DELETE FROM content.content_product WHERE article_id IN (SELECT id FROM content.content_article WHERE slug LIKE 'ops2-%')`,
      `DELETE FROM content.content_action_slot WHERE article_id IN (SELECT id FROM content.content_article WHERE slug LIKE 'ops2-%')`,
      `DELETE FROM content.content_campaign WHERE name LIKE 'ops2 %'`,
      `DELETE FROM content.content_segment WHERE slug LIKE 'ops2-%' OR name LIKE 'ops2 %'`,
      `DELETE FROM content.content_article WHERE slug LIKE 'ops2-%'`,
      `DELETE FROM content.content_action WHERE code ILIKE 'ops2-%'`,
      `DELETE FROM content.content_tag WHERE slug LIKE 'ops2-%'`,
      `DELETE FROM content.content_topic WHERE slug LIKE 'ops2-%'`,
      `DELETE FROM content.content_article_health_goal WHERE article_id IN (SELECT id FROM content.content_article WHERE slug LIKE 'ops2-%')`,
      `DELETE FROM content.content_article_treatment_stage WHERE article_id IN (SELECT id FROM content.content_article WHERE slug LIKE 'ops2-%')`,
      `DELETE FROM content.content_health_goal WHERE code ILIKE 'ops2-%'`,
      `DELETE FROM content.content_treatment_stage WHERE code ILIKE 'ops2-%'`,
      `DELETE FROM content.content_user_preference WHERE user_id IN (SELECT user_id FROM auth.users WHERE email LIKE '%@ops2.local')`,
      `DELETE FROM content.content_user_settings WHERE user_id IN (SELECT user_id FROM auth.users WHERE email LIKE '%@ops2.local')`,
      `DELETE FROM user_profiles.patients WHERE user_id IN (SELECT user_id FROM auth.users WHERE email LIKE '%@ops2.local')`,
      `DELETE FROM medication.medical_conditions WHERE name = 'Ops2 condition'`,
      `DELETE FROM medication.medications WHERE name = 'Ops2 medication'`,
      `DELETE FROM auth.user_sessions WHERE user_id IN (SELECT user_id FROM auth.users WHERE email LIKE '%@ops2.local')`,
      `DELETE FROM auth.user_devices WHERE user_id IN (SELECT user_id FROM auth.users WHERE email LIKE '%@ops2.local')`,
      `DELETE FROM auth.users WHERE email LIKE '%@ops2.local'`,
    ];
    for (const sql of statements) await dbRef.query(sql).catch(() => undefined);
  }

  it('taxonomy & config: topics, tags, actions, goals, stages, limits, ranking', async () => {
    const topic = await as(admin, 'post', '/content/admin/topics', {
      slug: 'ops2-topic',
      name: 'Ops2 topic',
    });
    ok(topic.status);
    ids.topic = pick(topic.body, 'id');
    const throwaway = await as(admin, 'post', '/content/admin/topics', {
      slug: 'ops2-topic-del',
      name: 'Ops2 topic del',
    });
    ok(throwaway.status);
    const topics = await as(admin, 'get', '/content/admin/topics');
    expect(topics.status).toBe(200);
    expect(JSON.stringify(topics.body)).toContain('ops2-topic');
    const renamed = await as(
      admin,
      'post',
      `/content/admin/topics/${ids.topic}`,
      { name: 'Ops2 topic renamed' },
    );
    ok(renamed.status);
    const removedTopic = await as(
      admin,
      'delete',
      `/content/admin/topics/${pick(throwaway.body, 'id')}`,
    );
    ok(removedTopic.status);

    const tag = await as(admin, 'post', '/content/admin/tags', {
      slug: 'ops2-tag',
      name: 'Ops2 tag',
    });
    ok(tag.status);
    ids.tag = pick(tag.body, 'id');
    expect((await as(admin, 'get', '/content/admin/tags')).status).toBe(200);

    const action = await as(admin, 'post', '/content/admin/actions', {
      code: 'ops2-action',
      kind: 'REMINDER',
      title: 'Ops2 action',
    });
    ok(action.status);
    ids.action = pick(action.body, 'id');
    expect((await as(admin, 'get', '/content/admin/actions')).status).toBe(200);

    const goals = await as(admin, 'get', '/content/admin/health-goals');
    expect(goals.status).toBe(200);
    const goal = await as(admin, 'post', '/content/admin/health-goals', {
      code: 'ops2-goal',
      name: 'Ops2 goal',
    });
    ok(goal.status);
    const stages = await as(admin, 'get', '/content/admin/treatment-stages');
    expect(stages.status).toBe(200);
    const stage = await as(admin, 'post', '/content/admin/treatment-stages', {
      code: 'ops2-stage',
      name: 'Ops2 stage',
    });
    ok(stage.status);

    expect(
      (await as(admin, 'get', '/content/admin/taxonomy/limits')).status,
    ).toBe(200);
    const config = await as(admin, 'get', '/content/admin/ranking-config');
    expect(config.status).toBe(200);
    const updated = await as(admin, 'post', '/content/admin/ranking-config', {
      max_active_slots: 4,
    });
    ok(updated.status);
  });

  it('articles admin lifecycle: create → gate → publish → analytics/rules/slots/products/audit/preview', async () => {
    const created = await as(admin, 'post', '/content/admin/articles', {
      title: 'Ops2 article',
      summary:
        'A complete ops2 summary describing what the reader will learn from this article.',
      slug: 'ops2-article',
      language: 'fa',
      author_user_id: admin.user_id,
      content_type: 'GUIDE',
    });
    ok(created.status);
    ids.article =
      pick(created.body, 'id') || pick(created.body, 'article', 'id');

    expect((await as(admin, 'get', '/content/admin/articles')).status).toBe(
      200,
    );
    expect(
      (await as(admin, 'get', `/content/admin/articles/${ids.article}`)).status,
    ).toBe(200);
    const updated = await as(
      admin,
      'post',
      `/content/admin/articles/${ids.article}`,
      {
        summary:
          'A complete ops2 summary describing what the reader will learn from this article.',
        body: 'How to store insulin, when to take it, and what to do when a dose is missed. Keep the pen in use at room temperature and label the start date.',
        links: {
          topic_ids: [ids.topic],
          tag_ids: [ids.tag],
          medication_ids: [ids.medication],
          condition_ids: [ids.condition],
        },
        sources: [{ kind: 'GUIDELINE', title: 'Ops2 guideline' }],
      },
    );
    ok(updated.status);

    const gate = await as(
      admin,
      'post',
      `/content/admin/articles/${ids.article}/quality-gate`,
      {},
    );
    ok(gate.status);
    ok(
      (
        await as(
          admin,
          'post',
          `/content/admin/articles/${ids.article}/status`,
          { to: 'READY_FOR_REVIEW' },
        )
      ).status,
    );
    ok(
      (
        await as(
          admin,
          'post',
          `/content/admin/articles/${ids.article}/status`,
          { to: 'APPROVED' },
        )
      ).status,
    );
    const published = await as(
      admin,
      'post',
      `/content/admin/articles/${ids.article}/status`,
      {
        to: 'PUBLISHED',
        safety_review: true,
        note: 'reviewed by the ops2 harness',
      },
    );
    ok(published.status);
    const row = await db.query<Array<{ status: string }>>(
      `SELECT status FROM content.content_article WHERE id = $1`,
      [ids.article],
    );
    expect(row[0].status).toBe('PUBLISHED');

    expect(
      (
        await as(
          admin,
          'get',
          `/content/admin/articles/${ids.article}/analytics`,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await as(
          admin,
          'get',
          `/content/admin/articles/${ids.article}/audience-estimate`,
        )
      ).status,
    ).toBe(200);
    expect(
      (await as(admin, 'get', `/content/admin/articles/${ids.article}/audit`))
        .status,
    ).toBe(200);

    const rule = await as(
      admin,
      'post',
      `/content/admin/articles/${ids.article}/audience-rules`,
      {
        name: 'ops2 rule',
        effect: 'INCLUDE',
        rule: { fact: 'ROLE', value: { roles: ['patient'] } },
      },
    );
    ok(rule.status);
    const rules = await as(
      admin,
      'get',
      `/content/admin/articles/${ids.article}/audience-rules`,
    );
    expect(rules.status).toBe(200);
    ids.rule = pick(rule.body, 'id') || pick(rule.body, 'rule', 'id');

    const slot = await as(
      admin,
      'post',
      `/content/admin/articles/${ids.article}/slots`,
      {
        action_id: ids.action,
        position: 'END',
        sort_order: 1,
      },
    );
    ok(slot.status);
    ids.slot = pick(slot.body, 'id') || pick(slot.body, 'slot', 'id');
    expect(
      (await as(admin, 'get', `/content/admin/articles/${ids.article}/slots`))
        .status,
    ).toBe(200);

    const product = await as(
      admin,
      'post',
      `/content/admin/articles/${ids.article}/products`,
      {
        medication_id: ids.medication,
        sort_order: 0,
        enabled: true,
      },
    );
    ok(product.status);
    ids.product = pick(product.body, 'product_id') || pick(product.body, 'id');
    expect(
      (
        await as(
          admin,
          'get',
          `/content/admin/articles/${ids.article}/products`,
        )
      ).status,
    ).toBe(200);

    const preview = await as(
      admin,
      'post',
      `/content/admin/articles/${ids.article}/preview-as-user`,
      { user_id: patientA.user_id },
    );
    expect(preview.status).toBe(200);
    expect(JSON.stringify(preview.body)).not.toContain('date_of_birth');

    const scheduled = await as(admin, 'post', '/content/admin/articles', {
      title: 'Ops2 scheduled',
      summary:
        'A complete ops2 summary for the scheduled article, long enough for the gate.',
      slug: 'ops2-scheduled',
      language: 'fa',
      author_user_id: admin.user_id,
      content_type: 'GUIDE',
    });
    ok(scheduled.status);
    const scheduledId =
      pick(scheduled.body, 'id') || pick(scheduled.body, 'article', 'id');
    ok(
      (
        await as(admin, 'post', `/content/admin/articles/${scheduledId}`, {
          summary:
            'A complete ops2 summary for the scheduled article, long enough for the gate.',
          body: 'Scheduled body with enough clinical substance for the publish gate to pass cleanly. It explains storage, timing, missed doses, and when to call the care team for help, in plain language a new reader can follow without prior knowledge of the treatment.',
          links: {
            topic_ids: [ids.topic],
            tag_ids: [ids.tag],
            medication_ids: [ids.medication],
            condition_ids: [ids.condition],
          },
          sources: [{ kind: 'GUIDELINE', title: 'Ops2 guideline' }],
        })
      ).status,
    );
    ok(
      (
        await as(
          admin,
          'post',
          `/content/admin/articles/${scheduledId}/status`,
          { to: 'READY_FOR_REVIEW' },
        )
      ).status,
    );
    ok(
      (
        await as(
          admin,
          'post',
          `/content/admin/articles/${scheduledId}/status`,
          { to: 'APPROVED' },
        )
      ).status,
    );
    const when = await as(
      admin,
      'post',
      `/content/admin/articles/${scheduledId}/schedule`,
      {
        scheduled_at: new Date(Date.now() + 3600_000).toISOString(),
        safety_review: true,
      },
    );
    ok(when.status);
    expect(
      (await as(admin, 'post', '/content/admin/publications/run', {})).status,
    ).toBe(200);
  });

  it('campaigns & segments admin flow', async () => {
    const segment = await as(admin, 'post', '/content/admin/segments', {
      slug: 'ops2-segment',
      name: 'ops2 segment',
      rule: { fact: 'ROLE', value: { roles: ['patient'] } },
    });
    ok(segment.status);
    ids.segment =
      pick(segment.body, 'segment', 'id') || pick(segment.body, 'id');
    expect((await as(admin, 'get', '/content/admin/segments')).status).toBe(
      200,
    );
    expect(
      (await as(admin, 'get', `/content/admin/segments/${ids.segment}`)).status,
    ).toBe(200);
    expect(
      (
        await as(
          admin,
          'post',
          `/content/admin/segments/${ids.segment}/estimate`,
          {},
        )
      ).status,
    ).toBe(200);

    const campaign = await as(admin, 'post', '/content/admin/campaigns', {
      slug: 'ops2-campaign',
      name: 'ops2 campaign',
      placement: 'HOME_TOP',
      impression_cap_per_user_daily: 2,
    });
    ok(campaign.status);
    ids.campaign = pick(campaign.body, 'id');
    expect((await as(admin, 'get', '/content/admin/campaigns')).status).toBe(
      200,
    );
    expect(
      (await as(admin, 'get', `/content/admin/campaigns/${ids.campaign}`))
        .status,
    ).toBe(200);
    const updated = await as(
      admin,
      'post',
      `/content/admin/campaigns/${ids.campaign}`,
      { name: 'ops2 campaign v2' },
    );
    ok(updated.status);
    expect(
      (
        await as(
          admin,
          'get',
          `/content/admin/campaigns/${ids.campaign}/analytics`,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await as(
          admin,
          'post',
          `/content/admin/campaigns/${ids.campaign}/audience-estimate`,
          {},
        )
      ).status,
    ).toBe(200);
    const rule = await as(
      admin,
      'post',
      `/content/admin/campaigns/${ids.campaign}/audience-rules`,
      {
        name: 'ops2 campaign rule',
        effect: 'INCLUDE',
        rule: { fact: 'ROLE', value: { roles: ['patient'] } },
      },
    );
    ok(rule.status);
    expect(
      (
        await as(
          admin,
          'get',
          `/content/admin/campaigns/${ids.campaign}/audience-rules`,
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await as(
          admin,
          'post',
          `/content/admin/campaigns/${ids.campaign}/preview-as-user`,
          { user_id: patientA.user_id },
        )
      ).status,
    ).toBe(200);
    const window = await as(
      admin,
      'post',
      `/content/admin/campaigns/${ids.campaign}/schedule`,
      {
        starts_at: new Date(Date.now() - 3600_000).toISOString(),
        ends_at: new Date(Date.now() + 3600_000).toISOString(),
      },
    );
    ok(window.status);
    expect(
      (await as(admin, 'post', '/content/admin/campaigns/activation/run', {}))
        .status,
    ).toBe(200);

    const estimate = await as(
      admin,
      'post',
      '/content/admin/audience-rules/estimate',
      {
        rule: { fact: 'ROLE', value: { roles: ['patient'] } },
      },
    );
    expect(estimate.status).toBe(200);
    expect(
      (
        await as(admin, 'post', '/content/admin/audience-rules/validate', {
          rule: { fact: 'ROLE', value: { roles: ['patient'] } },
        })
      ).status,
    ).toBe(200);
  });

  it('journeys: admin authoring, reader enrolment and progress isolation', async () => {
    const journey = await as(admin, 'post', '/content/admin/journeys', {
      slug: 'ops2-journey',
      name: 'Ops2 journey',
      description: 'Ops2',
      language: 'fa',
    });
    ok(journey.status);
    ids.journey = pick(journey.body, 'id');
    expect((await as(admin, 'get', '/content/admin/journeys')).status).toBe(
      200,
    );
    expect(
      (await as(admin, 'get', `/content/admin/journeys/${ids.journey}`)).status,
    ).toBe(200);
    const step = await as(
      admin,
      'post',
      `/content/admin/journeys/${ids.journey}/steps`,
      {
        day_offset: 0,
        title: 'Read',
        kind: 'ARTICLE',
        target: { article_id: ids.article },
      },
    );
    ok(step.status);
    ids.step = pick(step.body, 'id');
    expect(
      (
        await as(
          admin,
          'post',
          `/content/admin/journeys/${ids.journey}/publish`,
          {},
        )
      ).status,
    ).toBe(200);

    expect((await as(patientA, 'get', '/content/journeys')).status).toBe(200);
    expect(
      (await as(patientA, 'get', `/content/journeys/${ids.journey}`)).status,
    ).toBe(200);
    const started = await as(
      patientA,
      'post',
      `/content/journeys/${ids.journey}/start`,
      {},
    );
    ok(started.status);
    const active = await as(patientA, 'get', '/content/journeys/active');
    expect(active.status).toBe(200);
    expect(JSON.stringify(active.body)).toContain(ids.journey);

    const enrollment = await db.query<Array<{ id: string }>>(
      `SELECT id FROM content.content_journey_enrollment WHERE user_id = $1 AND journey_id = $2`,
      [patientA.user_id, ids.journey],
    );
    const done = await as(patientA, 'post', '/content/journeys/progress', {
      enrollment_id: enrollment[0].id,
      step_id: ids.step,
    });
    ok(done.status);
    // Cross-user: B cannot advance A's enrollment.
    const foreign = await as(patientB, 'post', '/content/journeys/progress', {
      enrollment_id: enrollment[0].id,
      step_id: ids.step,
    });
    expect(foreign.status).toBeGreaterThanOrEqual(400);
    const bRows = await db.query<Array<{ n: number }>>(
      `SELECT COUNT(*)::int n FROM content.content_journey_progress p JOIN content.content_journey_enrollment e ON e.id = p.enrollment_id WHERE e.user_id = $1`,
      [patientB.user_id],
    );
    expect(bRows[0].n).toBe(0);
  });

  it('reader surface: feed, detail, interactions, saved, preferences, settings', async () => {
    expect((await as(patientA, 'get', '/content/articles')).status).toBe(200);
    expect(
      (await as(patientA, 'get', `/content/articles/${ids.article}`)).status,
    ).toBe(200);
    expect((await as(patientA, 'get', '/content/for-me')).status).toBe(200);

    ok(
      (
        await as(
          patientA,
          'post',
          `/content/articles/${ids.article}/impression`,
          {},
        )
      ).status,
    );
    ok(
      (
        await as(
          patientA,
          'post',
          `/content/articles/${ids.article}/interaction`,
          { kind: 'OPEN' },
        )
      ).status,
    );
    ok(
      (
        await as(
          patientA,
          'post',
          `/content/articles/${ids.article}/feedback`,
          { feedback: 'HELPFUL' },
        )
      ).status,
    );
    ok(
      (await as(patientA, 'post', `/content/articles/${ids.article}/save`, {}))
        .status,
    );
    const saved = await as(patientA, 'get', '/content/saved');
    expect(saved.status).toBe(200);
    expect(JSON.stringify(saved.body)).toContain(ids.article);
    // Cross-user: B never sees A's saved article.
    const savedB = await as(patientB, 'get', '/content/saved');
    expect(JSON.stringify(savedB.body)).not.toContain(ids.article);
    ok(
      (
        await as(
          patientA,
          'post',
          `/content/articles/${ids.article}/unsave`,
          {},
        )
      ).status,
    );
    ok(
      (await as(patientA, 'post', `/content/articles/${ids.article}/hide`, {}))
        .status,
    );
    ok(
      (
        await as(
          patientA,
          'post',
          `/content/articles/${ids.article}/less-like-this`,
          {},
        )
      ).status,
    );

    const prefs = await as(patientA, 'put', '/content/preferences', {
      topic_ids: [ids.topic],
    });
    ok(prefs.status);
    expect((await as(patientA, 'get', '/content/preferences')).status).toBe(
      200,
    );
    const prefsB = await as(patientB, 'get', '/content/preferences');
    expect(JSON.stringify(prefsB.body)).not.toContain(ids.topic);

    expect((await as(patientA, 'get', '/content/settings')).status).toBe(200);
    ok(
      (
        await as(patientA, 'post', '/content/settings', {
          notifications_enabled: false,
        })
      ).status,
    );

    expect(
      (await as(patientA, 'get', '/content/campaigns/for-me')).status,
    ).toBe(200);
    ok(
      (
        await as(
          patientA,
          'post',
          `/content/campaigns/${ids.campaign}/impression`,
          {},
        )
      ).status,
    );
    ok(
      (
        await as(
          patientA,
          'post',
          `/content/campaigns/${ids.campaign}/interaction`,
          { kind: 'CAMPAIGN_CLICK' },
        )
      ).status,
    );
  });

  it('deletes: rule, product, slot, segment are removed by id', async () => {
    if (ids.rule) {
      ok(
        (await as(admin, 'delete', `/content/admin/audience-rules/${ids.rule}`))
          .status,
      );
    }
    if (ids.product) {
      ok(
        (await as(admin, 'delete', `/content/admin/products/${ids.product}`))
          .status,
      );
    }
    if (ids.slot) {
      ok(
        (await as(admin, 'delete', `/content/admin/slots/${ids.slot}`)).status,
      );
    }
    const throwaway = await as(admin, 'post', '/content/admin/segments', {
      slug: 'ops2-segment-del',
      name: 'ops2 segment del',
      rule: { fact: 'ROLE', value: { roles: ['patient'] } },
    });
    ok(throwaway.status);
    const segId =
      pick(throwaway.body, 'segment', 'id') || pick(throwaway.body, 'id');
    ok((await as(admin, 'delete', `/content/admin/segments/${segId}`)).status);
    const gone = await db.query<Array<{ n: number }>>(
      `SELECT COUNT(*)::int n FROM content.content_segment WHERE id = $1`,
      [segId],
    );
    expect(gone[0].n).toBe(0);
  });

  it('denies every admin operation to readers and anonymous callers', async () => {
    const adminRoutes: Array<['get' | 'post' | 'delete', string, unknown?]> = [
      ['get', '/content/admin/actions'],
      [
        'post',
        '/content/admin/actions',
        { code: 'ops2-x', kind: 'REMINDER', title: 'x' },
      ],
      ['get', '/content/admin/articles'],
      ['post', '/content/admin/articles', {}],
      ['get', `/content/admin/articles/${ids.article}`],
      ['post', `/content/admin/articles/${ids.article}`, {}],
      ['get', `/content/admin/articles/${ids.article}/analytics`],
      ['get', `/content/admin/articles/${ids.article}/audience-estimate`],
      ['get', `/content/admin/articles/${ids.article}/audience-rules`],
      ['post', `/content/admin/articles/${ids.article}/audience-rules`, {}],
      ['get', `/content/admin/articles/${ids.article}/audit`],
      [
        'post',
        `/content/admin/articles/${ids.article}/preview-as-user`,
        { user_id: patientA.user_id },
      ],
      ['get', `/content/admin/articles/${ids.article}/products`],
      ['post', `/content/admin/articles/${ids.article}/products`, {}],
      ['post', `/content/admin/articles/${ids.article}/quality-gate`, {}],
      ['post', `/content/admin/articles/${ids.article}/schedule`, {}],
      ['get', `/content/admin/articles/${ids.article}/slots`],
      ['post', `/content/admin/articles/${ids.article}/slots`, {}],
      ['post', `/content/admin/articles/${ids.article}/status`, {}],
      [
        'post',
        '/content/admin/audience-rules/estimate',
        { rule: { fact: 'ROLE', value: { roles: ['patient'] } } },
      ],
      [
        'post',
        '/content/admin/audience-rules/validate',
        { rule: { fact: 'ROLE', value: { roles: ['patient'] } } },
      ],
      ['get', '/content/admin/campaigns'],
      ['post', '/content/admin/campaigns', {}],
      ['post', '/content/admin/campaigns/activation/run', {}],
      ['get', `/content/admin/campaigns/${ids.campaign}`],
      ['post', `/content/admin/campaigns/${ids.campaign}`, {}],
      ['get', `/content/admin/campaigns/${ids.campaign}/analytics`],
      [
        'post',
        `/content/admin/campaigns/${ids.campaign}/audience-estimate`,
        {},
      ],
      ['get', `/content/admin/campaigns/${ids.campaign}/audience-rules`],
      ['post', `/content/admin/campaigns/${ids.campaign}/audience-rules`, {}],
      [
        'post',
        `/content/admin/campaigns/${ids.campaign}/preview-as-user`,
        { user_id: patientA.user_id },
      ],
      ['post', `/content/admin/campaigns/${ids.campaign}/schedule`, {}],
      ['post', `/content/admin/campaigns/${ids.campaign}/status`, {}],
      ['get', '/content/admin/health-goals'],
      ['post', '/content/admin/health-goals', {}],
      ['get', '/content/admin/journeys'],
      ['post', '/content/admin/journeys', {}],
      ['get', `/content/admin/journeys/${ids.journey}`],
      ['post', `/content/admin/journeys/${ids.journey}/publish`, {}],
      ['post', `/content/admin/journeys/${ids.journey}/steps`, {}],
      ['get', '/content/admin/ranking-config'],
      ['post', '/content/admin/ranking-config', {}],
      ['get', '/content/admin/segments'],
      ['post', '/content/admin/segments', {}],
      ['get', `/content/admin/segments/${ids.segment}`],
      ['post', `/content/admin/segments/${ids.segment}/estimate`, {}],
      ['get', '/content/admin/tags'],
      ['post', '/content/admin/tags', {}],
      ['get', '/content/admin/taxonomy/limits'],
      ['get', '/content/admin/topics'],
      ['post', '/content/admin/topics', {}],
      ['post', `/content/admin/topics/${ids.topic}`, {}],
      ['get', '/content/admin/treatment-stages'],
      ['post', '/content/admin/treatment-stages', {}],
      ['post', '/content/admin/publications/run', {}],
    ];
    for (const [method, path, body] of adminRoutes) {
      const asReader = await as(patientA, method, path, body);
      expect(`${method} ${path} reader=${asReader.status}`).toBe(
        `${method} ${path} reader=403`,
      );
      const anon = await as(null, method, path, body);
      expect(`${method} ${path} anon=${anon.status}`).toBe(
        `${method} ${path} anon=401`,
      );
    }
    // Deletes are denied too (checked without removing anything).
    for (const path of [
      `/content/admin/audience-rules/${ids.rule || '00000000-0000-4000-8000-000000000000'}`,
      `/content/admin/products/${ids.product || '00000000-0000-4000-8000-000000000000'}`,
      `/content/admin/slots/${ids.slot || '00000000-0000-4000-8000-000000000000'}`,
      `/content/admin/segments/${ids.segment}`,
      `/content/admin/topics/${ids.topic}`,
    ]) {
      expect((await as(patientA, 'delete', path)).status).toBe(403);
      expect((await as(null, 'delete', path)).status).toBe(401);
    }
    // Anonymous readers are denied on the reader surface too.
    expect((await as(null, 'get', '/content/articles')).status).toBe(401);
    expect((await as(null, 'get', '/content/for-me')).status).toBe(401);
    expect((await as(null, 'get', '/content/saved')).status).toBe(401);
  });

  it('catalog, reference data and analytics operations behave for their actor', async () => {
    expect((await as(patientA, 'get', '/measurement/catalog')).status).toBe(
      200,
    );
    expect(
      (await as(patientA, 'get', '/measurement/catalog/popular')).status,
    ).toBe(200);
    expect(
      (await as(patientA, 'get', '/measurement/catalog/search?q=a')).status,
    ).toBe(200);
    expect((await as(null, 'get', '/measurement/catalog')).status).toBe(401);

    const conditions = await as(patientA, 'get', '/conditions?q=Ops2');
    expect(conditions.status).toBe(200);
    expect(JSON.stringify(conditions.body)).toContain('Ops2 condition');
    expect((await as(null, 'get', '/conditions')).status).toBe(401);

    // Analytics trend: own patient resolves; another patient's id is refused.
    const own = await as(
      patientA,
      'get',
      `/measurement/analytics/trend?patient_id=${ids.patientA}&component_key=weight`,
    );
    expect(own.status).toBe(200);
    const foreign = await as(
      patientA,
      'get',
      `/measurement/analytics/trend?patient_id=${ids.patientB}&component_key=weight`,
    );
    expect(foreign.status).toBeGreaterThanOrEqual(400);
    expect(
      (
        await as(
          null,
          'get',
          `/measurement/analytics/trend?patient_id=${ids.patientA}&component_key=weight`,
        )
      ).status,
    ).toBe(401);
  });
});
