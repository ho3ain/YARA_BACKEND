import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { DataSource } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';

/**
 * The content endpoints that can be asked "how many people match" or "show me this
 * reader's feed" are throttled, and this suite proves it by actually exceeding the
 * limit. It lives in its own file because the counter is per application instance:
 * exhausting it here must not starve the functional suite, and vice versa.
 */
const DB_READY = Boolean(process.env.DB_HOST && process.env.DB_NAME);
const describeDb = DB_READY ? describe : describe.skip;
/**
 * A fixture password for a throwaway account that exists only in the test database, and
 * only when `CONTENT_E2E_*` is pointed at one. It is not a credential: no real account,
 * no shared secret, and it never reaches a non-test code path.
 */
const PASSWORD = process.env.CONTENT_E2E_PASSWORD ?? 'Verify!2026-pass';

describeDb('content rate limits over HTTP', () => {
  let app: INestApplication;
  let token = '';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, transform: true }),
    );
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();

    const db = app.get(DataSource);
    const salt = '11'.repeat(16);
    const rows = (await db.query(
      `INSERT INTO auth.users (phone_number, email, password_hash, salt, role, status, onboarding_completed)
       VALUES ($1, $2, $3, $4, 'admin', 'active', true) -- lowercase per CHECK
       ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
       RETURNING user_id`,
      [
        `+310009999`,
        'verify-throttle-admin@verify.local',
        await bcrypt.hash(PASSWORD + salt, 4),
        salt,
      ],
    )) as Array<{ user_id: string }>;
    expect(rows.length).toBe(1);
    const login = await request(app.getHttpServer()).post('/auth/login').send({
      email: 'verify-throttle-admin@verify.local',
      password: PASSWORD,
    });
    expect(login.status).toBe(200);
    token = login.body.access_token;
  }, 240_000);

  afterAll(async () => {
    await app?.close();
  });

  it('refuses the twelfth-plus estimate call inside the minute', async () => {
    let throttled = 0;
    for (let i = 0; i < 20; i += 1) {
      const res = await request(app.getHttpServer())
        .post('/content/admin/audience-rules/estimate')
        .set('Authorization', `Bearer ${token}`)
        .send({ rule: { fact: 'ROLE', value: { roles: ['patient'] } } });
      if (res.status === 429) throttled += 1;
      else expect(res.status).toBe(200);
    }
    expect(throttled).toBeGreaterThan(0);
    const body = (await request(app.getHttpServer())
      .post('/content/admin/audience-rules/estimate')
      .set('Authorization', `Bearer ${token}`)
      .send({
        rule: { fact: 'ROLE', value: { roles: ['patient'] } },
      })) as unknown as { status: number };
    expect(body.status).toBe(429);
  });

  it('answers a throttled request with the standard envelope, not a stack trace', async () => {
    const res = await request(app.getHttpServer())
      .post('/content/admin/audience-rules/estimate')
      .set('Authorization', `Bearer ${token}`)
      .send({ rule: { fact: 'ROLE', value: { roles: ['patient'] } } });
    expect(res.status).toBe(429);
    expect(res.body.code).toBe('TOO_MANY_REQUESTS');
    expect(typeof res.body.correlation_id).toBe('string');
    expect(JSON.stringify(res.body)).not.toMatch(/at .*\.ts:\d+:\d+/);
  });

  it('limits the sensitive preview endpoint as well', async () => {
    let throttled = 0;
    for (let i = 0; i < 40; i += 1) {
      const res = await request(app.getHttpServer())
        .post(
          '/content/admin/articles/00000000-0000-4000-8000-000000000000/preview-as-user',
        )
        .set('Authorization', `Bearer ${token}`)
        .send({ user_id: '00000000-0000-4000-8000-000000000001' });
      if (res.status === 429) throttled += 1;
    }
    expect(throttled).toBeGreaterThan(0);
  });
});
