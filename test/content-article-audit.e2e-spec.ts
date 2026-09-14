import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request from 'supertest';
import * as bcrypt from 'bcrypt';

import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';

/**
 * OPS-090 — the ONLY additive Phase-9 backend surface:
 * `GET /content/admin/articles/:id/audit` — a READ over the EXISTING
 * AuditService rows (audit.medical_audit_log), strictly article-scoped.
 *
 * Proven here:
 *   1. admin: a created article exposes its create/update/status audit rows;
 *   2. the trail is EXACTLY scoped — another article's rows never appear;
 *   3. a non-admin role receives the canonical 403;
 *   4. an unknown article id is a plain 404 (no existence games, no rows).
 *
 * Run (requires PostgreSQL + Redis); skips with BLOCKED_ENVIRONMENT otherwise.
 */
const DB_READY = Boolean(process.env.DB_HOST && process.env.DB_NAME);
const describeDb = DB_READY ? describe : describe.skip;

if (!DB_READY) {
  console.warn(
    'BLOCKED_ENVIRONMENT: content-article-audit e2e did not run — DB_HOST/DB_NAME are not set.',
  );
}

const PASSWORD = 'Verify!2026-pass';

describeDb(
  'OPS-090 article audit trail (read over existing audit rows)',
  () => {
    let app: INestApplication;
    let db: DataSource;
    let seq = 0;
    const RUN = Date.now().toString(36);
    const sql = (text: string, params?: unknown[]) =>
      db.query(text, params as never[]);

    const created = { users: [] as string[], articles: [] as string[] };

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
      await sql(
        `DELETE FROM audit.medical_audit_log WHERE entity_id = ANY($1)`,
        [created.articles],
      );
      for (const linkTable of [
        'content_article_topic',
        'content_article_tag',
        'content_article_source',
        'content_article_condition',
        'content_article_medication',
        'content_article_symptom',
        'content_article_health_goal',
        'content_article_treatment_stage',
        'content_article_journey',
      ]) {
        await sql(
          `DELETE FROM content.${linkTable} WHERE article_id = ANY($1)`,
          [created.articles],
        );
      }
      await sql(`DELETE FROM content.content_article WHERE id = ANY($1)`, [
        created.articles,
      ]);
      await sql(`DELETE FROM auth.users WHERE user_id = ANY($1)`, [
        created.users,
      ]);
      await app.close();
    });

    async function seedUser(
      role: 'admin' | 'patient',
    ): Promise<{ token: string; user_id: string }> {
      seq += 1;
      const email = `ops090-${RUN}-${role}-${seq}@verify.local`;
      const salt = '11'.repeat(16);
      const user_id = (
        (await sql(
          `INSERT INTO auth.users (phone_number, email, password_hash, salt, role, status, onboarding_completed, preferred_language)
         VALUES ($1, $2, $3, $4, $5, 'active', true, 'fa') RETURNING user_id`,
          [
            `+3291${RUN.slice(-6)}${String(seq).padStart(3, '0')}`,
            email,
            await bcrypt.hash(PASSWORD + salt, 4),
            salt,
            role,
          ],
        )) as Array<{ user_id: string }>
      )[0].user_id;
      created.users.push(user_id);
      const login = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email, password: PASSWORD });
      if (login.status !== 200) throw new Error(`login failed for ${email}`);
      return {
        token: (login.body as { access_token: string }).access_token,
        user_id,
      };
    }

    async function createArticle(
      token: string,
      authorId: string,
      slug: string,
    ): Promise<string> {
      const res = await request(app.getHttpServer())
        .post('/content/admin/articles')
        .set('Authorization', `Bearer ${token}`)
        .send({
          title: `OPS-090 audit ${slug}`,
          summary: 'the permitted audit-read e2e',
          slug,
          language: 'fa',
          author_user_id: authorId,
          body: '<p>متن اولیه</p>',
        });
      if (res.status !== 201) throw new Error(`create failed: ${res.status}`);
      const id =
        (res.body as { article?: { id?: string } } & { id?: string }).article
          ?.id ?? (res.body as { id: string }).id;
      created.articles.push(id);
      return id;
    }

    it('admin: create + update + status produce the exact audit trail rows', async () => {
      const admin = await seedUser('admin');
      const id = await createArticle(
        admin.token,
        admin.user_id,
        `ops090-audit-${RUN}-${seq}`,
      );

      await request(app.getHttpServer())
        .post(`/content/admin/articles/${id}`)
        .set('Authorization', `Bearer ${admin.token}`)
        .send({ summary: 'خلاصهٔ ویراسته' })
        .expect(200);
      await request(app.getHttpServer())
        .post(`/content/admin/articles/${id}/status`)
        .set('Authorization', `Bearer ${admin.token}`)
        .send({ to: 'READY_FOR_REVIEW', note: 'برای بازبینی' })
        .expect(200);

      const res = await request(app.getHttpServer())
        .get(`/content/admin/articles/${id}/audit`)
        .set('Authorization', `Bearer ${admin.token}`);
      expect(res.status).toBe(200);
      const rows = res.body as Array<{ action: string }>;
      const actions = rows.map((r) => r.action);
      expect(actions).toContain('create');
      expect(actions).toContain('update');
      expect(actions).toContain('status:ready_for_review');
      // newest first
      const createIdx = actions.indexOf('create');
      const statusIdx = actions.indexOf('status:ready_for_review');
      expect(statusIdx).toBeLessThan(createIdx);
    });

    it('scope: another article rows NEVER leak into this trail', async () => {
      const admin = await seedUser('admin');
      const a = await createArticle(
        admin.token,
        admin.user_id,
        `ops090-a-${RUN}-${seq}`,
      );
      const b = await createArticle(
        admin.token,
        admin.user_id,
        `ops090-b-${RUN}-${seq}`,
      );

      const trailA = (
        await request(app.getHttpServer())
          .get(`/content/admin/articles/${a}/audit`)
          .set('Authorization', `Bearer ${admin.token}`)
      ).body as Array<{ action: string }>;
      const trailB = (
        await request(app.getHttpServer())
          .get(`/content/admin/articles/${b}/audit`)
          .set('Authorization', `Bearer ${admin.token}`)
      ).body as Array<{ action: string }>;

      expect(trailA.every((r) => r.action === 'create')).toBe(true);
      expect(trailA).toHaveLength(1);
      expect(trailB).toHaveLength(1);
    });

    it('non-admin role → canonical 403; unknown id → plain 404', async () => {
      const admin = await seedUser('admin');
      const patient = await seedUser('patient');
      const id = await createArticle(
        admin.token,
        admin.user_id,
        `ops090-c-${RUN}-${seq}`,
      );

      const denied = await request(app.getHttpServer())
        .get(`/content/admin/articles/${id}/audit`)
        .set('Authorization', `Bearer ${patient.token}`);
      expect(denied.status).toBe(403);

      const missing = await request(app.getHttpServer())
        .get(
          `/content/admin/articles/11111111-1111-4111-8111-111111111111/audit`,
        )
        .set('Authorization', `Bearer ${admin.token}`);
      expect(missing.status).toBe(404);
    });
  },
);
