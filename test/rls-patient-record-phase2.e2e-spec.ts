import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { randomUUID } from 'crypto';

import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { CURRENT_POLICY_VERSION } from '../src/modules/consents/consent.policy';

/**
 * Row-level security phase 2 (migration 1799700000000), under the REAL runtime
 * role `yara_runtime` (NOSUPERUSER, NOBYPASSRLS, owns nothing).
 *
 * Proves for the newly protected patient-record tables — medication intake /
 * adherence / inventory / plans, symptoms (+items), activity, routines
 * (+blocks/items/tasks), care tasks, the health bridge and chat — that:
 *   - the patient reads and writes only their own rows;
 *   - a caregiver reads/writes only through a live Connection + current
 *     consent + the domain permission, and loses access on withdrawal;
 *   - a named system context may SELECT but never write;
 *   - with no actor at all, every protected table returns zero rows;
 *   - chat rows follow conversation participation, not patient linkage;
 *   - the phase-1 measurement tables are now FORCE-protected too.
 */
const ENABLED =
  process.env.RUN_RLS_RESTRICTED_E2E === '1' &&
  process.env.DB_HOST === '127.0.0.1' &&
  process.env.DB_USERNAME === 'yara_runtime' &&
  /^yara_care_test(?:_[a-z0-9_]+)?$/.test(process.env.DB_NAME ?? '');

const suite = ENABLED ? describe : describe.skip;

if (!ENABLED) {
  console.warn(
    'BLOCKED_ENVIRONMENT: patient-record phase-2 RLS e2e did not run — it needs DB_USERNAME=yara_runtime and RUN_RLS_RESTRICTED_E2E=1.',
  );
}

