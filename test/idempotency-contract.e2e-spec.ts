import { INestApplication, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';

import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';

/**
 * Mission 3 — idempotency contract at the HTTP boundary.
 *
 * The Care Circle suite already proves revocation-before-replay, payload
 * mismatch, concurrent keyed retries and audit-failure rollback per domain.
 * This spec pins the properties that are easy to lose in a refactor and are
 * invisible in a happy-path test:
 *
 *   1. the same key + same payload from the same actor produces ONE row and
 *      replays the same response;
 *   2. the same key + a different payload is a conflict (never a silent
 *      overwrite);
 *   3. two actors reusing the SAME literal key never collide — keys are derived
 *      from (actor, endpoint, key), so one user cannot read or block another
 *      user's replay slot;
 *   4. concurrent duplicates on one key produce exactly one row.
 */
const ENABLED =
  process.env.RUN_CARE_CIRCLE_E2E === '1' &&
  /^yara_care_test(_[a-z0-9_]+)?$/.test(process.env.DB_NAME ?? '');

const suite = ENABLED ? describe : describe.skip;

if (!ENABLED) {
  console.warn(
    'BLOCKED_ENVIRONMENT: idempotency-contract e2e did not run — it needs RUN_CARE_CIRCLE_E2E=1 and a yara_care_test* database.',
  );
}

suite('Idempotency contract (real HTTP + PostgreSQL)', () => {
  let app: INestApplication;
  let db: DataSource;
  let jwt: JwtService;
  const ids = {
    userA: randomUUID(),
    userB: randomUUID(),
    patientA: randomUUID(),
    patientB: randomUUID(),
    definition: randomUUID(),
    unit: `idem-${Math.random().toString(16).slice(2, 10)}`,
  };

  const token = (userId: string) =>
    jwt.sign({ sub: userId, role: 'patient' }, { expiresIn: '15m' });
  const payload = (patientId: string, value: number) => ({
    patient_id: patientId,
    measurement_definition_id: ids.definition,
    source: 'manual',
    entered_unit_code: ids.unit,
    components: [{ component_key: 'value', value }],
  });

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
    await db.query(
      `INSERT INTO auth.users (user_id, phone_number, role, status)
       VALUES ($1,$2,'patient','active'),($3,$4,'patient','active')`,
      [ids.userA, `0966${suffix}`, ids.userB, `0977${suffix}`],
    );
    await db.query(
      `INSERT INTO user_profiles.patients (patient_id, user_id, first_name, last_name)
       VALUES ($1,$2,'Idem','A'),($3,$4,'Idem','B')`,
      [ids.patientA, ids.userA, ids.patientB, ids.userB],
    );
    await db.query(
      `INSERT INTO measurement.units (id, code, name, symbol) VALUES ($1,$2,'Idem unit','u')`,
      [randomUUID(), ids.unit],
    );
    await db.query(
      `INSERT INTO measurement.definitions (id, slug, display_name, category, value_type, default_unit_code, allowed_unit_codes)
       VALUES ($1,$2,'Idem vital','vitals','single',$3::text,ARRAY[$3::text])`,
      [ids.definition, `idem-${suffix}`, ids.unit],
    );
  }, 180_000);

  afterAll(async () => {
    if (db?.isInitialized) {
      await db.query(
        `DELETE FROM measurement.records WHERE patient_id IN ($1,$2)`,
        [ids.patientA, ids.patientB],
      );
      await db.query(
        `DELETE FROM api_idempotency_keys WHERE user_id IN ($1,$2)`,
        [ids.userA, ids.userB],
      );
      await db.query(`DELETE FROM measurement.definitions WHERE id = $1`, [
        ids.definition,
      ]);
      await db.query(`DELETE FROM measurement.units WHERE code = $1`, [
        ids.unit,
      ]);
      await db.query(
        `DELETE FROM user_profiles.patients WHERE patient_id IN ($1,$2)`,
        [ids.patientA, ids.patientB],
      );
      await db.query(`DELETE FROM auth.users WHERE user_id IN ($1,$2)`, [
        ids.userA,
        ids.userB,
      ]);
    }
    if (app) await app.close();
  });

  const countRecords = async (patientId: string) => {
    const [row] = await db.query<Array<{ count: string }>>(
      `SELECT count(*)::text AS count FROM measurement.records WHERE patient_id = $1`,
      [patientId],
    );
    return Number(row?.count ?? '0');
  };

  it('replays the same response for the same key and payload, storing one row', async () => {
    const key = randomUUID();
    const first = await request(app.getHttpServer())
      .post('/measurement/records')
      .set('Authorization', `Bearer ${token(ids.userA)}`)
      .set('Idempotency-Key', key)
      .set('x-forwarded-for', '10.250.0.1')
      .send(payload(ids.patientA, 71));
    const second = await request(app.getHttpServer())
      .post('/measurement/records')
      .set('Authorization', `Bearer ${token(ids.userA)}`)
      .set('Idempotency-Key', key)
      .set('x-forwarded-for', '10.250.0.2')
      .send(payload(ids.patientA, 71));

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect((second.body as { id: string }).id).toBe(
      (first.body as { id: string }).id,
    );
    expect(await countRecords(ids.patientA)).toBe(1);
  });

  it('refuses the same key with a different payload instead of overwriting', async () => {
    const key = randomUUID();
    const first = await request(app.getHttpServer())
      .post('/measurement/records')
      .set('Authorization', `Bearer ${token(ids.userA)}`)
      .set('Idempotency-Key', key)
      .set('x-forwarded-for', '10.250.0.3')
      .send(payload(ids.patientA, 72));
    expect(first.status).toBe(201);

    const changed = await request(app.getHttpServer())
      .post('/measurement/records')
      .set('Authorization', `Bearer ${token(ids.userA)}`)
      .set('Idempotency-Key', key)
      .set('x-forwarded-for', '10.250.0.4')
      .send(payload(ids.patientA, 99));
    expect(changed.status).toBe(409);
    expect(await countRecords(ids.patientA)).toBe(2);
  });

  it('never lets two actors collide on the same literal key', async () => {
    const sharedKey = randomUUID();
    const asA = await request(app.getHttpServer())
      .post('/measurement/records')
      .set('Authorization', `Bearer ${token(ids.userA)}`)
      .set('Idempotency-Key', sharedKey)
      .set('x-forwarded-for', '10.250.0.5')
      .send(payload(ids.patientA, 73));
    const asB = await request(app.getHttpServer())
      .post('/measurement/records')
      .set('Authorization', `Bearer ${token(ids.userB)}`)
      .set('Idempotency-Key', sharedKey)
      .set('x-forwarded-for', '10.250.0.6')
      .send(payload(ids.patientB, 74));

    expect(asA.status).toBe(201);
    expect(asB.status).toBe(201);
    const createdA = asA.body as { id: string };
    const createdB = asB.body as { id: string };
    expect(createdA.id).not.toBe(createdB.id);
    // B's request must never have touched A's subject.
    expect(await countRecords(ids.patientA)).toBe(3);
    expect(await countRecords(ids.patientB)).toBe(1);
  });

  it('produces exactly one row for concurrent duplicates of one key', async () => {
    const key = randomUUID();
    const before = await countRecords(ids.patientA);
    const attempts = await Promise.all(
      Array.from({ length: 5 }, (_value, index) =>
        request(app.getHttpServer())
          .post('/measurement/records')
          .set('Authorization', `Bearer ${token(ids.userA)}`)
          .set('Idempotency-Key', key)
          .set('x-forwarded-for', `10.250.1.${index + 1}`)
          .send(payload(ids.patientA, 75)),
      ),
    );
    const created = attempts
      .filter((response) => response.status === 201)
      .map((response) => (response.body as { id: string }).id);
    expect(created.length).toBeGreaterThan(0);
    expect(new Set(created).size).toBe(1);
    expect(await countRecords(ids.patientA)).toBe(before + 1);
  });
});
