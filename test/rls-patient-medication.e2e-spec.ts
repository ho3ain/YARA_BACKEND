import { INestApplication, ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request from 'supertest';
import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'crypto';

import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { CURRENT_POLICY_VERSION } from '../src/modules/consents/consent.policy';

/**
 * Row-level security for the medication record, under the REAL runtime role.
 *
 * `medication.patient_medications` (migration 1799600000000) is the second
 * RLS-protected table after `measurement.*`. This suite proves, with
 * `yara_runtime` (NOSUPERUSER, NOBYPASSRLS, owns nothing):
 *
 *   - the owner of the record reads their own rows;
 *   - another patient cannot read or write them, even with the exact id;
 *   - a caregiver sees them only through a live Connection + current consent +
 *     the specific medication permission, and loses them on revoke/withdrawal;
 *   - a named system context (background readers) may SELECT but never write;
 *   - a query issued on a pooled connection without context returns nothing.
 */
const ENABLED =
  process.env.RUN_RLS_RESTRICTED_E2E === '1' &&
  process.env.DB_HOST === '127.0.0.1' &&
  process.env.DB_USERNAME === 'yara_runtime' &&
  /^yara_care_test(?:_[a-z0-9_]+)?$/.test(process.env.DB_NAME ?? '');

const suite = ENABLED ? describe : describe.skip;

if (!ENABLED) {
  console.warn(
    'BLOCKED_ENVIRONMENT: patient-medication RLS e2e did not run — it needs DB_USERNAME=yara_runtime and RUN_RLS_RESTRICTED_E2E=1.',
  );
}

suite('Patient medication RLS as the unprivileged runtime role', () => {
  let app: NestExpressApplication;
  let db: DataSource;
  let seed: DataSource;
  let jwt: JwtService;

  const ids = {
    patientAUser: randomUUID(),
    patientBUser: randomUUID(),
    caregiverUser: randomUUID(),
    patientA: randomUUID(),
    patientB: randomUUID(),
    caregiver: randomUUID(),
    connection: randomUUID(),
    medicationA: randomUUID(),
    medicationB: randomUUID(),
    catalog: randomUUID(),
  };
  const permissions = ['view_medications', 'log_medications'];

  const auth = (userId: string, role = 'patient') =>
    `Bearer ${jwt.sign({ sub: userId, role }, { expiresIn: '15m' })}`;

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
    for (const [id, role, phone] of [
      [ids.patientAUser, 'patient', `0912${suffix}`],
      [ids.patientBUser, 'patient', `0935${suffix}`],
      [ids.caregiverUser, 'caregiver', `0917${suffix}`],
    ] as Array<[string, string, string]>) {
      await seed.query(
        `INSERT INTO auth.users (user_id, phone_number, role, status) VALUES ($1,$2,$3,'active')`,
        [id, phone, role],
      );
    }
    await seed.query(
      `INSERT INTO user_profiles.patients (patient_id,user_id,first_name,last_name)
       VALUES ($1,$2,'Med','A'),($3,$4,'Med','B')`,
      [ids.patientA, ids.patientAUser, ids.patientB, ids.patientBUser],
    );
    await seed.query(
      `INSERT INTO user_profiles.caregivers (caregiver_id,user_id,first_name,last_name)
       VALUES ($1,$2,'Med','Caregiver')`,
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
      `INSERT INTO medication.medications (medication_id,name) VALUES ($1,'RLS med')`,
      [ids.catalog],
    );
    await seed.query(
      `INSERT INTO medication.patient_medications
         (patient_medication_id,patient_id,medication_id,is_active,condition_state)
       VALUES ($1,$2,$3,true,'CATALOG'),($4,$5,$3,true,'CATALOG')`,
      [
        ids.medicationA,
        ids.patientA,
        ids.catalog,
        ids.medicationB,
        ids.patientB,
      ],
    );
  }, 180_000);

  afterAll(async () => {
    if (seed?.isInitialized) {
      await seed.query(
        `DELETE FROM medication.patient_medications WHERE patient_medication_id IN ($1,$2)`,
        [ids.medicationA, ids.medicationB],
      );
      await seed.query(
        `DELETE FROM medication.medications WHERE medication_id = $1`,
        [ids.catalog],
      );
      await seed.query(
        `DELETE FROM user_profiles.relationship_consents WHERE relationship_id = $1`,
        [ids.connection],
      );
      await seed.query(`DELETE FROM public.connections WHERE id = $1`, [
        ids.connection,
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

  /** One statement as the runtime role with a transaction-scoped actor. */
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
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      throw error;
    } finally {
      await runner.release();
    }
  }

  /** One statement in a named system context (no actor). */
  async function asService<T>(
    service: string,
    sql: string,
    params: unknown[] = [],
  ): Promise<T> {
    const runner = db.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      await runner.query(
        `SELECT set_config('app.rls_service', $1, true), set_config('app.user_id', '', true)`,
        [service],
      );
      const result = (await runner.query(sql, params)) as T;
      await runner.rollbackTransaction();
      return result;
    } catch (error) {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      throw error;
    } finally {
      await runner.release();
    }
  }

  it('has the policies installed and forced, and cannot be bypassed by this role', async () => {
    const [role] = await db.query<
      Array<{ rolsuper: boolean; rolbypassrls: boolean }>
    >(
      `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
    );
    expect(role.rolsuper).toBe(false);
    expect(role.rolbypassrls).toBe(false);

    const [table] = await db.query<
      Array<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>
    >(
      `SELECT c.relrowsecurity, c.relforcerowsecurity
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'medication' AND c.relname = 'patient_medications'`,
    );
    expect(table.relrowsecurity).toBe(true);
    // FORCE matters: without it the table owner would bypass the policies.
    expect(table.relforcerowsecurity).toBe(true);

    const policies = await db.query<Array<{ policyname: string }>>(
      `SELECT policyname FROM pg_policies
        WHERE schemaname = 'medication' AND tablename = 'patient_medications'`,
    );
    expect(policies.map((row) => row.policyname)).toEqual(
      expect.arrayContaining([
        'patient_medication_patient_all_v1',
        'patient_medication_caregiver_read_v1',
        'patient_medication_caregiver_write_v1',
        'patient_medication_service_read_v1',
      ]),
    );
  });

  it('shows a patient their own medications only', async () => {
    const own = await asActor<Array<{ patient_medication_id: string }>>(
      ids.patientAUser,
      `SELECT patient_medication_id FROM medication.patient_medications
        WHERE patient_medication_id IN ($1,$2)`,
      [ids.medicationA, ids.medicationB],
    );
    expect(own.map((row) => row.patient_medication_id)).toEqual([
      ids.medicationA,
    ]);

    const other = await asActor<Array<{ patient_medication_id: string }>>(
      ids.patientBUser,
      `SELECT patient_medication_id FROM medication.patient_medications
        WHERE patient_medication_id IN ($1,$2)`,
      [ids.medicationA, ids.medicationB],
    );
    expect(other.map((row) => row.patient_medication_id)).toEqual([
      ids.medicationB,
    ]);

    const noContext = await asActor<unknown[]>(
      null,
      `SELECT patient_medication_id FROM medication.patient_medications WHERE patient_medication_id IN ($1,$2)`,
      [ids.medicationA, ids.medicationB],
    );
    expect(noContext).toHaveLength(0);
  });

  it('rejects a write that claims another patient, and a caregiver write without the grant', async () => {
    await expect(
      asActor(
        ids.patientAUser,
        `INSERT INTO medication.patient_medications
           (patient_id,medication_id,is_active,condition_state)
         VALUES ($1,$2,true,'CATALOG')`,
        [ids.patientB, ids.catalog],
      ),
    ).rejects.toThrow(/row-level security policy/);

    // view+log are not enough to create a medication record.
    await expect(
      asActor(
        ids.caregiverUser,
        `INSERT INTO medication.patient_medications
           (patient_id,medication_id,is_active,condition_state)
         VALUES ($1,$2,true,'CATALOG')`,
        [ids.patientA, ids.catalog],
      ),
    ).rejects.toThrow(/row-level security policy/);
  });

  it('follows the live Connection, consent and permission for a caregiver', async () => {
    const visible = await asActor<Array<{ patient_medication_id: string }>>(
      ids.caregiverUser,
      `SELECT patient_medication_id FROM medication.patient_medications
        WHERE patient_medication_id IN ($1,$2)`,
      [ids.medicationA, ids.medicationB],
    );
    expect(visible.map((row) => row.patient_medication_id)).toEqual([
      ids.medicationA,
    ]);

    await seed.query(
      `UPDATE user_profiles.relationship_consents
          SET status = 'withdrawn', revoked_at = now(), revoked_by = $2
        WHERE relationship_id = $1`,
      [ids.connection, ids.patientAUser],
    );
    const afterWithdrawal = await asActor<unknown[]>(
      ids.caregiverUser,
      `SELECT patient_medication_id FROM medication.patient_medications WHERE patient_id = $1`,
      [ids.patientA],
    );
    expect(afterWithdrawal).toHaveLength(0);

    // Restoring the consent brings the read back (the relationship itself is live).
    await seed.query(
      `UPDATE user_profiles.relationship_consents
          SET status = 'granted', revoked_at = NULL, revoked_by = NULL
        WHERE relationship_id = $1`,
      [ids.connection],
    );

    await seed.query(
      `UPDATE public.connections SET status = 'revoked', revoked_at = now() WHERE id = $1`,
      [ids.connection],
    );
    const afterRevoke = await asActor<unknown[]>(
      ids.caregiverUser,
      `SELECT patient_medication_id FROM medication.patient_medications WHERE patient_id = $1`,
      [ids.patientA],
    );
    expect(afterRevoke).toHaveLength(0);
    await seed.query(
      `UPDATE public.connections SET status = 'active', revoked_at = NULL WHERE id = $1`,
      [ids.connection],
    );
  });

  it('lets a named system context read across patients but never write', async () => {
    // DR-11 (migration 1799800000000): contexts are purpose-specific, not
    // interchangeable. `medication-worker` (the pharmacy refill centre) is a
    // reviewed reader of patient medications; `catalog-maintenance` keeps the
    // medication CATALOG and must NOT see patient medication rows.
    const catalogReadable = await asService<
      Array<{ patient_medication_id: string }>
    >(
      'catalog-maintenance',
      `SELECT patient_medication_id FROM medication.patient_medications
        WHERE patient_medication_id IN ($1,$2)`,
      [ids.medicationA, ids.medicationB],
    );
    expect(catalogReadable.length).toBe(0);

    const readable = await asService<Array<{ patient_medication_id: string }>>(
      'medication-worker',
      `SELECT patient_medication_id FROM medication.patient_medications
        WHERE patient_medication_id IN ($1,$2)`,
      [ids.medicationA, ids.medicationB],
    );
    // A maintenance/background reader is allowed to see the rows it must count.
    expect(readable.length).toBe(2);

    // UPDATE with no matching UPDATE policy does not raise: PostgreSQL filters
    // the row out, so the statement legitimately affects nothing. What must hold
    // is that the row is untouched — and that an INSERT is rejected outright.
    const updated = await asService<[unknown[], number]>(
      'medication-worker',
      `UPDATE medication.patient_medications SET is_active = false WHERE patient_medication_id = $1`,
      [ids.medicationA],
    );
    expect(updated[1]).toBe(0);
    const [stillActive] = await seed.query<Array<{ is_active: boolean }>>(
      `SELECT is_active FROM medication.patient_medications WHERE patient_medication_id = $1`,
      [ids.medicationA],
    );
    expect(stillActive.is_active).toBe(true);

    await expect(
      asService(
        'catalog-maintenance',
        `INSERT INTO medication.patient_medications (patient_id,medication_id,is_active,condition_state)
         VALUES ($1,$2,true,'CATALOG')`,
        [ids.patientA, ids.catalog],
      ),
    ).rejects.toThrow(/row-level security policy/);

    // An unknown context name matches no policy at all: fail closed.
    const unknown = await asService<unknown[]>(
      'not-a-real-context',
      `SELECT patient_medication_id FROM medication.patient_medications`,
    );
    expect(unknown).toHaveLength(0);
  });

  it("never returns another patient's medication over HTTP and 404s a foreign id", async () => {
    const own = await request(app.getHttpServer())
      .get('/medication/patient')
      .query({ patient_id: ids.patientA })
      .set('Authorization', auth(ids.patientAUser))
      .set('x-forwarded-for', '10.212.0.1');
    // The route contract is what it is; the security invariant is that B's rows
    // never appear in A's response.
    expect([200, 404]).toContain(own.status);
    if (own.status === 200) {
      expect(JSON.stringify(own.body)).not.toContain(ids.medicationB);
    }

    const foreign = await request(app.getHttpServer())
      .get(`/medication/my/${ids.medicationB}`)
      .set('Authorization', auth(ids.patientAUser))
      .set('x-forwarded-for', '10.212.0.2');
    expect([403, 404]).toContain(foreign.status);
  });

  it('does not leak a previous request actor through the pool', async () => {
    await request(app.getHttpServer())
      .get('/medication/patient')
      .query({ patient_id: ids.patientA })
      .set('Authorization', auth(ids.patientAUser))
      .set('x-forwarded-for', '10.212.1.1');

    const pooled = await db.query<unknown[]>(
      `SELECT patient_medication_id FROM medication.patient_medications WHERE patient_medication_id IN ($1,$2)`,
      [ids.medicationA, ids.medicationB],
    );
    // eslint-disable-next-line no-console
    console.log(
      `[rls] medication rows without fresh context: ${pooled.length}`,
    );
    expect(pooled).toHaveLength(0);
  });
});
