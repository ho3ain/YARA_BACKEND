import { INestApplication, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';

import { AppModule } from '../src/app.module';
import { MeasurementRecordService } from '../src/modules/measurement/services/MeasurementRecord.service';
import { MeasurementAnalyticsService } from '../src/modules/measurement/analytics/measurementAnalytics.service';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { CURRENT_POLICY_VERSION } from '../src/modules/consents/consent.policy';

/**
 * Row-level security under the REAL runtime database role.
 *
 * Every other DB-backed suite in this repo connects as the schema owner
 * (`yara_test`), and PostgreSQL owners/superusers BYPASS row-level security —
 * so those suites cannot prove anything about RLS. This file talks to the same
 * real HTTP stack and PostgreSQL server but as `yara_runtime`
 * (NOSUPERUSER, NOBYPASSRLS, no table ownership), which is what a deployment
 * must use.
 *
 * What it proves:
 *   - the API boots under an unprivileged role (the previous initializer ran
 *     `ALTER TABLE … ENABLE ROW LEVEL SECURITY` at startup and aborted the whole
 *     process with `must be owner of table records`);
 *   - with an explicit transaction-scoped actor, policies return the patient's
 *     own rows, hide another patient's rows even for a direct id lookup, hide
 *     everything with no context, and reject writes that claim another actor's
 *     identity;
 *   - caregiver visibility follows the live Connection + consent + permission;
 *   - a pooled query that carries no actor context does not silently return
 *     another request's rows (connection-pool context reuse probe).
 *
 * Requires an isolated database prepared for `yara_runtime`:
 *   RUN_RLS_RESTRICTED_E2E=1 DB_NAME=yara_care_test_restricted
 *   DB_USERNAME=yara_runtime DB_SEED_USERNAME=yara_test
 * Fixtures are seeded with the owner credential only; every assertion and every
 * HTTP request runs as the runtime role.
 */
const ENABLED =
  process.env.RUN_RLS_RESTRICTED_E2E === '1' &&
  process.env.DB_HOST === '127.0.0.1' &&
  process.env.DB_USERNAME === 'yara_runtime' &&
  /^yara_care_test(?:_[a-z0-9_]+)?$/.test(process.env.DB_NAME ?? '');

const suite = ENABLED ? describe : describe.skip;

if (!ENABLED) {
  // eslint-disable-next-line no-console
  console.warn(
    'BLOCKED_ENVIRONMENT: rls-runtime-role e2e did not run — it needs DB_USERNAME=yara_runtime and RUN_RLS_RESTRICTED_E2E=1.',
  );
}

suite('RLS as the unprivileged runtime role (real HTTP + PostgreSQL)', () => {
  let app: INestApplication;
  let http: NestExpressApplication;
  let db: DataSource;
  let seed: DataSource;
  let jwt: JwtService;
  const sourceIp = '10.211.0.1';
  const ids = {
    patientAUser: randomUUID(),
    patientBUser: randomUUID(),
    caregiverUser: randomUUID(),
    patientA: randomUUID(),
    patientB: randomUUID(),
    caregiver: randomUUID(),
    connection: randomUUID(),
    unit: `rls-${Math.random().toString(16).slice(2, 10)}`,
    definition: randomUUID(),
    recordA: randomUUID(),
    recordB: randomUUID(),
  };
  const permissions = ['view_measurements', 'log_measurements'];
  const token = (user: string, role = 'patient') =>
    jwt.sign({ sub: user, role }, { expiresIn: '15m' });
  const auth = (user: string, role = 'patient') =>
    `Bearer ${token(user, role)}`;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    http = moduleRef.createNestApplication<NestExpressApplication>();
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

    seed = new DataSource({
      type: 'postgres',
      host: process.env.DB_HOST,
      port: Number(process.env.DB_PORT ?? 5432),
      username: process.env.DB_SEED_USERNAME ?? 'yara_test',
      password: process.env.DB_PASSWORD ?? '',
      database: process.env.DB_NAME,
    });
    await seed.initialize();

    const suffix = String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
    const users: Array<[string, string, string]> = [
      [ids.patientAUser, 'patient', `0911${suffix}`],
      [ids.patientBUser, 'patient', `0922${suffix}`],
      [ids.caregiverUser, 'caregiver', `0933${suffix}`],
    ];
    for (const [id, role, phone] of users) {
      await seed.query(
        `INSERT INTO auth.users (user_id, phone_number, role, status) VALUES ($1,$2,$3,'active')`,
        [id, phone, role],
      );
    }
    await seed.query(
      `INSERT INTO user_profiles.patients (patient_id,user_id,first_name,last_name)
       VALUES ($1,$2,'Rls','A'),($3,$4,'Rls','B')`,
      [ids.patientA, ids.patientAUser, ids.patientB, ids.patientBUser],
    );
    await seed.query(
      `INSERT INTO user_profiles.caregivers (caregiver_id,user_id,first_name,last_name)
       VALUES ($1,$2,'Rls','Caregiver')`,
      [ids.caregiver, ids.caregiverUser],
    );
    await seed.query(
      `INSERT INTO public.connections (id,requester_person_id,target_person_id,acceptor_person_id,
        acceptor_account_id,connection_type,permissions,status)
       VALUES ($1,$2,$2,$3,$4,'caregiver',$5,'active')`,
      [
        ids.connection,
        ids.patientA,
        ids.caregiver,
        ids.caregiverUser,
        permissions.join(','),
      ],
    );
    await seed.query(
      `INSERT INTO user_profiles.relationship_consents
        (relationship_id,subject_user_id,actor_user_id,revision,policy_version,permission_snapshot,status,granted_at,granted_by)
       VALUES ($1,$2,$3,1,$4,$5,'granted',now(),$2)`,
      [
        ids.connection,
        ids.patientAUser,
        ids.caregiverUser,
        CURRENT_POLICY_VERSION,
        permissions,
      ],
    );
    await seed.query(
      `INSERT INTO measurement.units (id,code,name,symbol) VALUES ($1,$2,'RLS unit','u')`,
      [randomUUID(), ids.unit],
    );
    await seed.query(
      `INSERT INTO measurement.definitions (id,slug,display_name,category,value_type,default_unit_code,allowed_unit_codes)
       VALUES ($1,$2,'RLS vital','vitals','single',$3::text,ARRAY[$3::text])`,
      [ids.definition, `rls-${suffix}`, ids.unit],
    );
    for (const [record, patient, owner] of [
      [ids.recordA, ids.patientA, ids.patientAUser],
      [ids.recordB, ids.patientB, ids.patientBUser],
    ] as Array<[string, string, string]>) {
      await seed.query(
        `INSERT INTO measurement.records (id,measurement_definition_id,patient_id,recorded_by_user_id,
          recorded_at,source,entered_unit_code,normalized_unit_code,note)
         VALUES ($1,$2,$3,$4,now(),'manual',$5,$5,'rls fixture')`,
        [record, ids.definition, patient, owner, ids.unit],
      );
    }
  });

  afterAll(async () => {
    if (seed?.isInitialized) {
      await seed.query(`DELETE FROM measurement.records WHERE id IN ($1,$2)`, [
        ids.recordA,
        ids.recordB,
      ]);
      await seed.query(
        `DELETE FROM user_profiles.relationship_consents WHERE relationship_id = $1`,
        [ids.connection],
      );
      await seed.query(`DELETE FROM public.connections WHERE id = $1`, [
        ids.connection,
      ]);
      await seed.query(`DELETE FROM measurement.definitions WHERE id = $1`, [
        ids.definition,
      ]);
      await seed.query(`DELETE FROM measurement.units WHERE code = $1`, [
        ids.unit,
      ]);
      await seed.query(
        `DELETE FROM user_profiles.caregivers WHERE caregiver_id = $1`,
        [ids.caregiver],
      );
      await seed.query(
        `DELETE FROM user_profiles.patients WHERE patient_id IN ($1,$2)`,
        [ids.patientA, ids.patientB],
      );
      await seed.query(`DELETE FROM auth.users WHERE user_id IN ($1,$2,$3)`, [
        ids.patientAUser,
        ids.patientBUser,
        ids.caregiverUser,
      ]);
      await seed.destroy();
    }
    if (app) await app.close();
  });

  /** Runs one statement as the runtime role with a transaction-scoped actor. */
  async function asActor<T>(
    actor: string | null,
    sql: string,
    params: unknown[] = [],
  ): Promise<T> {
    const runner = db.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      if (actor)
        await runner.query(`SELECT set_config('app.user_id', $1, true)`, [
          actor,
        ]);
      const result = (await runner.query(sql, params)) as T;
      await runner.rollbackTransaction();
      return result;
    } catch (error) {
      // A rejected statement aborts the transaction; release a clean connection.
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      throw error;
    } finally {
      await runner.release();
    }
  }

  it('connects as a non-owner, non-BYPASSRLS role with the canonical policies installed', async () => {
    const [role] = await db.query<
      Array<{ name: string; rolsuper: boolean; rolbypassrls: boolean }>
    >(
      `SELECT current_user AS name, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
    );
    expect(role.name).toBe('yara_runtime');
    expect(role.rolsuper).toBe(false);
    expect(role.rolbypassrls).toBe(false);

    const policies = await db.query<Array<{ policyname: string }>>(
      `SELECT policyname FROM pg_policies WHERE schemaname = 'measurement'`,
    );
    const names = policies.map((policy) => policy.policyname);
    expect(names).toEqual(
      expect.arrayContaining([
        'measurement_patient_all_v3',
        'measurement_caregiver_read_v3',
        'measurement_caregiver_insert_v3',
        'measurement_component_read_v3',
        'measurement_component_patient_write_v3',
        'measurement_component_caregiver_insert_v3',
      ]),
    );

    const ownership = await db.query<Array<{ owns: boolean }>>(
      `SELECT bool_or(pg_has_role(current_user, c.relowner, 'USAGE')) AS owns
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'measurement' AND c.relname IN ('records','record_components')`,
    );
    expect(ownership[0]?.owns).toBe(false);
  });

  it('shows a patient only their own rows and hides another patient even by direct id', async () => {
    const rowsForA = await asActor<Array<{ id: string }>>(
      ids.patientAUser,
      `SELECT id FROM measurement.records WHERE id IN ($1,$2) ORDER BY id`,
      [ids.recordA, ids.recordB],
    );
    expect(rowsForA.map((row) => row.id)).toEqual([ids.recordA]);

    const rowsForB = await asActor<Array<{ id: string }>>(
      ids.patientBUser,
      `SELECT id FROM measurement.records WHERE id IN ($1,$2)`,
      [ids.recordA, ids.recordB],
    );
    expect(rowsForB.map((row) => row.id)).toEqual([ids.recordB]);

    const withNoContext = await asActor<Array<{ id: string }>>(
      null,
      `SELECT id FROM measurement.records WHERE id IN ($1,$2)`,
      [ids.recordA, ids.recordB],
    );
    expect(withNoContext).toHaveLength(0);
  });

  it('rejects writes that claim another patient or a caregiver identity that is not the actor', async () => {
    await expect(
      asActor(
        ids.patientAUser,
        `INSERT INTO measurement.records (measurement_definition_id,patient_id,recorded_by_user_id,
           recorded_at,source,entered_unit_code,normalized_unit_code)
         VALUES ($1,$2,$3,now(),'manual',$4,$4)`,
        [ids.definition, ids.patientB, ids.patientAUser, ids.unit],
      ),
    ).rejects.toThrow(/row-level security policy/);

    await expect(
      asActor(
        ids.caregiverUser,
        `INSERT INTO measurement.records (measurement_definition_id,patient_id,recorded_by_user_id,
           recorded_at,source,entered_unit_code,normalized_unit_code)
         VALUES ($1,$2,$3,now(),'manual',$4,$4)`,
        [ids.definition, ids.patientA, ids.patientBUser, ids.unit],
      ),
    ).rejects.toThrow(/row-level security policy/);

    await db.query(
      `DELETE FROM measurement.records WHERE note = 'rls fixture' AND id NOT IN ($1,$2)`,
      [ids.recordA, ids.recordB],
    );
  });

  it('follows the live Connection, consent and permission for a caregiver', async () => {
    const visible = await asActor<Array<{ id: string }>>(
      ids.caregiverUser,
      `SELECT id FROM measurement.records WHERE id IN ($1,$2)`,
      [ids.recordA, ids.recordB],
    );
    expect(visible.map((row) => row.id)).toEqual([ids.recordA]);

    await seed.query(
      `UPDATE public.connections SET status = 'revoked', revoked_at = now() WHERE id = $1`,
      [ids.connection],
    );
    const afterRevoke = await asActor<Array<{ id: string }>>(
      ids.caregiverUser,
      `SELECT id FROM measurement.records WHERE patient_id = $1`,
      [ids.patientA],
    );
    expect(afterRevoke).toHaveLength(0);

    await seed.query(
      `UPDATE public.connections SET status = 'active', revoked_at = NULL WHERE id = $1`,
      [ids.connection],
    );
    await seed.query(
      `UPDATE user_profiles.relationship_consents SET status = 'withdrawn', revoked_at = now(), revoked_by = $1
        WHERE relationship_id = $2`,
      [ids.patientAUser, ids.connection],
    );
    const afterWithdrawal = await asActor<Array<{ id: string }>>(
      ids.caregiverUser,
      `SELECT id FROM measurement.records WHERE patient_id = $1`,
      [ids.patientA],
    );
    expect(afterWithdrawal).toHaveLength(0);
  });

  it("returns the patient their own rows over HTTP, and never the other patient's", async () => {
    const own = await request(app.getHttpServer())
      .get('/measurement/records')
      .set('Authorization', auth(ids.patientAUser))
      .set('x-forwarded-for', sourceIp);
    expect(own.status).toBe(200);
    const ownIds = (own.body as Array<{ id: string }>).map((row) => row.id);
    // The read path must now bind the actor inside the query's transaction, so
    // a legitimate read returns real rows instead of failing closed silently.
    expect(ownIds).toContain(ids.recordA);
    expect(ownIds).not.toContain(ids.recordB);

    const foreign = await request(app.getHttpServer())
      .get(`/measurement/records/${ids.recordB}`)
      .set('Authorization', auth(ids.patientAUser))
      .set('x-forwarded-for', sourceIp);
    expect(foreign.status).toBe(404);

    const secondPatient = await request(app.getHttpServer())
      .get('/measurement/records')
      .set('Authorization', auth(ids.patientBUser))
      .set('x-forwarded-for', '10.211.0.9');
    expect(secondPatient.status).toBe(200);
    const secondIds = (secondPatient.body as Array<{ id: string }>).map(
      (row) => row.id,
    );
    expect(secondIds).toContain(ids.recordB);
    expect(secondIds).not.toContain(ids.recordA);
  });

  it('keeps subjects apart under concurrent HTTP reads on a shared pool', async () => {
    const calls = Array.from({ length: 10 }, (_value, index) => {
      const patientA = index % 2 === 0;
      return request(app.getHttpServer())
        .get('/measurement/records')
        .set(
          'Authorization',
          auth(patientA ? ids.patientAUser : ids.patientBUser),
        )
        .set('x-forwarded-for', `10.211.1.${index + 1}`)
        .then((response) => ({
          patientA,
          status: response.status,
          ids: ((response.body ?? []) as Array<{ id: string }>).map(
            (row) => row.id,
          ),
        }));
    });

    for (const result of await Promise.all(calls)) {
      expect(result.status).toBe(200);
      if (result.patientA) {
        expect(result.ids).toContain(ids.recordA);
        expect(result.ids).not.toContain(ids.recordB);
      } else {
        expect(result.ids).toContain(ids.recordB);
        expect(result.ids).not.toContain(ids.recordA);
      }
    }
  });

  it('writes through RLS with the real actor and keeps the row private to that patient', async () => {
    const created = await request(app.getHttpServer())
      .post('/measurement/records')
      .set('Authorization', auth(ids.patientAUser))
      .set('x-forwarded-for', '10.211.2.1')
      .send({
        patient_id: ids.patientA,
        measurement_definition_id: ids.definition,
        source: 'manual',
        entered_unit_code: ids.unit,
        components: [{ component_key: 'rls-http', value: 42 }],
      });
    expect(created.status).toBe(201);
    const createdId = (created.body as { id: string }).id;
    expect(createdId).toBeTruthy();

    const [persisted] = await seed.query<
      Array<{ patient_id: string; recorded_by_user_id: string }>
    >(
      `SELECT patient_id, recorded_by_user_id FROM measurement.records WHERE id = $1`,
      [createdId],
    );
    expect(persisted).toMatchObject({
      patient_id: ids.patientA,
      recorded_by_user_id: ids.patientAUser,
    });

    const visibleToB = await request(app.getHttpServer())
      .get(`/measurement/records/${createdId}`)
      .set('Authorization', auth(ids.patientBUser))
      .set('x-forwarded-for', '10.211.2.2');
    expect(visibleToB.status).toBe(404);

    await seed.query(`DELETE FROM measurement.records WHERE id = $1`, [
      createdId,
    ]);
  });

  it('refuses a caregiver write for a patient whose relationship was revoked', async () => {
    await seed.query(
      `UPDATE public.connections SET status = 'revoked', revoked_at = now() WHERE id = $1`,
      [ids.connection],
    );
    try {
      const denied = await request(app.getHttpServer())
        .post('/measurement/records')
        .set('Authorization', auth(ids.caregiverUser, 'caregiver'))
        .set('x-forwarded-for', '10.211.3.1')
        .send({
          patient_id: ids.patientA,
          measurement_definition_id: ids.definition,
          source: 'manual',
          entered_unit_code: ids.unit,
          components: [{ component_key: 'rls-http', value: 7 }],
        });
      expect([403, 404]).toContain(denied.status);
      const [{ count }] = await seed.query<Array<{ count: string }>>(
        `SELECT count(*)::text AS count FROM measurement.records WHERE patient_id = $1 AND note IS NULL AND recorded_by_user_id = $2`,
        [ids.patientA, ids.caregiverUser],
      );
      expect(count).toBe('0');
    } finally {
      await seed.query(
        `UPDATE public.connections SET status = 'active', revoked_at = NULL WHERE id = $1`,
        [ids.connection],
      );
    }
  });

  it('fails closed with an explicit error when no actor context is bound', async () => {
    // No AsyncLocalStorage actor and no explicit actor: a patient-scoped read
    // must refuse rather than return an empty (and therefore misleading) set.
    const analytics = app.get(MeasurementAnalyticsService);
    await expect(analytics.countRecords(ids.patientA)).rejects.toThrow(
      /RLS_CONTEXT_MISSING/,
    );

    const records = app.get(MeasurementRecordService);
    await expect(records.list(ids.patientA, 'not-a-uuid')).rejects.toThrow(
      /RLS_CONTEXT_INVALID/,
    );
  });

  it("does not leak a previous request's actor through the pooled connection context", async () => {
    const asA = await request(app.getHttpServer())
      .get('/measurement/records')
      .set('Authorization', auth(ids.patientAUser))
      .set('x-forwarded-for', '10.211.4.1');
    expect(asA.status).toBe(200);

    // Same DataSource/pool, no transaction, no actor: this must not inherit A.
    const pooled = await db.query<Array<{ id: string }>>(
      `SELECT id FROM measurement.records WHERE id IN ($1,$2)`,
      [ids.recordA, ids.recordB],
    );
    console.log(`[rls] pooled rows without fresh context: ${pooled.length}`);
    expect(pooled).toHaveLength(0);
  });
});