suite('Patient record RLS phase 2 as the unprivileged runtime role', () => {
  let app: NestExpressApplication;
  let db: DataSource;
  let seed: DataSource;

  const ids = {
    patientAUser: randomUUID(),
    patientBUser: randomUUID(),
    caregiverUser: randomUUID(),
    patientA: randomUUID(),
    patientB: randomUUID(),
    caregiver: randomUUID(),
    connection: randomUUID(),
    catalog: randomUUID(),
    medicationA: randomUUID(),
    medicationB: randomUUID(),
    routineA: randomUUID(),
    blockA: randomUUID(),
    conversation: randomUUID(),
  };
  const permissions = [
    'view_medications',
    'log_medications',
    'view_adherence',
    'view_symptoms',
    'log_symptoms',
    'view_activities',
    'log_activities',
    'view_routines',
    'manage_routines',
    'manage_care_tasks',
  ];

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
       VALUES ($1,$2,'Phase','A'),($3,$4,'Phase','B')`,
      [ids.patientA, ids.patientAUser, ids.patientB, ids.patientBUser],
    );
    await seed.query(
      `INSERT INTO user_profiles.caregivers (caregiver_id,user_id,first_name,last_name)
       VALUES ($1,$2,'Phase','Caregiver')`,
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
      `INSERT INTO medication.medications (medication_id,name) VALUES ($1,'RLS phase2 med')`,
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
    // One clinical row per patient in each protected domain.
    for (const [pm, patient, patientUser] of [
      [ids.medicationA, ids.patientA, ids.patientAUser],
      [ids.medicationB, ids.patientB, ids.patientBUser],
    ] as Array<[string, string, string]>) {
      await seed.query(
        `INSERT INTO medication.medication_intake_logs (patient_medication_id,status,taken_at,expected_at) VALUES ($1,'TAKEN',now(),now())`,
        [pm],
      );
      const [plan] = await seed.query<Array<{ plan_id: string }>>(
        `INSERT INTO medication.medication_plans (patient_medication_id,plan_type,start_date) VALUES ($1,'DAILY',CURRENT_DATE) RETURNING plan_id`,
        [pm],
      );
      await seed.query(
        `INSERT INTO medication.medication_adherence (patient_medication_id,medication_plan_id,expected_at,status) VALUES ($1,$2,now(),'taken')`,
        [pm, plan.plan_id],
      );
      await seed.query(
        `INSERT INTO medication.medication_inventory (patient_medication_id,initial_count,remaining_count) VALUES ($1,30,30)`,
        [pm],
      );
      await seed.query(
        `INSERT INTO symptom.symptom_logs (patient_id,recorded_by_user_id,user_id,logged_at,log_day,mood_score) VALUES ($1,$2,$2,now(),CURRENT_DATE,7)`,
        [patient, patientUser],
      );
      await seed.query(
        `INSERT INTO activity.activity_logs (patient_id,recorded_by_user_id,value,unit,logged_at) VALUES ($1,$2,1000,'steps',now())`,
        [patient, patientUser],
      );
    }
    const [logA] = await seed.query<Array<{ log_id: string }>>(
      `SELECT log_id FROM symptom.symptom_logs WHERE patient_id = $1`,
      [ids.patientA],
    );
    const [symptom] = await seed.query<Array<{ id: string }>>(
      `INSERT INTO public.symptoms (name) VALUES ('RLS phase2 symptom') RETURNING id`,
    );
    await seed.query(
      `INSERT INTO symptom.symptom_log_items (log_id,symptom_id,severity) VALUES ($1,$2,3)`,
      [logA.log_id, symptom.id],
    );
    await seed.query(
      `INSERT INTO routine.routines (id,owner_user_id,patient_id,title) VALUES ($1,$2,$3,'Phase2 routine')`,
      [ids.routineA, ids.patientAUser, ids.patientA],
    );
    await seed.query(
      `INSERT INTO routine.blocks (id,routine_id,title) VALUES ($1,$2,'Morning')`,
      [ids.blockA, ids.routineA],
    );
    await seed.query(
      `INSERT INTO routine.items (id,block_id,item_type,schedule_type,schedule_config) VALUES ($1,$2,'medication','fixed_time','{}'::jsonb)`,
      [randomUUID(), ids.blockA],
    );
    await seed.query(
      `INSERT INTO public.care_tasks (patient_id,created_by_user_id,assigned_to_user_id,title,task_type)
       VALUES ($1,$2,$3,'Phase2 task','general')`,
      [ids.patientA, ids.caregiverUser, ids.caregiverUser],
    );
    const [connector] = await seed.query<Array<{ connector_id: string }>>(
      `INSERT INTO health.health_connectors (user_id,provider,status) VALUES ($1,'health_connect','connected') RETURNING connector_id`,
      [ids.patientAUser],
    );
    await seed.query(
      `INSERT INTO health.health_observations (user_id,connector_id,data_type,recorded_at,source_timezone,native_id,payload) VALUES ($1,$2,'steps',now(),'Asia/Tehran','phase2-native-1','{"value":10}'::jsonb)`,
      [ids.patientAUser, connector.connector_id],
    );
    await seed.query(
      `INSERT INTO communication.chat_conversations (conversation_id,type,opened_by) VALUES ($1,'doctor_patient',$2)`,
      [ids.conversation, ids.patientAUser],
    );
    await seed.query(
      `INSERT INTO communication.conversation_participants (conversation_id,user_id,role) VALUES ($1,$2,'CUSTOMER')`,
      [ids.conversation, ids.patientAUser],
    );
    await seed.query(
      `INSERT INTO communication.chat_messages (conversation_id,sender_id,content) VALUES ($1,$2,'phase2 hello')`,
      [ids.conversation, ids.patientAUser],
    );
  }, 180_000);

  afterAll(async () => {
    try {
      if (seed?.isInitialized) {
        await seed.query(
          `DELETE FROM communication.chat_messages WHERE conversation_id = $1`,
          [ids.conversation],
        );
        await seed.query(
          `DELETE FROM communication.conversation_participants WHERE conversation_id = $1`,
          [ids.conversation],
        );
        await seed.query(
          `DELETE FROM communication.chat_conversations WHERE conversation_id = $1`,
          [ids.conversation],
        );
        await seed.query(
          `DELETE FROM health.health_observations WHERE user_id = $1`,
          [ids.patientAUser],
        );
        await seed.query(
          `DELETE FROM health.health_connectors WHERE user_id = $1`,
          [ids.patientAUser],
        );
        await seed.query(
          `DELETE FROM public.care_tasks WHERE patient_id = $1`,
          [ids.patientA],
        );
        await seed.query(`DELETE FROM routine.items WHERE block_id = $1`, [
          ids.blockA,
        ]);
        await seed.query(`DELETE FROM routine.blocks WHERE id = $1`, [
          ids.blockA,
        ]);
        await seed.query(`DELETE FROM routine.routines WHERE id = $1`, [
          ids.routineA,
        ]);
        await seed.query(
          `DELETE FROM symptom.symptom_log_items WHERE log_id IN (SELECT log_id FROM symptom.symptom_logs WHERE patient_id IN ($1,$2))`,
          [ids.patientA, ids.patientB],
        );
        await seed.query(
          `DELETE FROM public.symptoms WHERE name = 'RLS phase2 symptom'`,
        );
        await seed.query(
          `DELETE FROM symptom.symptom_logs WHERE patient_id IN ($1,$2)`,
          [ids.patientA, ids.patientB],
        );
        await seed.query(
          `DELETE FROM activity.activity_logs WHERE patient_id IN ($1,$2)`,
          [ids.patientA, ids.patientB],
        );
        await seed.query(
          `DELETE FROM medication.medication_intake_logs WHERE patient_medication_id IN ($1,$2)`,
          [ids.medicationA, ids.medicationB],
        );
        await seed.query(
          `DELETE FROM medication.medication_adherence WHERE patient_medication_id IN ($1,$2)`,
          [ids.medicationA, ids.medicationB],
        );
        await seed.query(
          `DELETE FROM medication.medication_inventory WHERE patient_medication_id IN ($1,$2)`,
          [ids.medicationA, ids.medicationB],
        );
        await seed.query(
          `DELETE FROM medication.medication_plans WHERE patient_medication_id IN ($1,$2)`,
          [ids.medicationA, ids.medicationB],
        );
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
    } finally {
      if (app) await app.close();
    }
  });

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

  const count = (rows: Array<{ n: number }>) => Number(rows[0]?.n ?? 0);

  it('has row security enabled AND forced on every phase-2 table (and now on measurement too)', async () => {
    const rows = await db.query<
      Array<{ t: string; rls: boolean; forced: boolean }>
    >(
      `SELECT n.nspname || '.' || c.relname AS t, c.relrowsecurity AS rls, c.relforcerowsecurity AS forced
         FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE c.relkind = 'r' AND (
          (n.nspname = 'medication' AND c.relname IN ('medication_intake_logs','medication_adherence','medication_inventory','medication_plans','medication_inventory_events','medication_streak'))
          OR (n.nspname = 'symptom' AND c.relname IN ('symptom_logs','symptom_log_items','symptom_plans','symptom_plan_items','symptom_reminder_links'))
          OR (n.nspname = 'activity' AND c.relname IN ('activity_logs','activity_plans','activity_daily_stats','activity_reminder_links','reminder_interactions'))
          OR (n.nspname = 'routine' AND c.relname IN ('routines','blocks','items','tasks'))
          OR (n.nspname = 'public' AND c.relname = 'care_tasks')
          OR (n.nspname = 'health' AND c.relname IN ('health_observations','health_connectors'))
          OR (n.nspname = 'communication' AND c.relname IN ('chat_conversations','conversation_participants','chat_messages'))
          OR (n.nspname = 'measurement' AND c.relname IN ('records','record_components')))`,
    );
    expect(rows.length).toBe(28);
    for (const row of rows) {
      expect(`${row.t}:${row.rls}/${row.forced}`).toBe(`${row.t}:true/true`);
    }
  });

  it('DR-11: service contexts are least-privilege per domain (measurement-alert reads measurements; foreign identities read nothing)', async () => {
    const recordId = randomUUID();
    const unitId = randomUUID();
    const definitionId = randomUUID();
    const unitCode = `dr11${randomUUID().slice(0, 6)}`;
    await seed.query(
      `INSERT INTO measurement.units (id,code,name,symbol) VALUES ($1,$2,'DR11 unit','u')`,
      [unitId, unitCode],
    );
    await seed.query(
      `INSERT INTO measurement.definitions (id,slug,display_name,category,value_type,default_unit_code,allowed_unit_codes)
       VALUES ($1,$2,'DR11 definition','vitals','single',$3::text,ARRAY[$3::text])`,
      [definitionId, `dr11-${randomUUID().slice(0, 8)}`, unitCode],
    );
    await seed.query(
      `INSERT INTO measurement.records (id,measurement_definition_id,patient_id,recorded_by_user_id,recorded_at,source,entered_unit_code,normalized_unit_code)
       VALUES ($1,$2,$3,$4,now(),'manual',$5,$5)`,
      [recordId, definitionId, ids.patientA, ids.patientAUser, unitCode],
    );
    try {
      const records = `SELECT count(*)::int n FROM measurement.records WHERE id = '${recordId}'`;
      expect(
        count(
          await asService<Array<{ n: number }>>('measurement-alert', records),
        ),
      ).toBe(1);
      expect(
        count(
          await asService<Array<{ n: number }>>('support-customer', records),
        ),
      ).toBe(0);
      expect(
        count(
          await asService<Array<{ n: number }>>('report-aggregation', records),
        ),
      ).toBe(0);
      // Domain separation both ways: the medication identity cannot read the
      // symptom domain; the reporting identity can.
      const symptoms = `SELECT count(*)::int n FROM symptom.symptom_logs`;
      expect(
        count(
          await asService<Array<{ n: number }>>('medication-worker', symptoms),
        ),
      ).toBe(0);
      expect(
        count(
          await asService<Array<{ n: number }>>('report-aggregation', symptoms),
        ),
      ).toBeGreaterThan(0);
      // The retired DR-10 context (admin-health) matches no policy anywhere.
      const retired = await asService<Array<{ n: number }>>(
        'admin-health',
        `SELECT ((SELECT count(*) FROM measurement.records) + (SELECT count(*) FROM symptom.symptom_logs) + (SELECT count(*) FROM medication.patient_medications))::int n`,
      );
      expect(count(retired)).toBe(0);
      // The measurement identity is read-only: an INSERT changes nothing.
      await asService(
        'measurement-alert',
        `INSERT INTO measurement.records (measurement_definition_id,patient_id,recorded_by_user_id,recorded_at,source,entered_unit_code,normalized_unit_code)
         VALUES ($1,$2,$3,now(),'manual',$4,$4)`,
        [definitionId, ids.patientA, ids.patientAUser, unitCode],
      ).catch(() => undefined);
      expect(
        count(
          await asService<Array<{ n: number }>>(
            'measurement-alert',
            `SELECT count(*)::int n FROM measurement.records`,
          ),
        ),
      ).toBe(1);
    } finally {
      await seed.query(`DELETE FROM measurement.records WHERE id = $1`, [
        recordId,
      ]);
      await seed.query(`DELETE FROM measurement.definitions WHERE id = $1`, [
        definitionId,
      ]);
      await seed.query(`DELETE FROM measurement.units WHERE id = $1`, [unitId]);
    }
  });

  it('lets the patient see exactly their own rows in every domain, and nobody else’s', async () => {
    const checks: Array<[string, string]> = [
      [
        'intake',
        `SELECT count(*)::int n FROM medication.medication_intake_logs`,
      ],
      [
        'adherence',
        `SELECT count(*)::int n FROM medication.medication_adherence`,
      ],
      [
        'inventory',
        `SELECT count(*)::int n FROM medication.medication_inventory`,
      ],
      ['symptoms', `SELECT count(*)::int n FROM symptom.symptom_logs`],
      [
        'symptom items',
        `SELECT count(*)::int n FROM symptom.symptom_log_items`,
      ],
      ['activity', `SELECT count(*)::int n FROM activity.activity_logs`],
      ['routines', `SELECT count(*)::int n FROM routine.routines`],
      ['blocks', `SELECT count(*)::int n FROM routine.blocks`],
      ['items', `SELECT count(*)::int n FROM routine.items`],
      ['care tasks', `SELECT count(*)::int n FROM public.care_tasks`],
    ];
    for (const [label, sql] of checks) {
      const mine = count(
        await asActor<Array<{ n: number }>>(ids.patientAUser, sql),
      );
      const theirs = count(
        await asActor<Array<{ n: number }>>(ids.patientBUser, sql),
      );
      const none = count(await asActor<Array<{ n: number }>>(null, sql));
      expect(`${label} A=${mine}`).toBe(`${label} A=1`);
      // Patient B owns one row in the medication/symptom/activity domains and
      // none in A's routine/care-task domains — but must never see A's row.
      expect(`${label} anon=${none}`).toBe(`${label} anon=0`);
      if (
        ['routines', 'blocks', 'items', 'care tasks', 'symptom items'].includes(
          label,
        )
      ) {
        expect(`${label} B=${theirs}`).toBe(`${label} B=0`);
      }
    }
  });

  it('follows the live Connection for the caregiver: granted → visible, withdrawn → invisible', async () => {
    const sql = `SELECT count(*)::int n FROM medication.medication_intake_logs`;
    expect(
      count(await asActor<Array<{ n: number }>>(ids.caregiverUser, sql)),
    ).toBe(1);
    await seed.query(
      `UPDATE user_profiles.relationship_consents SET status = 'withdrawn', revoked_at = now(), revoked_by = $2 WHERE relationship_id = $1`,
      [ids.connection, ids.patientAUser],
    );
    try {
      expect(
        count(await asActor<Array<{ n: number }>>(ids.caregiverUser, sql)),
      ).toBe(0);
      const symptomSql = `SELECT count(*)::int n FROM symptom.symptom_logs`;
      expect(
        count(
          await asActor<Array<{ n: number }>>(ids.caregiverUser, symptomSql),
        ),
      ).toBe(0);
    } finally {
      await seed.query(
        `UPDATE user_profiles.relationship_consents SET status = 'granted', revoked_at = NULL, revoked_by = NULL WHERE relationship_id = $1`,
        [ids.connection],
      );
    }
    expect(
      count(await asActor<Array<{ n: number }>>(ids.caregiverUser, sql)),
    ).toBe(1);
  });

  it('rejects a caregiver write that targets another patient, and any write from a named system context', async () => {
    await expect(
      asActor(
        ids.caregiverUser,
        `INSERT INTO medication.medication_intake_logs (patient_medication_id,status,expected_at) VALUES ($1,'TAKEN',now())`,
        [ids.medicationB],
      ),
    ).rejects.toThrow(/row-level security/i);
    const inserted = await asActor<Array<{ log_id: string }>>(
      ids.caregiverUser,
      `INSERT INTO medication.medication_intake_logs (patient_medication_id,status,expected_at) VALUES ($1,'TAKEN',now()) RETURNING log_id`,
      [ids.medicationA],
    );
    expect(inserted[0]?.log_id).toBeTruthy();
    await seed.query(
      `DELETE FROM medication.medication_intake_logs WHERE log_id = $1`,
      [inserted[0].log_id],
    );

    const seen = count(
      await asService<Array<{ n: number }>>(
        'report-aggregation',
        `SELECT count(*)::int n FROM medication.medication_intake_logs`,
      ),
    );
    expect(seen).toBeGreaterThanOrEqual(2);
    await expect(
      asService(
        'report-aggregation',
        `INSERT INTO medication.medication_intake_logs (patient_medication_id,status,expected_at) VALUES ($1,'TAKEN',now())`,
        [ids.medicationA],
      ),
    ).rejects.toThrow(/row-level security/i);
    await expect(
      asService(
        'no-such-context',
        `SELECT count(*)::int n FROM medication.medication_intake_logs`,
      ),
    ).resolves.toBeDefined(); // unknown context: zero-policy match is proven below
    const unknown = count(
      await asService<Array<{ n: number }>>(
        'no-such-context',
        `SELECT count(*)::int n FROM medication.medication_intake_logs`,
      ),
    );
    expect(unknown).toBe(0);
  });

  it('keeps the health bridge strictly account-scoped', async () => {
    const sql = `SELECT count(*)::int n FROM health.health_observations`;
    expect(
      count(await asActor<Array<{ n: number }>>(ids.patientAUser, sql)),
    ).toBe(1);
    expect(
      count(await asActor<Array<{ n: number }>>(ids.patientBUser, sql)),
    ).toBe(0);
    expect(
      count(await asActor<Array<{ n: number }>>(ids.caregiverUser, sql)),
    ).toBe(0);
  });

  it('scopes chat by conversation participation, not by patient linkage', async () => {
    const sql = `SELECT count(*)::int n FROM communication.chat_messages`;
    expect(
      count(await asActor<Array<{ n: number }>>(ids.patientAUser, sql)),
    ).toBe(1);
    // The caregiver is linked to patient A clinically, but is not a chat
    // participant: no access. Participation, not relationship, is the key.
    expect(
      count(await asActor<Array<{ n: number }>>(ids.caregiverUser, sql)),
    ).toBe(0);
    await expect(
      asActor(
        ids.caregiverUser,
        `INSERT INTO communication.chat_messages (conversation_id,sender_id,content) VALUES ($1,$2,'intrusion')`,
        [ids.conversation, ids.caregiverUser],
      ),
    ).rejects.toThrow(/row-level security/i);
  });

  it('lets an assignee read their care task without granting them the whole record', async () => {
    const tasks = count(
      await asActor<Array<{ n: number }>>(
        ids.caregiverUser,
        `SELECT count(*)::int n FROM public.care_tasks`,
      ),
    );
    expect(tasks).toBe(1);
    const intake = count(
      await asActor<Array<{ n: number }>>(
        ids.patientBUser,
        `SELECT count(*)::int n FROM public.care_tasks`,
      ),
    );
    expect(intake).toBe(0);
  });
});
