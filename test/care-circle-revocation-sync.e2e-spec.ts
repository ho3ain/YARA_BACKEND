import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomUUID } from 'crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import {
  cleanupMutableTestUsers,
  verifyProviderCanonically,
} from './helpers/verified-provider.helper';
import { CURRENT_POLICY_VERSION } from '../src/modules/consents/consent.policy';
import { NotificationDispatcherService } from '../src/modules/notification/services/notificationDispatcher.service';
import { PushProviderService } from '../src/modules/notification/providers/pushProvider.service';
import { Notification } from '../src/entities/notification/notification.entity';
import { ContentAudienceSubjectService } from '../src/modules/content/services/content-audience-subject.service';
import { AudienceFact } from '../src/modules/content/enums/audience-fact.enum';
import { compileRuleToSql } from '../src/modules/content/rules/rule-sql-compiler';
import { evaluateRule } from '../src/modules/content/rules/rule-evaluator';

/**
 * Actual HTTP/JWT/guards/middleware/services with a deliberately isolated,
 * migrated local PostgreSQL. No external system or deployed database is used.
 * Run only with RUN_CARE_CIRCLE_E2E=1, NODE_ENV=test and a local DB whose name
 * starts with yara_care_test. The guard below refuses every other database.
 */
const suite =
  process.env.RUN_CARE_CIRCLE_E2E === '1' ? describe : describe.skip;

suite('Care Circle real HTTP, JWT and PostgreSQL', () => {
  let app: NestExpressApplication;
  let sourceIp = '10.201.0.1';
  let sourceSequence = 0;
  let db: DataSource;
  let jwt: JwtService;
  const ids = {
    patientUser: randomUUID(),
    otherPatientUser: randomUUID(),
    thirdUser: randomUUID(),
    caregiverUser: randomUUID(),
    caregiver2User: randomUUID(),
    caregiver3User: randomUUID(),
    doctorUser: randomUUID(),
    patient: randomUUID(),
    otherPatient: randomUUID(),
    caregiver: randomUUID(),
    caregiver2: randomUUID(),
    caregiver3: randomUUID(),
    doctor: randomUUID(),
    connection: randomUUID(),
    connection2: randomUUID(),
    medication: randomUUID(),
    otherMedication: randomUUID(),
    plan: randomUUID(),
    otherPlan: randomUUID(),
    measurement: randomUUID(),
    measurementUnit: randomUUID(),
    activityPlan: randomUUID(),
    otherActivityPlan: randomUUID(),
  };
  const extraConnections: string[] = [];
  const extraRequests: string[] = [];
  const permissions = [
    'view_medications',
    'log_medications',
    'view_reports',
    'view_adherence',
    'receive_reminders',
    'manage_care_tasks',
  ];
  const token = (user: string, role = 'patient', expiresIn = '15m') =>
    jwt.sign({ sub: user, role }, { expiresIn: expiresIn as '15m' });
  const auth = (user: string, role = 'patient') =>
    `Bearer ${token(user, role)}`;

  async function grant(connectionId: string, scope: string[] = permissions) {
    const res = await request(app.getHttpServer())
      .put(`/relationship-consents/${connectionId}`)
      .set('Authorization', auth(ids.patientUser))
      .send({ policy_version: CURRENT_POLICY_VERSION, permissions: scope });
    expect(res.status).toBe(200);
    return res;
  }

  beforeAll(async () => {
    if (
      process.env.NODE_ENV !== 'test' ||
      process.env.DB_HOST !== '127.0.0.1' ||
      !/^yara_care_test(?:_[a-z0-9_]+)?$/.test(process.env.DB_NAME ?? '') ||
      !process.env.JWT_ACCESS_SECRET
    ) {
      throw new Error(
        'Refusing to run Care Circle fixtures outside the isolated local test database',
      );
    }
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication<NestExpressApplication>();
    // Isolate the real IP-based throttler per test without disabling it or
    // changing its production limits. All calls in one test share an IP.
    app.set('trust proxy', 1);
    app.use((req: Request, _res: Response, next: NextFunction) => {
      req.headers['x-forwarded-for'] = sourceIp;
      next();
    });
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
    const suffix = String(Math.floor(Math.random() * 100000000)).padStart(
      8,
      '0',
    );
    const users: Array<[string, string]> = [
      [ids.patientUser, 'patient'],
      [ids.otherPatientUser, 'patient'],
      [ids.thirdUser, 'patient'],
      [ids.caregiverUser, 'caregiver'],
      [ids.caregiver2User, 'caregiver'],
      [ids.caregiver3User, 'caregiver'],
      [ids.doctorUser, 'doctor'],
    ];
    for (const [index, [id, role]] of users.entries()) {
      await db.query(
        `INSERT INTO auth.users (user_id, phone_number, role, status) VALUES ($1,$2,$3,'active')`,
        [id, `09${suffix}${index}`, role],
      );
    }
    await db.query(
      `INSERT INTO user_profiles.patients (patient_id,user_id,first_name,last_name)
      VALUES ($1,$2,'Patient','A'),($3,$4,'Patient','Other')`,
      [ids.patient, ids.patientUser, ids.otherPatient, ids.otherPatientUser],
    );
    await db.query(
      `INSERT INTO user_profiles.caregivers (caregiver_id,user_id,first_name,last_name)
      VALUES ($1,$2,'Caregiver','One'),($3,$4,'Caregiver','Two'),($5,$6,'Caregiver','Three')`,
      [
        ids.caregiver,
        ids.caregiverUser,
        ids.caregiver2,
        ids.caregiver2User,
        ids.caregiver3,
        ids.caregiver3User,
      ],
    );
    await db.query(
      `INSERT INTO user_profiles.doctors (doctor_id,user_id,first_name,last_name,license_number)
      VALUES ($1,$2,'Doctor','Test',$3)`,
      [ids.doctor, ids.doctorUser, `test-${suffix}`],
    );
    await verifyProviderCanonically(app, db, {
      userId: ids.doctorUser,
      token: token(ids.doctorUser, 'doctor'),
      providerType: 'doctor',
      firstName: 'Doctor',
      lastName: 'Test',
      licenseNumber: `test-${suffix}`,
    });
    await db.query(
      `INSERT INTO connections (id,requester_person_id,target_person_id,acceptor_person_id,
      acceptor_account_id,connection_type,permissions,status)
      VALUES ($1,$2,$2,$3,$4,'caregiver',$5,'active'),($6,$2,$2,$7,$8,'caregiver',$5,'active')`,
      [
        ids.connection,
        ids.patient,
        ids.caregiver,
        ids.caregiverUser,
        permissions.join(','),
        ids.connection2,
        ids.caregiver2,
        ids.caregiver2User,
      ],
    );
    // Deliberately active legacy projection: it must never resurrect a revoke.
    await db.query(
      `INSERT INTO user_profiles.patient_caregivers (patient_id, caregiver_id, permissions)
      VALUES ($1,$2,$3),($1,$4,$3)`,
      [ids.patient, ids.caregiver, permissions, ids.caregiver2],
    );
    await db.query(
      `INSERT INTO medication.patient_medications (patient_medication_id, patient_id, custom_name)
      VALUES ($1,$2,'fixture A'),($3,$4,'fixture other')`,
      [ids.medication, ids.patient, ids.otherMedication, ids.otherPatient],
    );
    await db.query(
      `INSERT INTO medication.medication_plans (plan_id, patient_medication_id,start_date,plan_type)
      VALUES ($1,$2,'2026-01-01','as_needed'),($3,$4,'2026-01-01','as_needed')`,
      [ids.plan, ids.medication, ids.otherPlan, ids.otherMedication],
    );
    await db.query(
      `INSERT INTO measurement.units (id,code,name,symbol) VALUES ($1,$2,'Test unit','u')`,
      [ids.measurementUnit, `u${suffix}`],
    );
    await db.query(
      `INSERT INTO measurement.definitions (id,slug,display_name,category,value_type,default_unit_code,allowed_unit_codes)
      VALUES ($1,$2,'Test vital','vitals','single',$3::text,ARRAY[$3::text])`,
      [ids.measurement, `fixture-${suffix}`, `u${suffix}`],
    );
    await db.query(
      `INSERT INTO activity.activity_plans (id,patient_id,created_by_user_id,custom_name,frequency_type,active)
      VALUES ($1,$2,$3,'Test activity','as_needed',true),($4,$5,$6,'Other activity','as_needed',true)`,
      [
        ids.activityPlan,
        ids.patient,
        ids.patientUser,
        ids.otherActivityPlan,
        ids.otherPatient,
        ids.otherPatientUser,
      ],
    );
    await db.query(
      `INSERT INTO medication.medication_adherence (patient_medication_id,medication_plan_id,expected_at,status)
      VALUES ($1,$2,'2026-01-01T08:00:00Z','taken')`,
      [ids.medication, ids.plan],
    );
    for (const [index, source] of [
      'patient',
      'caregiver',
      'device',
      'imported',
      null,
    ].entries()) {
      await db.query(
        `INSERT INTO medication.medication_intake_logs
        (patient_medication_id, recorded_by_user_id, source_type, expected_at, taken_at, synced_at, status)
        VALUES ($1,$2,$3,$4,$4,$5,'TAKEN')`,
        [
          ids.medication,
          source === 'patient'
            ? ids.patientUser
            : source === 'caregiver'
              ? ids.caregiverUser
              : null,
          source,
          new Date(Date.UTC(2026, 0, index + 1, 8)),
          source === 'imported' ? new Date('2026-02-01T00:00:00Z') : null,
        ],
      );
    }
    await db.query(
      `INSERT INTO medication.medication_intake_logs (patient_medication_id,expected_at,status)
      VALUES ($1,'2026-01-01T08:00:00Z','TAKEN')`,
      [ids.otherMedication],
    );
  });

  beforeEach(async () => {
    sourceSequence += 1;
    sourceIp = `10.201.${Math.floor(sourceSequence / 250)}.${(sourceSequence % 250) + 1}`;
    await db.query(
      `UPDATE connections SET status='active', revoked_at=NULL, expires_at=NULL, permissions=$1
      WHERE id = ANY($2::uuid[])`,
      [permissions.join(','), [ids.connection, ids.connection2]],
    );
    await db.query(
      `DELETE FROM user_profiles.relationship_consents WHERE relationship_id = ANY($1::uuid[])`,
      [[ids.connection, ids.connection2]],
    );
    await grant(ids.connection);
    await grant(ids.connection2);
  });

  afterAll(async () => {
    try {
      if (db?.isInitialized) {
        await db.query(
          `DELETE FROM notification.notification_attempts WHERE user_id = ANY($1::uuid[])`,
          [[ids.caregiverUser, ids.caregiver2User, ids.caregiver3User]],
        );
        await db.query(
          `DELETE FROM notification.notifications WHERE user_id = ANY($1::uuid[])`,
          [[ids.caregiverUser, ids.caregiver2User, ids.caregiver3User]],
        );
        await db.query(
          `DELETE FROM user_profiles.relationship_consents WHERE relationship_id = ANY($1::uuid[])`,
          [[ids.connection, ids.connection2, ...extraConnections]],
        );
        await db.query(
          `DELETE FROM connection_audits WHERE actor_account_id = ANY($1::uuid[])`,
          [
            [
              ids.patientUser,
              ids.caregiverUser,
              ids.caregiver2User,
              ids.caregiver3User,
              ids.doctorUser,
            ],
          ],
        );
        await db.query(
          `DELETE FROM connection_requests WHERE id = ANY($1::uuid[])`,
          [extraRequests],
        );
        await db.query(`DELETE FROM connections WHERE id = ANY($1::uuid[])`, [
          [ids.connection, ids.connection2, ...extraConnections],
        ]);
        await db.query(
          `DELETE FROM user_profiles.patient_caregiver_audit_logs WHERE patient_id = ANY($1::uuid[])`,
          [[ids.patient, ids.otherPatient]],
        );
        await db.query(
          `DELETE FROM activity.activity_daily_stats WHERE patient_id = ANY($1::uuid[])`,
          [[ids.patient, ids.otherPatient]],
        );
        await db.query(
          `DELETE FROM activity.activity_logs WHERE patient_id = ANY($1::uuid[])`,
          [[ids.patient, ids.otherPatient]],
        );
        await db.query(
          `DELETE FROM activity.activity_plans WHERE id = ANY($1::uuid[])`,
          [[ids.activityPlan, ids.otherActivityPlan]],
        );
        await db.query(
          `DELETE FROM measurement.records WHERE patient_id = ANY($1::uuid[])`,
          [[ids.patient, ids.otherPatient]],
        );
        await db.query(
          `DELETE FROM reminder.reminder_occurrences WHERE patient_id = ANY($1::uuid[])`,
          [[ids.patient, ids.otherPatient]],
        );
        await db.query(
          `DELETE FROM reminder.reminder WHERE patient_id = ANY($1::uuid[])`,
          [[ids.patient, ids.otherPatient]],
        );
        await db.query(
          `DELETE FROM measurement.plans WHERE patient_id = ANY($1::uuid[])`,
          [[ids.patient, ids.otherPatient]],
        );
        await db.query(`DELETE FROM measurement.definitions WHERE id=$1`, [
          ids.measurement,
        ]);
        await db.query(`DELETE FROM measurement.units WHERE id=$1`, [
          ids.measurementUnit,
        ]);
        await db.query(
          `DELETE FROM symptom.symptom_logs WHERE patient_id = ANY($1::uuid[])`,
          [[ids.patient, ids.otherPatient]],
        );
        await db.query(
          `DELETE FROM user_profiles.patients WHERE patient_id = ANY($1::uuid[])`,
          [[ids.patient, ids.otherPatient]],
        );
        await db.query(
          `DELETE FROM user_profiles.caregivers WHERE caregiver_id = ANY($1::uuid[])`,
          [[ids.caregiver, ids.caregiver2, ids.caregiver3]],
        );
        await db.query(`DELETE FROM user_profiles.doctors WHERE doctor_id=$1`, [
          ids.doctor,
        ]);
        await db.query(
          `DELETE FROM audit.medical_audit_log WHERE performed_by = ANY($1::uuid[])`,
          [
            [
              ids.patientUser,
              ids.otherPatientUser,
              ids.thirdUser,
              ids.caregiverUser,
              ids.caregiver2User,
              ids.caregiver3User,
              ids.doctorUser,
            ],
          ],
        );
        await db.query(
          `DELETE FROM public.api_idempotency_keys WHERE user_id = ANY($1::uuid[])`,
          [
            [
              ids.patientUser,
              ids.otherPatientUser,
              ids.thirdUser,
              ids.caregiverUser,
              ids.caregiver2User,
              ids.caregiver3User,
              ids.doctorUser,
            ],
          ],
        );
        await cleanupMutableTestUsers(db, [
          ids.patientUser,
          ids.otherPatientUser,
          ids.thirdUser,
          ids.caregiverUser,
          ids.caregiver2User,
          ids.caregiver3User,
          ids.doctorUser,
        ]);
      }
    } finally {
      if (app) await app.close();
    }
  });

  it('rejects absent, invalid and expired JWT before reaching reports', async () => {
    const url = `/care-reports/${ids.patient}/intakes`;
    expect((await request(app.getHttpServer()).get(url)).status).toBe(401);
    expect(
      (
        await request(app.getHttpServer())
          .get(url)
          .set('Authorization', 'Bearer invalid')
      ).status,
    ).toBe(401);
    expect(
      (
        await request(app.getHttpServer())
          .get(url)
          .set(
            'Authorization',
            `Bearer ${token(ids.caregiverUser, 'caregiver', '-1s')}`,
          )
      ).status,
    ).toBe(401);
  });

  it('allows self and an explicitly consented caregiver; preserves actual attribution without guessing legacy source', async () => {
    const url = `/care-reports/${ids.patient}/intakes`;
    const self = await request(app.getHttpServer())
      .get(url)
      .set('Authorization', auth(ids.patientUser));
    const caregiver = await request(app.getHttpServer())
      .get(url)
      .set('Authorization', auth(ids.caregiverUser, 'caregiver'));
    expect(self.status).toBe(200);
    expect(caregiver.status).toBe(200);
    expect(caregiver.body.patient_id).toBe(ids.patient);
    expect(caregiver.body.items).toHaveLength(5);
    expect(
      caregiver.body.items
        .map(
          (item: { attribution: { source: string } }) =>
            item.attribution.source,
        )
        .sort(),
    ).toEqual(['caregiver', 'device', 'imported', 'patient', 'unknown']);
    const imported = caregiver.body.items.find(
      (item: { attribution: { source: string } }) =>
        item.attribution.source === 'imported',
    );
    expect(imported.attribution.syncedAt).toBeTruthy();
    expect(imported.attribution.recordedAt).toBeTruthy();
    expect(imported.attribution.eventTime).toBeTruthy();
    expect(caregiver.headers['x-request-id']).toBeTruthy();
  });

  it('denies third parties, another subject and query/identifier tampering', async () => {
    const url = `/care-reports/${ids.patient}/intakes`;
    expect(
      (
        await request(app.getHttpServer())
          .get(url)
          .set('Authorization', auth(ids.thirdUser))
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app.getHttpServer())
          .get(`/care-reports/${ids.otherPatient}/intakes`)
          .set('Authorization', auth(ids.caregiverUser, 'caregiver'))
      ).status,
    ).toBe(403);
    const scoped = await request(app.getHttpServer())
      .get(url)
      .query({ patient_medication_id: ids.otherMedication })
      .set('Authorization', auth(ids.caregiverUser, 'caregiver'));
    expect(scoped.status).toBe(200);
    expect(scoped.body.items).toEqual([]);
    expect(
      (
        await request(app.getHttpServer())
          .get(url)
          .query({ patient_id: ids.otherPatient })
          .set('Authorization', auth(ids.caregiverUser, 'caregiver'))
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app.getHttpServer())
          .get('/care-reports/not-a-uuid/intakes')
          .set('Authorization', auth(ids.caregiverUser, 'caregiver'))
      ).status,
    ).toBe(400);
  });

  it('enforces report and adherence grants independently, including existing adherence endpoints', async () => {
    await db.query(
      `UPDATE connections SET permissions='view_reports' WHERE id=$1`,
      [ids.connection],
    );
    await grant(ids.connection, ['view_reports']);
    const report = await request(app.getHttpServer())
      .get(`/care-reports/${ids.patient}/intakes`)
      .set('Authorization', auth(ids.caregiverUser, 'caregiver'));
    const adherence = await request(app.getHttpServer())
      .get(`/care-reports/${ids.patient}/adherence`)
      .set('Authorization', auth(ids.caregiverUser, 'caregiver'));
    expect(report.status).toBe(200);
    expect(adherence.status).toBe(403);
    await db.query(
      `UPDATE connections SET permissions='view_adherence' WHERE id=$1`,
      [ids.connection],
    );
    await grant(ids.connection, ['view_adherence']);
    const inverseReport = await request(app.getHttpServer())
      .get(`/care-reports/${ids.patient}/intakes`)
      .set('Authorization', auth(ids.caregiverUser, 'caregiver'));
    const inverseAdherence = await request(app.getHttpServer())
      .get(`/care-reports/${ids.patient}/adherence`)
      .set('Authorization', auth(ids.caregiverUser, 'caregiver'));
    expect(inverseReport.status).toBe(403);
    expect(inverseAdherence.status).toBe(200);
    expect(inverseAdherence.body.counts).toEqual([
      { status: 'taken', count: 1 },
    ]);
    const legacy = await request(app.getHttpServer())
      .get(`/medication/my/${ids.medication}/adherence`)
      .query({ patient_id: ids.patient })
      .set('Authorization', auth(ids.caregiverUser, 'caregiver'));
    expect(legacy.status).toBe(200);
  });

  it('does not authorize a permission newly added after the consent snapshot', async () => {
    await db.query(
      `UPDATE connections SET permissions='view_reports' WHERE id=$1`,
      [ids.connection],
    );
    await grant(ids.connection, ['view_reports']);
    await db.query(
      `UPDATE connections SET permissions='view_reports,view_adherence' WHERE id=$1`,
      [ids.connection],
    );
    const result = await request(app.getHttpServer())
      .get(`/care-reports/${ids.patient}/adherence`)
      .set('Authorization', auth(ids.caregiverUser, 'caregiver'));
    expect(result.status).toBe(403);
  });

  it('permits only the subject to grant/withdraw, checks version and scope, and isolates two caregivers', async () => {
    const path = `/relationship-consents/${ids.connection}`;
    expect(
      (
        await request(app.getHttpServer())
          .put(path)
          .set('Authorization', auth(ids.thirdUser))
          .send({ policy_version: CURRENT_POLICY_VERSION, permissions })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app.getHttpServer())
          .put(path)
          .set('Authorization', auth(ids.patientUser))
          .send({ policy_version: 'obsolete', permissions })
      ).status,
    ).toBe(409);
    expect(
      (
        await request(app.getHttpServer())
          .put(path)
          .set('Authorization', auth(ids.patientUser))
          .send({
            policy_version: CURRENT_POLICY_VERSION,
            permissions: ['view_reports'],
          })
      ).status,
    ).toBe(409);
    expect(
      (
        await request(app.getHttpServer())
          .delete(path)
          .set('Authorization', auth(ids.patientUser))
      ).status,
    ).toBe(200);
    const denied = await request(app.getHttpServer())
      .get(`/care-reports/${ids.patient}/intakes`)
      .set('Authorization', auth(ids.caregiverUser, 'caregiver'));
    const stillAllowed = await request(app.getHttpServer())
      .get(`/care-reports/${ids.patient}/intakes`)
      .set('Authorization', auth(ids.caregiver2User, 'caregiver'));
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('CONSENT_WITHDRAWN');
    expect(stillAllowed.status).toBe(200);
    const audits = await db.query(
      `SELECT action FROM audit.medical_audit_log WHERE performed_by=$1
      AND action='relationship_consent.withdrawn'`,
      [ids.patientUser],
    );
    expect(audits.length).toBeGreaterThan(0);
  });

  it('rejects revoked and expired Connections even while the legacy row is active', async () => {
    await db.query(
      `UPDATE connections SET status='revoked', revoked_at=now() WHERE id=$1`,
      [ids.connection],
    );
    const revoked = await request(app.getHttpServer())
      .get(`/care-reports/${ids.patient}/intakes`)
      .set('Authorization', auth(ids.caregiverUser, 'caregiver'));
    expect(revoked.status).toBe(403);
    expect(revoked.body.code).toBe('RELATIONSHIP_REVOKED');
    expect(revoked.body.details.retryable).toBe(false);
    await db.query(
      `UPDATE connections SET status='active',revoked_at=NULL,expires_at=now()-interval '1 minute' WHERE id=$1`,
      [ids.connection],
    );
    const expired = await request(app.getHttpServer())
      .get(`/care-reports/${ids.patient}/intakes`)
      .set('Authorization', auth(ids.caregiverUser, 'caregiver'));
    expect(expired.status).toBe(403);
    expect(expired.body.code).toBe('RELATIONSHIP_EXPIRED');
    const legacy = await db.query(
      `SELECT deleted_at FROM user_profiles.patient_caregivers WHERE patient_id=$1 AND caregiver_id=$2`,
      [ids.patient, ids.caregiver],
    );
    expect(legacy[0].deleted_at).toBeNull();
  });

  it('records the authenticated actor and rejects offline replay after revoke instead of replaying stale success', async () => {
    const expected = '2027-01-01T08:01:00.000Z';
    const body = {
      patient_medication_id: ids.medication,
      expected_at: expected,
      status: 'MISSED',
      recorded_by_user_id: ids.patientUser,
    };
    const send = () =>
      request(app.getHttpServer())
        .post('/medication/my/intake')
        .query({ patient_id: ids.patient })
        .set('Authorization', auth(ids.caregiverUser, 'caregiver'))
        .set('Idempotency-Key', 'test-offline-key')
        .send(body);
    const first = await send();
    expect(first.status).toBe(201);
    const rows = await db.query(
      `SELECT recorded_by_user_id,source_type FROM medication.medication_intake_logs
      WHERE patient_medication_id=$1 AND expected_at=$2`,
      [ids.medication, expected],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      recorded_by_user_id: ids.caregiverUser,
      source_type: 'caregiver',
    });
    const repeated = await send();
    expect(repeated.status).toBe(201);
    expect(repeated.body.log_id).toBe(first.body.log_id);
    const changed = await request(app.getHttpServer())
      .post('/medication/my/intake')
      .query({ patient_id: ids.patient })
      .set('Authorization', auth(ids.caregiverUser, 'caregiver'))
      .set('Idempotency-Key', 'test-offline-key')
      .send({ ...body, status: 'TAKEN' });
    expect(changed.status).toBe(409);
    await db.query(
      `UPDATE connections SET status='revoked',revoked_at=now() WHERE id=$1`,
      [ids.connection],
    );
    const replay = await send();
    expect(replay.status).toBe(403);
    expect(replay.body.code).toBe('RELATIONSHIP_REVOKED');
    expect(replay.body.details.retryable).toBe(false);
    const audit = await db.query(
      `SELECT action FROM audit.medical_audit_log
      WHERE performed_by=$1 AND action='caregiver.access_denied'`,
      [ids.caregiverUser],
    );
    expect(audit.length).toBeGreaterThan(0);
  });

  it('serializes an intake against a concurrent revoke that commits first', async () => {
    const runner = db.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    await runner.query(
      `UPDATE connections SET status='revoked',revoked_at=now() WHERE id=$1`,
      [ids.connection],
    );
    const expected = '2027-01-02T08:01:00.000Z';
    const pending = request(app.getHttpServer())
      .post('/medication/my/intake')
      .query({ patient_id: ids.patient })
      .set('Authorization', auth(ids.caregiverUser, 'caregiver'))
      .send({
        patient_medication_id: ids.medication,
        expected_at: expected,
        status: 'MISSED',
      })
      .then((res) => res);
    await new Promise((resolve) => setTimeout(resolve, 250));
    await runner.commitTransaction();
    await runner.release();
    const response = await pending;
    expect(response.status).toBe(403);
    expect(response.body.code).toBe('RELATIONSHIP_REVOKED');
    const rows = await db.query(
      `SELECT log_id FROM medication.medication_intake_logs
      WHERE patient_medication_id=$1 AND expected_at=$2`,
      [ids.medication, expected],
    );
    expect(rows).toHaveLength(0);
  });

  it('revalidates queued external notifications at dispatch and records a truthful rejection after revoke', async () => {
    const id = randomUUID();
    await db.query(
      `INSERT INTO notification.notifications (notification_id,user_id,patient_id,channel,type,custom_subject,custom_body)
      VALUES ($1,$2,$3,'push','REMINDER','Private health','Private medication')`,
      [id, ids.caregiverUser, ids.patient],
    );
    const notification = await db
      .getRepository(Notification)
      .findOneOrFail({ where: { notification_id: id } });
    const provider = app.get(PushProviderService);
    const spy = jest.spyOn(provider, 'send');
    await db.query(
      `UPDATE connections SET status='revoked',revoked_at=now() WHERE id=$1`,
      [ids.connection],
    );
    await app
      .get(NotificationDispatcherService)
      .dispatchNotification(notification);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    const rows = await db.query(
      `SELECT n.status, n.sent_at, a.status AS attempt_status, a.error_code
      FROM notification.notifications n JOIN notification.notification_attempts a ON a.notification_id=n.notification_id
      WHERE n.notification_id=$1`,
      [id],
    );
    expect(rows[0]).toMatchObject({
      status: 'failed',
      sent_at: null,
      attempt_status: 'REJECTED',
      error_code: 'RELATIONSHIP_REVOKED',
    });
  });

  it('uses real profile IDs on generic caregiver requests and keeps consent, update, revoke and audit scoped', async () => {
    const scope = ['view_reports', 'log_mood'];
    const created = await request(app.getHttpServer())
      .post('/connection-requests')
      .set('Authorization', auth(ids.patientUser))
      .send({
        connection_type: 'caregiver',
        target_type: 'patient',
        requested_permissions: scope,
      });
    expect(created.status).toBe(201);
    extraRequests.push(created.body.id);
    const [storedRequest] = await db.query(
      `SELECT requester_account_id,requester_person_id FROM connection_requests WHERE id=$1`,
      [created.body.id],
    );
    expect(storedRequest).toMatchObject({
      requester_account_id: ids.patientUser,
      requester_person_id: ids.patient,
    });
    const wrong = await request(app.getHttpServer())
      .post(`/connection-requests/${created.body.id}/accept`)
      .set('Authorization', auth(ids.otherPatientUser));
    expect(wrong.status).toBe(403);
    const accepted = await request(app.getHttpServer())
      .post(`/connection-requests/${created.body.id}/accept`)
      .set('Authorization', auth(ids.caregiver3User, 'caregiver'));
    expect(accepted.status).toBe(201);
    const id = accepted.body.id as string;
    extraConnections.push(id);
    expect(accepted.body).toMatchObject({
      requester_person_id: ids.patient,
      target_person_id: ids.patient,
      acceptor_person_id: ids.caregiver3,
      acceptor_account_id: ids.caregiver3User,
    });
    const path = `/care-reports/${ids.patient}/intakes`;
    const caregiverAuth = auth(ids.caregiver3User, 'caregiver');
    expect(
      (
        await request(app.getHttpServer())
          .get(path)
          .set('Authorization', caregiverAuth)
      ).status,
    ).toBe(403);
    await grant(id, scope);
    expect(
      (
        await request(app.getHttpServer())
          .get(path)
          .set('Authorization', caregiverAuth)
      ).status,
    ).toBe(200);
    const listed = await request(app.getHttpServer())
      .get('/connections')
      .set('Authorization', auth(ids.patientUser));
    expect(listed.status).toBe(200);
    expect(listed.body.items.map((row: { id: string }) => row.id)).toContain(
      id,
    );
    expect(
      (
        await request(app.getHttpServer())
          .get(`/connections/${id}`)
          .set('Authorization', caregiverAuth)
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app.getHttpServer())
          .get(`/connections/${id}`)
          .set('Authorization', auth(ids.otherPatientUser))
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app.getHttpServer())
          .patch(`/connections/${id}/permissions`)
          .set('Authorization', caregiverAuth)
          .send({ permissions: ['view_reports'] })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app.getHttpServer())
          .patch(`/connections/${id}/permissions`)
          .set('Authorization', auth(ids.patientUser))
          .send({ permissions: ['view_reports'] })
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app.getHttpServer())
          .delete(`/connections/${id}`)
          .set('Authorization', auth(ids.patientUser))
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app.getHttpServer())
          .get(path)
          .set('Authorization', caregiverAuth)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app.getHttpServer())
          .get(path)
          .set('Authorization', auth(ids.caregiver2User, 'caregiver'))
      ).status,
    ).toBe(200);
    const audits = await db.query(
      `SELECT event FROM connection_audits WHERE connection_id=$1 ORDER BY timestamp`,
      [id],
    );
    expect(audits.map((row: { event: string }) => row.event)).toEqual([
      'CONNECTION_ACCEPTED',
      'CONNECTION_PERMISSIONS_UPDATED',
      'RELATIONSHIP_CONSENT_WITHDRAWN',
      'CONNECTION_REVOKED',
    ]);
  });

  it('rolls back request consumption on duplicate accept and rejects unknown grants', async () => {
    const create = (grants: string[]) =>
      request(app.getHttpServer())
        .post('/connection-requests')
        .set('Authorization', auth(ids.patientUser))
        .send({
          connection_type: 'caregiver',
          target_type: 'patient',
          requested_permissions: grants,
        });
    expect((await create(['invented_permission'])).status).toBe(403);
    const created = await create(['view_reports']);
    expect(created.status).toBe(201);
    extraRequests.push(created.body.id);
    const duplicate = await request(app.getHttpServer())
      .post(`/connection-requests/${created.body.id}/accept`)
      .set('Authorization', auth(ids.caregiverUser, 'caregiver'));
    expect(duplicate.status).toBe(403);
    const [stored] = await db.query(
      `SELECT status,consumed_at FROM connection_requests WHERE id=$1`,
      [created.body.id],
    );
    expect(stored).toMatchObject({ status: 'pending', consumed_at: null });
  });

  it('requires the matching doctor role and profile on generic doctor connections', async () => {
    const created = await request(app.getHttpServer())
      .post('/connection-requests')
      .set('Authorization', auth(ids.patientUser))
      .send({
        connection_type: 'doctor',
        target_type: 'patient',
        requested_permissions: ['view_measurements'],
      });
    expect(created.status).toBe(201);
    extraRequests.push(created.body.id);
    expect(
      (
        await request(app.getHttpServer())
          .post(`/connection-requests/${created.body.id}/accept`)
          .set('Authorization', auth(ids.caregiverUser, 'caregiver'))
      ).status,
    ).toBe(403);
    const accepted = await request(app.getHttpServer())
      .post(`/connection-requests/${created.body.id}/accept`)
      .set('Authorization', auth(ids.doctorUser, 'doctor'));
    expect(accepted.status).toBe(201);
    extraConnections.push(accepted.body.id);
    expect(accepted.body).toMatchObject({
      target_person_id: ids.patient,
      acceptor_person_id: ids.doctor,
      acceptor_account_id: ids.doctorUser,
      connection_type: 'doctor',
    });
  });

  it('does not leak or allow writing mood with symptom-only permissions', async () => {
    const self = await request(app.getHttpServer())
      .post('/symptom-logs')
      .set('Authorization', auth(ids.patientUser))
      .send({ mood_score: 6, items: [] });
    expect(self.status).toBe(201);
    const scope = ['view_symptoms', 'log_symptoms'];
    await db.query(`UPDATE connections SET permissions=$1 WHERE id=$2`, [
      scope.join(','),
      ids.connection,
    ]);
    await grant(ids.connection, scope);
    const caregiver = auth(ids.caregiverUser, 'caregiver');
    expect(
      (
        await request(app.getHttpServer())
          .get('/symptom-logs/recent')
          .query({ patient_id: ids.patient })
          .set('Authorization', caregiver)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app.getHttpServer())
          .post('/symptom-logs')
          .set('Authorization', caregiver)
          .send({ patient_id: ids.patient, mood_score: 4, items: [] })
      ).status,
    ).toBe(403);
    const expanded = [...scope, 'view_mood', 'log_mood'];
    await db.query(`UPDATE connections SET permissions=$1 WHERE id=$2`, [
      expanded.join(','),
      ids.connection,
    ]);
    await grant(ids.connection, expanded);
    const read = await request(app.getHttpServer())
      .get('/symptom-logs/recent')
      .query({ patient_id: ids.patient })
      .set('Authorization', caregiver);
    expect(read.status).toBe(200);
    expect(
      read.body.some((row: { mood_score: number }) => row.mood_score === 6),
    ).toBe(true);
    expect(
      (
        await request(app.getHttpServer())
          .post('/symptom-logs')
          .set('Authorization', caregiver)
          .send({ patient_id: ids.patient, mood_score: 4, items: [] })
      ).status,
    ).toBe(201);
  });

  it('Q18: mood-only permission logs mood without symptoms — and cannot write symptom items', async () => {
    const moodOnly = ['log_mood', 'view_mood'];
    await db.query(`UPDATE connections SET permissions=$1 WHERE id=$2`, [
      moodOnly.join(','),
      ids.connection,
    ]);
    await grant(ids.connection, moodOnly);
    const caregiver = auth(ids.caregiverUser, 'caregiver');
    // Mood-only write succeeds with LOG_MOOD alone (no LOG_SYMPTOMS held).
    const mood = await request(app.getHttpServer())
      .post('/symptom-logs')
      .set('Authorization', caregiver)
      .send({ patient_id: ids.patient, mood_score: 5, items: [] });
    expect(mood.status).toBe(201);
    // …but LOG_MOOD does not unlock symptom items.
    const symptom = (
      await db.query(
        `INSERT INTO public.symptoms (name) VALUES ('ops-q18-symptom') RETURNING id`,
      )
    )[0] as { id: string };
    const withItems = await request(app.getHttpServer())
      .post('/symptom-logs')
      .set('Authorization', caregiver)
      .send({
        patient_id: ids.patient,
        items: [{ symptom_id: symptom.id, severity: 2 }],
      });
    expect(withItems.status).toBe(403);
    const symptomRows = (await db.query(
      `SELECT COUNT(*)::int AS c FROM symptom.symptom_log_items i
        JOIN symptom.symptom_logs l ON l.log_id = i.log_id
       WHERE l.patient_id = $1 AND l.recorded_by_user_id = $2`,
      [ids.patient, ids.caregiverUser],
    )) as Array<{ c: number }>;
    expect(symptomRows[0].c).toBe(0);
    await db.query(
      `DELETE FROM public.symptoms WHERE name = 'ops-q18-symptom'`,
    );
  });

  it('hides an already queued in-app notification after permission removal and revoke', async () => {
    const id = randomUUID();
    await db.query(
      `INSERT INTO notification.notifications (notification_id,user_id,patient_id,channel,type,custom_subject,custom_body)
      VALUES ($1,$2,$3,'in_app','REMINDER','Private','Private health details')`,
      [id, ids.caregiverUser, ids.patient],
    );
    const caregiver = auth(ids.caregiverUser, 'caregiver');
    const visible = await request(app.getHttpServer())
      .get('/notifications')
      .set('Authorization', caregiver);
    expect(visible.status).toBe(200);
    expect(
      visible.body.data.map(
        (row: { notification_id: string }) => row.notification_id,
      ),
    ).toContain(id);
    expect(
      (
        await request(app.getHttpServer())
          .get(`/notifications/${id}`)
          .set('Authorization', caregiver)
      ).status,
    ).toBe(200);
    await db.query(
      `UPDATE connections SET permissions='view_reports' WHERE id=$1`,
      [ids.connection],
    );
    expect(
      (
        await request(app.getHttpServer())
          .get(`/notifications/${id}`)
          .set('Authorization', caregiver)
      ).status,
    ).toBe(404);
    const hidden = await request(app.getHttpServer())
      .get('/notifications')
      .set('Authorization', caregiver);
    expect(
      hidden.body.data.map(
        (row: { notification_id: string }) => row.notification_id,
      ),
    ).not.toContain(id);
    await db.query(`UPDATE connections SET permissions=$1 WHERE id=$2`, [
      permissions.join(','),
      ids.connection,
    ]);
    expect(
      (
        await request(app.getHttpServer())
          .delete(`/connections/${ids.connection}`)
          .set('Authorization', auth(ids.patientUser))
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app.getHttpServer())
          .get(`/notifications/${id}`)
          .set('Authorization', caregiver)
      ).status,
    ).toBe(404);
  });

  it('sends a neutral provider payload and records failure, never fake success, without a push provider', async () => {
    const id = randomUUID();
    await db.query(
      `INSERT INTO notification.notifications (notification_id,user_id,patient_id,channel,type,custom_subject,custom_body,metadata)
      VALUES ($1,$2,$3,'push','REMINDER','Sensitive drug','Sensitive dosage','{"medication_name":"secret"}')`,
      [id, ids.caregiverUser, ids.patient],
    );
    const notification = await db
      .getRepository(Notification)
      .findOneOrFail({ where: { notification_id: id } });
    const provider = app.get(PushProviderService);
    const spy = jest.spyOn(provider, 'send');
    await app
      .get(NotificationDispatcherService)
      .dispatchNotification(notification);
    expect(spy).toHaveBeenCalledTimes(1);
    const payload = spy.mock.calls[0][0];
    expect(payload.custom_subject).not.toContain('Sensitive');
    expect(payload.custom_body).not.toContain('Sensitive');
    expect(payload.metadata).toBeNull();
    expect(payload.patient_id).toBeNull();
    spy.mockRestore();
    const [row] = await db.query(
      `SELECT n.status,n.sent_at,a.status AS attempt_status,a.error_code
      FROM notification.notifications n JOIN notification.notification_attempts a ON a.notification_id=n.notification_id
      WHERE n.notification_id=$1`,
      [id],
    );
    expect(row).toMatchObject({
      status: 'failed',
      sent_at: null,
      attempt_status: 'FAILED',
      error_code: 'NO_ACTIVE_DEVICES',
    });
  });

  it('serializes task create retries by key and refuses changed payloads and revoked replays', async () => {
    const key = `care-task-${randomUUID()}`;
    const body = {
      patient_id: ids.patient,
      title: 'Review task',
      patient_confirmation_required: true,
    };
    const send = () =>
      request(app.getHttpServer())
        .post('/care-tasks')
        .set('Authorization', auth(ids.caregiverUser, 'caregiver'))
        .set('Idempotency-Key', key)
        .send(body);
    const [first, second] = await Promise.all([send(), send()]);
    expect([first.status, second.status]).toEqual([201, 201]);
    expect(first.body.id).toBe(second.body.id);
    expect(first.body.created_by_user_id).toBe(ids.caregiverUser);
    expect(first.body.patient_confirmation_status).toBe('requested');
    const [count] = await db.query(
      `SELECT count(*)::int AS n FROM care_tasks WHERE id=$1`,
      [first.body.id],
    );
    expect(count.n).toBe(1);
    const updated = await request(app.getHttpServer())
      .put(`/care-tasks/${first.body.id}`)
      .set('Authorization', auth(ids.caregiverUser, 'caregiver'))
      .send({ title: 'Changed after create' });
    expect(updated.status).toBe(200);
    const originalReplay = await send();
    expect(originalReplay.status).toBe(201);
    expect(originalReplay.body).toEqual(first.body);
    const changed = await request(app.getHttpServer())
      .post('/care-tasks')
      .set('Authorization', auth(ids.caregiverUser, 'caregiver'))
      .set('Idempotency-Key', key)
      .send({ ...body, title: 'Different request' });
    expect(changed.status).toBe(409);
    const [auditCount] = await db.query(
      `SELECT count(*)::int AS n FROM audit.medical_audit_log
      WHERE entity_id=$1 AND action='care_task.created'`,
      [first.body.id],
    );
    expect(auditCount.n).toBe(1);
    expect(
      (
        await request(app.getHttpServer())
          .delete(`/connections/${ids.connection}`)
          .set('Authorization', auth(ids.patientUser))
      ).status,
    ).toBe(200);
    const replay = await send();
    expect(replay.status).toBe(403);
    expect(replay.body.code).toBe('RELATIONSHIP_REVOKED');
  });

  it('requires actual patient confirmation and invalidates it when the task changes', async () => {
    const caregiver = auth(ids.caregiverUser, 'caregiver');
    const created = await request(app.getHttpServer())
      .post('/care-tasks')
      .set('Authorization', caregiver)
      .send({
        patient_id: ids.patient,
        title: 'Confirm this task',
        patient_confirmation_required: true,
      });
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    expect(
      (
        await request(app.getHttpServer())
          .post(`/care-tasks/${id}/confirm`)
          .set('Authorization', caregiver)
          .send({ confirmed: true })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app.getHttpServer())
          .post(`/care-tasks/${id}/complete`)
          .set('Authorization', caregiver)
          .send({ patient_confirmed: true })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app.getHttpServer())
          .post(`/care-tasks/${id}/complete`)
          .set('Authorization', caregiver)
          .send({})
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app.getHttpServer())
          .put(`/care-tasks/${id}`)
          .set('Authorization', caregiver)
          .send({ patient_confirmation_required: false })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app.getHttpServer())
          .post(`/care-tasks/${id}/assign`)
          .set('Authorization', caregiver)
          .send({ assigned_to_user_id: ids.otherPatientUser })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app.getHttpServer())
          .post(`/care-tasks/${id}/confirm`)
          .set('Authorization', auth(ids.patientUser))
          .send({ confirmed: true })
      ).status,
    ).toBe(201);
    const modified = await request(app.getHttpServer())
      .put(`/care-tasks/${id}`)
      .set('Authorization', caregiver)
      .send({ title: 'Changed after confirmation' });
    expect(modified.status).toBe(200);
    expect(modified.body.patient_confirmation_status).toBe('requested');
    expect(
      (
        await request(app.getHttpServer())
          .post(`/care-tasks/${id}/complete`)
          .set('Authorization', caregiver)
          .send({})
      ).status,
    ).toBe(400);
    expect(
      (
        await request(app.getHttpServer())
          .post(`/care-tasks/${id}/confirm`)
          .set('Authorization', auth(ids.patientUser))
          .send({ confirmed: true })
      ).status,
    ).toBe(201);
    const done = await request(app.getHttpServer())
      .post(`/care-tasks/${id}/complete`)
      .set('Authorization', caregiver)
      .send({});
    expect(done.status).toBe(201);
    expect(done.body).toMatchObject({
      status: 'completed',
      completed_by_user_id: ids.caregiverUser,
    });
    const replay = await request(app.getHttpServer())
      .post(`/care-tasks/${id}/complete`)
      .set('Authorization', caregiver)
      .send({});
    expect(replay.status).toBe(201);
    const audit = await db.query(
      `SELECT action FROM audit.medical_audit_log WHERE entity_id=$1 ORDER BY created_at`,
      [id],
    );
    expect(audit.map((row: { action: string }) => row.action)).toContain(
      'care_task.patient_confirmed',
    );
    expect(audit.map((row: { action: string }) => row.action)).toContain(
      'care_task.completed',
    );
  });

  it('deduplicates every keyed task mutation, encrypts snapshots and reauthorizes replay', async () => {
    const caregiver = auth(ids.caregiverUser, 'caregiver');
    const patient = auth(ids.patientUser);
    const create = async (title: string, confirmation = false) => {
      const response = await request(app.getHttpServer())
        .post('/care-tasks')
        .set('Authorization', caregiver)
        .send({
          patient_id: ids.patient,
          title,
          patient_confirmation_required: confirmation,
        });
      expect(response.status).toBe(201);
      return response.body.id as string;
    };
    const taskId = await create('Sensitive task retry fixture', true);
    const cancelId = await create('Cancel retry fixture');
    const updateKey = `update-${randomUUID()}`;
    const update = (title = 'Sensitive updated title') =>
      request(app.getHttpServer())
        .put(`/care-tasks/${taskId}`)
        .set('Authorization', caregiver)
        .set('Idempotency-Key', updateKey)
        .send({ title, description: 'Sensitive detail' });
    const updates = await Promise.all([update(), update(), update()]);
    expect(updates.map((response) => response.status)).toEqual([200, 200, 200]);
    expect(updates[1].body).toEqual(updates[0].body);
    expect(updates[2].body).toEqual(updates[0].body);
    expect((await update('Different title')).status).toBe(409);

    const assignKey = `assign-${randomUUID()}`;
    const assign = () =>
      request(app.getHttpServer())
        .post(`/care-tasks/${taskId}/assign`)
        .set('Authorization', caregiver)
        .set('Idempotency-Key', assignKey)
        .send({ assigned_to_user_id: ids.caregiver2User });
    const assignments = await Promise.all([assign(), assign()]);
    expect(assignments.map((response) => response.status)).toEqual([201, 201]);
    expect(assignments[0].body).toEqual(assignments[1].body);
    expect(assignments[0].body.assigned_to_user_id).toBe(ids.caregiver2User);

    const confirmKey = `confirm-${randomUUID()}`;
    const confirm = (confirmed = true) =>
      request(app.getHttpServer())
        .post(`/care-tasks/${taskId}/confirm`)
        .set('Authorization', patient)
        .set('Idempotency-Key', confirmKey)
        .send({ confirmed });
    const confirmations = await Promise.all([confirm(), confirm()]);
    expect(confirmations.map((response) => response.status)).toEqual([
      201, 201,
    ]);
    expect(confirmations[1].body).toEqual(confirmations[0].body);
    expect((await confirm(false)).status).toBe(409);
    expect(
      (
        await request(app.getHttpServer())
          .post(`/care-tasks/${taskId}/confirm`)
          .set('Authorization', caregiver)
          .set('Idempotency-Key', confirmKey)
          .send({ confirmed: true })
      ).status,
    ).toBe(403);

    const completeKey = `complete-${randomUUID()}`;
    const complete = () =>
      request(app.getHttpServer())
        .post(`/care-tasks/${taskId}/complete`)
        .set('Authorization', caregiver)
        .set('Idempotency-Key', completeKey)
        .send({});
    const completions = await Promise.all([complete(), complete(), complete()]);
    expect(completions.map((response) => response.status)).toEqual([
      201, 201, 201,
    ]);
    expect(completions[1].body).toEqual(completions[0].body);
    expect(completions[2].body).toEqual(completions[0].body);
    expect(completions[0].body.status).toBe('completed');
    // Replaying an earlier operation returns its original snapshot rather than
    // the task's newer assigned/completed representation.
    expect((await update()).body).toEqual(updates[0].body);
    expect((await confirm()).body).toEqual(confirmations[0].body);

    const cancelKey = `cancel-${randomUUID()}`;
    const cancel = (id: string) =>
      request(app.getHttpServer())
        .post(`/care-tasks/${id}/cancel`)
        .set('Authorization', caregiver)
        .set('Idempotency-Key', cancelKey);
    const cancellations = await Promise.all([
      cancel(cancelId),
      cancel(cancelId),
    ]);
    expect(cancellations.map((response) => response.status)).toEqual([
      201, 201,
    ]);
    expect(cancellations[1].body).toEqual(cancellations[0].body);
    expect((await cancel(taskId)).status).toBe(409);

    const actions = await db.query(
      `SELECT action,count(*)::int AS count FROM audit.medical_audit_log
      WHERE entity_id=ANY($1::uuid[]) AND action IN
      ('care_task.updated','care_task.assigned','care_task.patient_confirmed','care_task.completed','care_task.cancelled')
      GROUP BY action ORDER BY action`,
      [[taskId, cancelId]],
    );
    expect(actions).toEqual([
      { action: 'care_task.assigned', count: 1 },
      { action: 'care_task.cancelled', count: 1 },
      { action: 'care_task.completed', count: 1 },
      { action: 'care_task.patient_confirmed', count: 1 },
      { action: 'care_task.updated', count: 1 },
    ]);
    const stored = await db.query(
      `SELECT response::text AS value FROM public.api_idempotency_keys
      WHERE user_id=ANY($1::uuid[]) AND endpoint LIKE '%/care-tasks/:id%'`,
      [[ids.caregiverUser, ids.patientUser]],
    );
    expect(stored).toHaveLength(5);
    expect(JSON.stringify(stored)).not.toContain('Sensitive updated title');
    expect(JSON.stringify(stored)).not.toContain('Sensitive detail');
    expect(
      stored.every((row: { value: string }) =>
        row.value.includes('ciphertext'),
      ),
    ).toBe(true);

    const permissionChange = (scope: string[]) =>
      request(app.getHttpServer())
        .patch(`/connections/${ids.connection}/permissions`)
        .set('Authorization', patient)
        .send({ permissions: scope });
    expect((await permissionChange(['view_medications'])).status).toBe(200);
    const missingPermission = await update();
    expect(missingPermission.status).toBe(403);
    expect(missingPermission.body.code).toBe('PERMISSION_REVOKED');
    expect((await permissionChange(permissions)).status).toBe(200);
    expect(
      (
        await request(app.getHttpServer())
          .delete(`/relationship-consents/${ids.connection}`)
          .set('Authorization', patient)
      ).status,
    ).toBe(200);
    const withdrawn = await update();
    expect(withdrawn.status).toBe(403);
    expect(withdrawn.body.code).toBe('CONSENT_WITHDRAWN');
    await grant(ids.connection);
    await db.query(
      `UPDATE connections SET expires_at=now()-interval '1 second' WHERE id=$1`,
      [ids.connection],
    );
    const expired = await update();
    expect(expired.status).toBe(403);
    expect(expired.body.code).toBe('RELATIONSHIP_EXPIRED');
    await db.query(`UPDATE connections SET expires_at=NULL WHERE id=$1`, [
      ids.connection,
    ]);
    await db.query(
      `UPDATE connections SET status='revoked',revoked_at=now() WHERE id=$1`,
      [ids.connection2],
    );
    expect((await assign()).status).toBe(403); // assignee's current access also matters
    await db.query(
      `UPDATE connections SET status='revoked',revoked_at=now() WHERE id=$1`,
      [ids.connection],
    );
    expect((await update()).status).toBe(403);
    expect((await complete()).status).toBe(403);
    expect((await cancel(cancelId)).status).toBe(403);
  });

  it('rolls back a keyed task mutation and retry key when its audit insert fails', async () => {
    const caregiver = auth(ids.caregiverUser, 'caregiver');
    const created = await request(app.getHttpServer())
      .post('/care-tasks')
      .set('Authorization', caregiver)
      .send({ patient_id: ids.patient, title: 'Before task audit fault' });
    expect(created.status).toBe(201);
    const taskId = created.body.id as string;
    const key = `update-fault-${randomUUID()}`;
    const hash = createHash('sha256')
      .update(JSON.stringify([ids.caregiverUser, 'PUT /care-tasks/:id', key]))
      .digest('hex');
    const update = () =>
      request(app.getHttpServer())
        .put(`/care-tasks/${taskId}`)
        .set('Authorization', caregiver)
        .set('Idempotency-Key', key)
        .send({ title: 'After task audit fault' });
    await db.query(`CREATE FUNCTION public.yara_test_fail_task_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.action='care_task.updated' THEN RAISE EXCEPTION 'injected task audit failure'; END IF; RETURN NEW; END $$`);
    await db.query(`CREATE TRIGGER yara_test_fail_task_audit BEFORE INSERT ON audit.medical_audit_log
      FOR EACH ROW EXECUTE FUNCTION public.yara_test_fail_task_audit()`);
    try {
      expect((await update()).status).toBe(500);
      const [task] = await db.query(
        `SELECT title FROM care_tasks WHERE id=$1`,
        [taskId],
      );
      expect(task.title).toBe('Before task audit fault');
      expect(
        await db.query(
          `SELECT key FROM public.api_idempotency_keys WHERE key=$1`,
          [hash],
        ),
      ).toHaveLength(0);
      expect(
        await db.query(
          `SELECT id FROM audit.medical_audit_log WHERE entity_id=$1 AND action='care_task.updated'`,
          [taskId],
        ),
      ).toHaveLength(0);
    } finally {
      await db.query(
        `DROP TRIGGER IF EXISTS yara_test_fail_task_audit ON audit.medical_audit_log`,
      );
      await db.query(
        `DROP FUNCTION IF EXISTS public.yara_test_fail_task_audit()`,
      );
    }
    const [first, replay] = await Promise.all([update(), update()]);
    expect([first.status, replay.status]).toEqual([200, 200]);
    expect(first.body).toEqual(replay.body);
    expect(
      await db.query(
        `SELECT key FROM public.api_idempotency_keys WHERE key=$1`,
        [hash],
      ),
    ).toHaveLength(1);
    expect(
      await db.query(
        `SELECT id FROM audit.medical_audit_log WHERE entity_id=$1 AND action='care_task.updated'`,
        [taskId],
      ),
    ).toHaveLength(1);
  });

  it('locks task list and detail against a revoke that wins before the read', async () => {
    const caregiver = auth(ids.caregiverUser, 'caregiver');
    const created = await request(app.getHttpServer())
      .post('/care-tasks')
      .set('Authorization', caregiver)
      .send({ patient_id: ids.patient, title: 'Read versus revoke' });
    expect(created.status).toBe(201);
    const taskId = created.body.id as string;
    const auditsBefore = await db.query(
      `SELECT id FROM audit.medical_audit_log WHERE performed_by=$1 AND action IN ('care_task.listed','care_task.viewed')`,
      [ids.caregiverUser],
    );
    const runner = db.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      const [backend] = await runner.query(`SELECT pg_backend_pid() AS pid`);
      await runner.query(
        `UPDATE connections SET status='revoked',revoked_at=now() WHERE id=$1`,
        [ids.connection],
      );
      let settled = 0;
      const readList = request(app.getHttpServer())
        .get('/care-tasks')
        .query({ patient_id: ids.patient })
        .set('Authorization', caregiver)
        .then((response) => {
          settled += 1;
          return response;
        });
      const readOne = request(app.getHttpServer())
        .get(`/care-tasks/${taskId}`)
        .set('Authorization', caregiver)
        .then((response) => {
          settled += 1;
          return response;
        });
      let blocked = false;
      for (let attempt = 0; attempt < 150 && settled === 0; attempt += 1) {
        const waiters = await db.query(
          `SELECT pid FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))`,
          [backend.pid],
        );
        if (waiters.length >= 2) {
          blocked = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      if (!blocked) {
        await runner.rollbackTransaction();
        const responses = await Promise.all([readList, readOne]);
        throw new Error(
          `Both reads must block on revoke, got ${responses.map((response) => response.status).join(',')}`,
        );
      }
      await runner.commitTransaction();
      const responses = await Promise.all([readList, readOne]);
      expect(responses.map((response) => response.status)).toEqual([403, 403]);
      expect(responses.map((response) => response.body.code)).toEqual([
        'RELATIONSHIP_REVOKED',
        'RELATIONSHIP_REVOKED',
      ]);
      expect(
        await db.query(
          `SELECT id FROM audit.medical_audit_log WHERE performed_by=$1 AND action IN ('care_task.listed','care_task.viewed')`,
          [ids.caregiverUser],
        ),
      ).toHaveLength(auditsBefore.length);
    } finally {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      await runner.release();
    }
  });

  it('permits concurrent opposite task assignments with live relationship checks', async () => {
    const caregiver1 = auth(ids.caregiverUser, 'caregiver');
    const caregiver2 = auth(ids.caregiver2User, 'caregiver');
    const first = await request(app.getHttpServer())
      .post('/care-tasks')
      .set('Authorization', caregiver1)
      .send({ patient_id: ids.patient, title: 'Cross assignment one' });
    const second = await request(app.getHttpServer())
      .post('/care-tasks')
      .set('Authorization', caregiver2)
      .send({ patient_id: ids.patient, title: 'Cross assignment two' });
    expect([first.status, second.status]).toEqual([201, 201]);
    const responses = await Promise.all([
      request(app.getHttpServer())
        .post(`/care-tasks/${first.body.id}/assign`)
        .set('Authorization', caregiver1)
        .send({ assigned_to_user_id: ids.caregiver2User }),
      request(app.getHttpServer())
        .post(`/care-tasks/${second.body.id}/assign`)
        .set('Authorization', caregiver2)
        .send({ assigned_to_user_id: ids.caregiverUser }),
    ]);
    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    const tasks = await db.query(
      `SELECT id,assigned_to_user_id FROM care_tasks WHERE id=ANY($1::uuid[])`,
      [[first.body.id, second.body.id]],
    );
    expect(
      tasks.find((task: { id: string }) => task.id === first.body.id)
        .assigned_to_user_id,
    ).toBe(ids.caregiver2User);
    expect(
      tasks.find((task: { id: string }) => task.id === second.body.id)
        .assigned_to_user_id,
    ).toBe(ids.caregiverUser);
    expect(
      await db.query(
        `SELECT id FROM audit.medical_audit_log WHERE entity_id=ANY($1::uuid[]) AND action='care_task.assigned'`,
        [[first.body.id, second.body.id]],
      ),
    ).toHaveLength(2);
  });

  it('retries a real PostgreSQL deadlock without duplicating task updates or audit', async () => {
    const caregiver = auth(ids.caregiverUser, 'caregiver');
    const first = await request(app.getHttpServer())
      .post('/care-tasks')
      .set('Authorization', caregiver)
      .send({ patient_id: ids.patient, title: 'Deadlock fixture one' });
    const second = await request(app.getHttpServer())
      .post('/care-tasks')
      .set('Authorization', caregiver)
      .send({ patient_id: ids.patient, title: 'Deadlock fixture two' });
    expect([first.status, second.status]).toEqual([201, 201]);
    await db.query(`CREATE SEQUENCE public.yara_test_task_attempt_seq START 1`);
    await db.query(`CREATE SEQUENCE public.yara_test_task_barrier_seq START 1`);
    // Nontransactional sequences make the fault one-shot and provide a real
    // cross-session barrier. The deadlock is detected by PostgreSQL itself.
    await db.query(`CREATE FUNCTION public.yara_test_task_deadlock() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE attempt bigint; waiting bigint; spins int := 0;
      BEGIN
        IF NEW.title IN ('Deadlock update one','Deadlock update two') THEN
          attempt := nextval('public.yara_test_task_attempt_seq');
          IF attempt <= 2 THEN
            IF NEW.title='Deadlock update one' THEN PERFORM pg_advisory_xact_lock(70246001);
            ELSE PERFORM pg_advisory_xact_lock(70246002); END IF;
            PERFORM nextval('public.yara_test_task_barrier_seq');
            LOOP
              SELECT last_value INTO waiting FROM public.yara_test_task_barrier_seq;
              EXIT WHEN waiting >= 2;
              spins := spins + 1;
              IF spins > 500 THEN RAISE EXCEPTION 'test barrier not reached'; END IF;
              PERFORM pg_sleep(0.01);
            END LOOP;
            IF NEW.title='Deadlock update one' THEN PERFORM pg_advisory_xact_lock(70246002);
            ELSE PERFORM pg_advisory_xact_lock(70246001); END IF;
          END IF;
        END IF;
        RETURN NEW;
      END $$`);
    await db.query(
      `CREATE TRIGGER yara_test_task_deadlock BEFORE UPDATE ON public.care_tasks FOR EACH ROW EXECUTE FUNCTION public.yara_test_task_deadlock()`,
    );
    try {
      const responses = await Promise.all([
        request(app.getHttpServer())
          .put(`/care-tasks/${first.body.id}`)
          .set('Authorization', caregiver)
          .send({ title: 'Deadlock update one' }),
        request(app.getHttpServer())
          .put(`/care-tasks/${second.body.id}`)
          .set('Authorization', caregiver)
          .send({ title: 'Deadlock update two' }),
      ]);
      expect(responses.map((response) => response.status)).toEqual([200, 200]);
      const [attempts] = await db.query(
        `SELECT last_value FROM public.yara_test_task_attempt_seq`,
      );
      expect(Number(attempts.last_value)).toBe(3);
      const tasks = await db.query(
        `SELECT title FROM public.care_tasks WHERE id=ANY($1::uuid[]) ORDER BY title`,
        [[first.body.id, second.body.id]],
      );
      expect(tasks.map((task: { title: string }) => task.title)).toEqual([
        'Deadlock update one',
        'Deadlock update two',
      ]);
      const audits = await db.query(
        `SELECT entity_id FROM audit.medical_audit_log WHERE entity_id=ANY($1::uuid[]) AND action='care_task.updated'`,
        [[first.body.id, second.body.id]],
      );
      expect(audits).toHaveLength(2);
      expect(
        new Set(audits.map((row: { entity_id: string }) => row.entity_id)).size,
      ).toBe(2);
    } finally {
      await db.query(
        `DROP TRIGGER IF EXISTS yara_test_task_deadlock ON public.care_tasks`,
      );
      await db.query(
        `DROP FUNCTION IF EXISTS public.yara_test_task_deadlock()`,
      );
      await db.query(
        `DROP SEQUENCE IF EXISTS public.yara_test_task_attempt_seq`,
      );
      await db.query(
        `DROP SEQUENCE IF EXISTS public.yara_test_task_barrier_seq`,
      );
    }
  });

  it('serializes conflicting task complete/cancel transitions', async () => {
    const caregiver = auth(ids.caregiverUser, 'caregiver');
    const created = await request(app.getHttpServer())
      .post('/care-tasks')
      .set('Authorization', caregiver)
      .send({ patient_id: ids.patient, title: 'Race this task' });
    expect(created.status).toBe(201);
    const id = created.body.id as string;
    const [complete, cancel] = await Promise.all([
      request(app.getHttpServer())
        .post(`/care-tasks/${id}/complete`)
        .set('Authorization', caregiver)
        .send({}),
      request(app.getHttpServer())
        .post(`/care-tasks/${id}/cancel`)
        .set('Authorization', caregiver)
        .send({}),
    ]);
    expect([complete.status, cancel.status].sort()).toEqual([201, 400]);
    const [row] = await db.query(
      `SELECT status,completed_by_user_id FROM care_tasks WHERE id=$1`,
      [id],
    );
    expect(['completed', 'cancelled']).toContain(row.status);
    if (row.status === 'completed')
      expect(row.completed_by_user_id).toBe(ids.caregiverUser);
    const actions = await db.query(
      `SELECT action FROM audit.medical_audit_log WHERE entity_id=$1
      AND action IN ('care_task.completed','care_task.cancelled')`,
      [id],
    );
    expect(actions).toHaveLength(1);
  });

  it('revalidates inventory event retries under revoke and atomically commits ledger, reminder and audit', async () => {
    const scope = ['edit_medications'];
    await db.query(
      `UPDATE connections SET permissions=$1 WHERE id=ANY($2::uuid[])`,
      [scope.join(','), [ids.connection, ids.connection2]],
    );
    await grant(ids.connection, scope);
    await grant(ids.connection2, scope);
    const [inventory] = await db.query(
      `INSERT INTO medication.medication_inventory
      (patient_medication_id,initial_count,remaining_count,refill_threshold,refill_reminder_enabled)
      VALUES ($1,30,4,5,true) RETURNING inventory_id`,
      [ids.medication],
    );
    const patientId = ids.patient;
    const endpoint = `/medication/my/inventory/${ids.medication}/events`;
    const key = randomUUID();
    const packageBody = {
      client_event_id: key,
      event_type: 'package_added',
      quantity_delta: 2,
      note: 'sealed package',
    };
    const packageEvent = (actor = ids.caregiverUser, body = packageBody) =>
      request(app.getHttpServer())
        .post(endpoint)
        .query({ patient_id: patientId })
        .set('Authorization', auth(actor, 'caregiver'))
        .send(body);
    const runner = db.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      const [backend] = await runner.query(`SELECT pg_backend_pid() AS pid`);
      await runner.query(
        `UPDATE connections SET status='revoked',revoked_at=now() WHERE id=$1`,
        [ids.connection],
      );
      let settled = false;
      const pending = packageEvent().then((response) => {
        settled = true;
        return response;
      });
      let blocked = false;
      for (let attempt = 0; attempt < 150 && !settled; attempt += 1) {
        const waiters = await db.query(
          `SELECT pid FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))`,
          [backend.pid],
        );
        if (waiters.length) {
          blocked = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      if (!blocked) {
        await runner.rollbackTransaction();
        const premature = await pending;
        throw new Error(
          `Inventory event did not wait for revoke; HTTP ${premature.status}`,
        );
      }
      await runner.commitTransaction();
      const denied = await pending;
      expect(denied.status).toBe(403);
      expect(denied.body.code).toBe('RELATIONSHIP_REVOKED');
      const [unchanged] = await db.query(
        `SELECT remaining_count FROM medication.medication_inventory WHERE inventory_id=$1`,
        [inventory.inventory_id],
      );
      expect(unchanged.remaining_count).toBe(4);
      expect(
        await db.query(
          `SELECT event_id FROM medication.medication_inventory_events WHERE inventory_id=$1`,
          [inventory.inventory_id],
        ),
      ).toHaveLength(0);
    } finally {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      await runner.release();
    }
    await db.query(
      `UPDATE connections SET status='active',revoked_at=NULL WHERE id=$1`,
      [ids.connection],
    );
    const results = await Promise.all([
      packageEvent(),
      packageEvent(),
      packageEvent(),
    ]);
    expect(results.map((response) => response.status)).toEqual([201, 201, 201]);
    expect(
      results.filter((response) => response.body.replayed === false),
    ).toHaveLength(1);
    expect(
      new Set(results.map((response) => response.body.event.event_id)).size,
    ).toBe(1);
    const [afterPackage] = await db.query(
      `SELECT initial_count,remaining_count FROM medication.medication_inventory WHERE inventory_id=$1`,
      [inventory.inventory_id],
    );
    expect(afterPackage).toEqual({ initial_count: 32, remaining_count: 6 });
    expect(
      (
        await packageEvent(ids.caregiverUser, {
          ...packageBody,
          note: 'different',
        })
      ).status,
    ).toBe(409);
    expect((await packageEvent(ids.caregiver2User)).status).toBe(409);
    expect(
      await db.query(
        `SELECT event_id FROM medication.medication_inventory_events WHERE inventory_id=$1`,
        [inventory.inventory_id],
      ),
    ).toHaveLength(1);

    const correction = {
      client_event_id: randomUUID(),
      event_type: 'manual_adjustment',
      target_remaining_count: 4,
      expected_remaining_count: 6,
    };
    const manual = () =>
      request(app.getHttpServer())
        .post(endpoint)
        .query({ patient_id: patientId })
        .set('Authorization', auth(ids.caregiverUser, 'caregiver'))
        .send(correction);
    await db.query(`CREATE FUNCTION public.yara_test_fail_inventory_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.action='medication_inventory.event_applied' THEN RAISE EXCEPTION 'injected inventory audit failure'; END IF; RETURN NEW; END $$`);
    await db.query(`CREATE TRIGGER yara_test_fail_inventory_audit BEFORE INSERT ON audit.medical_audit_log
      FOR EACH ROW EXECUTE FUNCTION public.yara_test_fail_inventory_audit()`);
    try {
      expect((await manual()).status).toBe(500);
      const [unchanged] = await db.query(
        `SELECT remaining_count FROM medication.medication_inventory WHERE inventory_id=$1`,
        [inventory.inventory_id],
      );
      expect(unchanged.remaining_count).toBe(6);
      expect(
        await db.query(
          `SELECT event_id FROM medication.medication_inventory_events WHERE inventory_id=$1`,
          [inventory.inventory_id],
        ),
      ).toHaveLength(1);
      expect(
        await db.query(
          `SELECT reminder_id FROM reminder.reminder WHERE entity_type='medication_refill' AND entity_id=$1`,
          [inventory.inventory_id],
        ),
      ).toHaveLength(0);
    } finally {
      await db.query(
        `DROP TRIGGER IF EXISTS yara_test_fail_inventory_audit ON audit.medical_audit_log`,
      );
      await db.query(
        `DROP FUNCTION IF EXISTS public.yara_test_fail_inventory_audit()`,
      );
    }
    const corrections = await Promise.all([manual(), manual()]);
    expect(corrections.map((response) => response.status)).toEqual([201, 201]);
    expect(
      corrections.filter((response) => response.body.replayed === false),
    ).toHaveLength(1);
    const reminders = await db.query(
      `SELECT reminder_id FROM reminder.reminder WHERE entity_type='medication_refill' AND entity_id=$1 AND status='active'`,
      [inventory.inventory_id],
    );
    expect(reminders).toHaveLength(1);
    expect(
      await db.query(
        `SELECT occurrence_id FROM reminder.reminder_occurrences WHERE reminder_id=$1`,
        [reminders[0].reminder_id],
      ),
    ).toHaveLength(1);
    expect(
      await db.query(
        `SELECT id FROM audit.medical_audit_log WHERE entity_id=$1 AND action='medication_inventory.event_applied'`,
        [inventory.inventory_id],
      ),
    ).toHaveLength(2);
    expect(
      await db.query(
        `SELECT event_id FROM medication.medication_inventory_events WHERE inventory_id=$1`,
        [inventory.inventory_id],
      ),
    ).toHaveLength(2);
    const restock = {
      client_event_id: randomUUID(),
      event_type: 'package_added',
      quantity_delta: 10,
    };
    const restocked = await request(app.getHttpServer())
      .post(endpoint)
      .query({ patient_id: patientId })
      .set('Authorization', auth(ids.caregiverUser, 'caregiver'))
      .send(restock);
    expect(restocked.status).toBe(201);
    const [cancelledReminder] = await db.query(
      `SELECT status FROM reminder.reminder WHERE reminder_id=$1`,
      [reminders[0].reminder_id],
    );
    expect(cancelledReminder.status).toBe('cancelled');
    const correctionReplay = await manual();
    expect(correctionReplay.status).toBe(201);
    expect(correctionReplay.body.replayed).toBe(true);
    expect(correctionReplay.body.inventory.remaining_count).toBe(14); // current projection; original event remains unchanged
    const [stillCancelled] = await db.query(
      `SELECT status FROM reminder.reminder WHERE reminder_id=$1`,
      [reminders[0].reminder_id],
    );
    expect(stillCancelled.status).toBe('cancelled');
    await db.query(
      `UPDATE connections SET status='revoked',revoked_at=now() WHERE id=$1`,
      [ids.connection],
    );
    expect((await manual()).status).toBe(403);
    expect((await packageEvent()).status).toBe(403);
  });

  it('rejects a medication-plan identifier belonging to another subject', async () => {
    const res = await request(app.getHttpServer())
      .post('/medication/my/intake')
      .query({ patient_id: ids.patient })
      .set('Authorization', auth(ids.caregiverUser, 'caregiver'))
      .send({
        patient_medication_id: ids.medication,
        medication_plan_id: ids.otherPlan,
        expected_at: '2027-02-01T08:00:00.000Z',
        status: 'MISSED',
      });
    expect(res.status).toBe(400);
    const rows = await db.query(
      `SELECT log_id FROM medication.medication_intake_logs WHERE medication_plan_id=$1`,
      [ids.otherPlan],
    );
    expect(rows).toHaveLength(0);
  });

  it('scopes measurement writes, idempotent replay and audit to live consent and actor', async () => {
    const scope = ['view_measurements', 'log_measurements'];
    await db.query(`UPDATE connections SET permissions=$1 WHERE id=$2`, [
      scope.join(','),
      ids.connection,
    ]);
    await grant(ids.connection, scope);
    const [unit] = await db.query(
      `SELECT code FROM measurement.units WHERE id=$1`,
      [ids.measurementUnit],
    );
    const body = {
      patient_id: ids.patient,
      measurement_definition_id: ids.measurement,
      source: 'manual',
      entered_unit_code: unit.code,
      components: [{ component_key: 'value', value: 72 }],
    };
    const key = `measurement-${randomUUID()}`;
    const send = () =>
      request(app.getHttpServer())
        .post('/measurement/records')
        .set('Authorization', auth(ids.caregiverUser, 'caregiver'))
        .set('Idempotency-Key', key)
        .send(body);
    const first = await send();
    expect(first.status).toBe(201);
    expect(first.body.recorded_by_user_id).toBe(ids.caregiverUser);
    const second = await send();
    expect(second.status).toBe(201);
    expect(second.body.id).toBe(first.body.id);
    const other = await request(app.getHttpServer())
      .get(`/measurement/records/${first.body.id}`)
      .query({ patient_id: ids.otherPatient })
      .set('Authorization', auth(ids.otherPatientUser));
    expect(other.status).toBe(404);
    const audit = await db.query(
      `SELECT action FROM audit.medical_audit_log WHERE entity_id=$1 AND action='create'`,
      [first.body.id],
    );
    expect(audit).toHaveLength(1);
    await db.query(
      `UPDATE connections SET status='revoked',revoked_at=now() WHERE id=$1`,
      [ids.connection],
    );
    expect((await send()).status).toBe(403);
  });

  it('serializes measurement sync against a revoke that commits first', async () => {
    const scope = ['log_measurements'];
    await db.query(`UPDATE connections SET permissions=$1 WHERE id=$2`, [
      scope.join(','),
      ids.connection,
    ]);
    await grant(ids.connection, scope);
    const [unit] = await db.query(
      `SELECT code FROM measurement.units WHERE id=$1`,
      [ids.measurementUnit],
    );
    const runner = db.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      await runner.query(
        `UPDATE connections SET status='revoked',revoked_at=now() WHERE id=$1`,
        [ids.connection],
      );
      const pending = request(app.getHttpServer())
        .post('/measurement/records')
        .set('Authorization', auth(ids.caregiverUser, 'caregiver'))
        .send({
          patient_id: ids.patient,
          measurement_definition_id: ids.measurement,
          source: 'manual',
          entered_unit_code: unit.code,
          components: [{ component_key: 'race', value: 1 }],
        })
        .then((res) => res);
      await new Promise((resolve) => setTimeout(resolve, 250));
      await runner.commitTransaction();
      const response = await pending;
      expect(response.status).toBe(403);
      expect(response.body.code).toBe('RELATIONSHIP_REVOKED');
      const rows = await db.query(
        `SELECT id FROM measurement.records WHERE patient_id=$1 AND recorded_by_user_id=$2`,
        [ids.patient, ids.caregiverUser],
      );
      // The earlier test created one record; the raced request must not create another.
      expect(rows).toHaveLength(1);
    } finally {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      await runner.release();
    }
  });

  it('rejects cross-subject activity plans and stale activity retries after consent withdrawal', async () => {
    const scope = ['view_activities', 'log_activities'];
    await db.query(`UPDATE connections SET permissions=$1 WHERE id=$2`, [
      scope.join(','),
      ids.connection,
    ]);
    await grant(ids.connection, scope);
    const caregiver = auth(ids.caregiverUser, 'caregiver');
    const body = {
      patient_id: ids.patient,
      activity_plan_id: ids.activityPlan,
      value: 12,
      unit: 'minutes',
    };
    const key = `activity-${randomUUID()}`;
    const send = () =>
      request(app.getHttpServer())
        .post('/activities/logs')
        .set('Authorization', caregiver)
        .set('Idempotency-Key', key)
        .send(body);
    const first = await send();
    expect(first.status).toBe(201);
    expect(first.body.recorded_by_user_id).toBe(ids.caregiverUser);
    const replay = await send();
    expect(replay.status).toBe(201);
    expect(replay.body.id).toBe(first.body.id);
    const wrong = await request(app.getHttpServer())
      .post('/activities/logs')
      .set('Authorization', caregiver)
      .send({ ...body, activity_plan_id: ids.otherActivityPlan });
    expect(wrong.status).toBe(400);
    const audit = await db.query(
      `SELECT action FROM audit.medical_audit_log WHERE entity_id=$1 AND action='activity.logged'`,
      [first.body.id],
    );
    expect(audit).toHaveLength(1);
    expect(
      (
        await request(app.getHttpServer())
          .delete(`/relationship-consents/${ids.connection}`)
          .set('Authorization', auth(ids.patientUser))
      ).status,
    ).toBe(200);
    const denied = await send();
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('CONSENT_WITHDRAWN');
  });

  it('does not replay a mood/symptom write after the mood grant is withdrawn', async () => {
    const scope = ['log_symptoms', 'log_mood'];
    await db.query(`UPDATE connections SET permissions=$1 WHERE id=$2`, [
      scope.join(','),
      ids.connection,
    ]);
    await grant(ids.connection, scope);
    const key = `symptom-${randomUUID()}`;
    const send = () =>
      request(app.getHttpServer())
        .post('/symptom-logs')
        .set('Authorization', auth(ids.caregiverUser, 'caregiver'))
        .set('Idempotency-Key', key)
        .send({ patient_id: ids.patient, mood_score: 5, items: [] });
    const first = await send();
    expect(first.status).toBe(201);
    expect(first.body.recorded_by_user_id).toBe(ids.caregiverUser);
    expect((await send()).body.log_id).toBe(first.body.log_id);
    await db.query(
      `UPDATE connections SET permissions='log_symptoms' WHERE id=$1`,
      [ids.connection],
    );
    const denied = await send();
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('PERMISSION_REVOKED');
    const audit = await db.query(
      `SELECT action FROM audit.medical_audit_log WHERE entity_id=$1 AND action='symptom.logged'`,
      [first.body.log_id],
    );
    expect(audit).toHaveLength(1);
  });

  it('withdraws consent on legacy-route revocation and requires fresh consent for a new relationship', async () => {
    const deleted = await request(app.getHttpServer())
      .delete(`/patient/profile/caregivers/${ids.caregiver}`)
      .set('Authorization', auth(ids.patientUser));
    expect(deleted.status).toBe(200);
    const [oldConsent] = await db.query(
      `SELECT status,revoked_by FROM user_profiles.relationship_consents
      WHERE relationship_id=$1 ORDER BY revision DESC LIMIT 1`,
      [ids.connection],
    );
    expect(oldConsent).toMatchObject({
      status: 'withdrawn',
      revoked_by: ids.patientUser,
    });
    const restored = await request(app.getHttpServer())
      .post('/patient/profile/caregivers')
      .set('Authorization', auth(ids.patientUser))
      .send({ caregiver_id: ids.caregiver, permissions });
    expect(restored.status).toBe(201);
    expect(restored.body.id).not.toBe(ids.connection);
    extraConnections.push(restored.body.id);
    const report = `/care-reports/${ids.patient}/intakes`;
    expect(
      (
        await request(app.getHttpServer())
          .get(report)
          .set('Authorization', auth(ids.caregiverUser, 'caregiver'))
      ).status,
    ).toBe(403);
    await grant(restored.body.id, permissions);
    expect(
      (
        await request(app.getHttpServer())
          .get(report)
          .set('Authorization', auth(ids.caregiverUser, 'caregiver'))
      ).status,
    ).toBe(200);
    expect(
      (
        await request(app.getHttpServer())
          .delete(`/connections/${restored.body.id}`)
          .set('Authorization', auth(ids.patientUser))
      ).status,
    ).toBe(200);
    const [old] = await db.query(`SELECT status FROM connections WHERE id=$1`, [
      ids.connection,
    ]);
    expect(old.status).toBe('revoked');
  });

  it('rolls back Connection and audit when a legacy projection write fails', async () => {
    await db.query(`CREATE OR REPLACE FUNCTION public.yara_test_fail_legacy() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.patient_id = '${ids.otherPatient}'::uuid THEN RAISE EXCEPTION 'injected legacy failure'; END IF;
      RETURN NEW; END $$`);
    await db.query(`CREATE TRIGGER yara_test_fail_legacy BEFORE INSERT ON user_profiles.patient_caregivers
      FOR EACH ROW EXECUTE FUNCTION public.yara_test_fail_legacy()`);
    try {
      const response = await request(app.getHttpServer())
        .post('/patient/profile/caregivers')
        .set('Authorization', auth(ids.otherPatientUser))
        .send({
          caregiver_id: ids.caregiver3,
          permissions: ['view_medications'],
        });
      expect(response.status).toBe(500);
      const connections = await db.query(
        `SELECT id FROM connections WHERE target_person_id=$1 AND acceptor_account_id=$2`,
        [ids.otherPatient, ids.caregiver3User],
      );
      const audit = await db.query(
        `SELECT id FROM user_profiles.patient_caregiver_audit_logs WHERE patient_id=$1`,
        [ids.otherPatient],
      );
      expect(connections).toHaveLength(0);
      expect(audit).toHaveLength(0);
    } finally {
      await db.query(
        `DROP TRIGGER IF EXISTS yara_test_fail_legacy ON user_profiles.patient_caregivers`,
      );
      await db.query(`DROP FUNCTION IF EXISTS public.yara_test_fail_legacy()`);
    }
  });

  it('rolls back a treatment write and its idempotency record if its audit insert fails', async () => {
    const expected = '2027-08-01T07:00:00.000Z';
    const key = `audit-failure-${randomUUID()}`;
    await db.query(`CREATE OR REPLACE FUNCTION public.yara_test_fail_medical_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.action='medication.intake_logged' THEN RAISE EXCEPTION 'injected medical audit failure'; END IF;
      RETURN NEW; END $$`);
    await db.query(`CREATE TRIGGER yara_test_fail_medical_audit BEFORE INSERT ON audit.medical_audit_log
      FOR EACH ROW EXECUTE FUNCTION public.yara_test_fail_medical_audit()`);
    try {
      const response = await request(app.getHttpServer())
        .post('/medication/my/intake')
        .query({ patient_id: ids.patient })
        .set('Authorization', auth(ids.caregiverUser, 'caregiver'))
        .set('Idempotency-Key', key)
        .send({
          patient_medication_id: ids.medication,
          expected_at: expected,
          status: 'MISSED',
        });
      expect(response.status).toBe(500);
      const rows = await db.query(
        `SELECT log_id FROM medication.medication_intake_logs
        WHERE patient_medication_id=$1 AND expected_at=$2`,
        [ids.medication, expected],
      );
      expect(rows).toHaveLength(0);
    } finally {
      await db.query(
        `DROP TRIGGER IF EXISTS yara_test_fail_medical_audit ON audit.medical_audit_log`,
      );
      await db.query(
        `DROP FUNCTION IF EXISTS public.yara_test_fail_medical_audit()`,
      );
    }
    // Same key must work after recovery: the failed transaction did not consume it.
    const retry = await request(app.getHttpServer())
      .post('/medication/my/intake')
      .query({ patient_id: ids.patient })
      .set('Authorization', auth(ids.caregiverUser, 'caregiver'))
      .set('Idempotency-Key', key)
      .send({
        patient_medication_id: ids.medication,
        expected_at: expected,
        status: 'MISSED',
      });
    expect(retry.status).toBe(201);
  });

  it('rolls back Connection acceptance and request consumption if lifecycle audit fails', async () => {
    const created = await request(app.getHttpServer())
      .post('/connection-requests')
      .set('Authorization', auth(ids.otherPatientUser))
      .send({
        connection_type: 'caregiver',
        target_type: 'patient',
        requested_permissions: ['view_reports'],
      });
    expect(created.status).toBe(201);
    extraRequests.push(created.body.id);
    await db.query(`CREATE OR REPLACE FUNCTION public.yara_test_fail_connection_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.event='CONNECTION_ACCEPTED' THEN RAISE EXCEPTION 'injected connection audit failure'; END IF;
      RETURN NEW; END $$`);
    await db.query(`CREATE TRIGGER yara_test_fail_connection_audit BEFORE INSERT ON connection_audits
      FOR EACH ROW EXECUTE FUNCTION public.yara_test_fail_connection_audit()`);
    try {
      const accepted = await request(app.getHttpServer())
        .post(`/connection-requests/${created.body.id}/accept`)
        .set('Authorization', auth(ids.caregiver3User, 'caregiver'));
      expect(accepted.status).toBe(500);
      const [pending] = await db.query(
        `SELECT status,consumed_at FROM connection_requests WHERE id=$1`,
        [created.body.id],
      );
      expect(pending).toMatchObject({ status: 'pending', consumed_at: null });
      const connections = await db.query(
        `SELECT id FROM connections WHERE target_person_id=$1 AND acceptor_account_id=$2`,
        [ids.otherPatient, ids.caregiver3User],
      );
      expect(connections).toHaveLength(0);
      const audits = await db.query(
        `SELECT id FROM connection_audits WHERE connection_request_id=$1 AND event='CONNECTION_ACCEPTED'`,
        [created.body.id],
      );
      expect(audits).toHaveLength(0);
    } finally {
      await db.query(
        `DROP TRIGGER IF EXISTS yara_test_fail_connection_audit ON connection_audits`,
      );
      await db.query(
        `DROP FUNCTION IF EXISTS public.yara_test_fail_connection_audit()`,
      );
    }
  });

  it('makes plan-backed adherence projection atomic and keeps replay status identical', async () => {
    const body = {
      patient_medication_id: ids.medication,
      medication_plan_id: ids.plan,
      expected_at: '2027-08-02T07:00:00.000Z',
      status: 'MISSED',
    };
    const send = () =>
      request(app.getHttpServer())
        .post('/medication/my/intake')
        .query({ patient_id: ids.patient })
        .set('Authorization', auth(ids.caregiverUser, 'caregiver'))
        .set('Idempotency-Key', 'projection-replay')
        .send(body);
    const first = await send();
    expect(first.status).toBe(201);
    expect(first.body.adherence_status).toBe('missed');
    const second = await send();
    expect(second.status).toBe(201);
    expect(second.body.log_id).toBe(first.body.log_id);
    expect(second.body.adherence_status).toBe(first.body.adherence_status);
    const rows = await db.query(
      `SELECT status FROM medication.medication_adherence
      WHERE patient_medication_id=$1 AND expected_at=$2`,
      [ids.medication, body.expected_at],
    );
    expect(rows).toEqual([{ status: 'missed' }]);
  });

  it('does not leak adherence in the intake response without the independent VIEW_ADHERENCE grant', async () => {
    const scope = ['log_medications'];
    await db.query(`UPDATE connections SET permissions=$1 WHERE id=$2`, [
      scope.join(','),
      ids.connection,
    ]);
    await grant(ids.connection, scope);
    const body = {
      patient_medication_id: ids.medication,
      medication_plan_id: ids.plan,
      expected_at: '2027-08-03T07:00:00.000Z',
      status: 'MISSED',
    };
    const send = () =>
      request(app.getHttpServer())
        .post('/medication/my/intake')
        .query({ patient_id: ids.patient })
        .set('Authorization', auth(ids.caregiverUser, 'caregiver'))
        .set('Idempotency-Key', 'no-adherence-view')
        .send(body);
    const first = await send();
    expect(first.status).toBe(201);
    expect(first.body.adherence_status).toBeNull();
    expect((await send()).body.adherence_status).toBeNull();
    expect(
      (
        await request(app.getHttpServer())
          .get(`/care-reports/${ids.patient}/adherence`)
          .set('Authorization', auth(ids.caregiverUser, 'caregiver'))
      ).status,
    ).toBe(403);
  });

  it('rolls back intake, audit and idempotency when the adherence projection cannot be stored', async () => {
    const body = {
      patient_medication_id: ids.medication,
      medication_plan_id: ids.plan,
      expected_at: '2027-08-04T07:00:00.000Z',
      status: 'MISSED',
    };
    const key = `projection-failure-${randomUUID()}`;
    const send = () =>
      request(app.getHttpServer())
        .post('/medication/my/intake')
        .query({ patient_id: ids.patient })
        .set('Authorization', auth(ids.caregiverUser, 'caregiver'))
        .set('Idempotency-Key', key)
        .send(body);
    await db.query(`CREATE OR REPLACE FUNCTION public.yara_test_fail_projection() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.expected_at = '2027-08-04T07:00:00.000Z'::timestamptz
      THEN RAISE EXCEPTION 'injected projection failure'; END IF; RETURN NEW; END $$`);
    await db.query(`CREATE TRIGGER yara_test_fail_projection BEFORE INSERT ON medication.medication_adherence
      FOR EACH ROW EXECUTE FUNCTION public.yara_test_fail_projection()`);
    try {
      expect((await send()).status).toBe(500);
      expect(
        await db.query(
          `SELECT log_id FROM medication.medication_intake_logs
        WHERE patient_medication_id=$1 AND expected_at=$2`,
          [ids.medication, body.expected_at],
        ),
      ).toHaveLength(0);
      expect(
        await db.query(
          `SELECT id FROM audit.medical_audit_log WHERE action='medication.intake_logged'
        AND payload->>'expected_at'=$1`,
          [body.expected_at],
        ),
      ).toHaveLength(0);
    } finally {
      await db.query(
        `DROP TRIGGER IF EXISTS yara_test_fail_projection ON medication.medication_adherence`,
      );
      await db.query(
        `DROP FUNCTION IF EXISTS public.yara_test_fail_projection()`,
      );
    }
    const retry = await send();
    expect(retry.status).toBe(201);
    expect(retry.body.adherence_status).toBe('missed');
  });

  it('does not release a report when concurrent revocation wins the authorization lock', async () => {
    const countViews = async () =>
      Number(
        (
          await db.query(
            `SELECT count(*)::int AS n FROM audit.medical_audit_log
      WHERE entity_id=$1 AND performed_by=$2 AND action='care_report.viewed'`,
            [ids.patient, ids.caregiverUser],
          )
        )[0].n,
      );
    const before = await countViews();
    const runner = db.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    await runner.query(
      `UPDATE connections SET status='revoked',revoked_at=now() WHERE id=$1`,
      [ids.connection],
    );
    const pending = request(app.getHttpServer())
      .get(`/care-reports/${ids.patient}/intakes`)
      .set('Authorization', auth(ids.caregiverUser, 'caregiver'))
      .then((response) => response);
    await new Promise((resolve) => setTimeout(resolve, 250));
    await runner.commitTransaction();
    await runner.release();
    const denied = await pending;
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('RELATIONSHIP_REVOKED');
    expect(await countViews()).toBe(before);
  });

  it('enforces current Connection and consent in measurement PostgreSQL RLS, never the legacy projection', async () => {
    // The normal test connection owns the table and bypasses RLS. Use a real
    // non-owner/NOBYPASSRLS role and a transaction-bound actor instead.
    const role = `yara_rls_${randomUUID().replaceAll('-', '')}`;
    const recordId = randomUUID();
    const componentId = randomUUID();
    const [unit] = await db.query(
      `SELECT code FROM measurement.units WHERE id=$1`,
      [ids.measurementUnit],
    );
    await db.query(
      `INSERT INTO measurement.records
      (id,patient_id,recorded_by_user_id,measurement_definition_id,recorded_at,source,entered_unit_code,normalized_unit_code)
      VALUES ($1,$2,$3,$4,now(),'manual',$5,$5)`,
      [recordId, ids.patient, ids.patientUser, ids.measurement, unit.code],
    );
    await db.query(
      `INSERT INTO measurement.record_components
      (id,measurement_record_id,component_key,value,normalized_value) VALUES ($1,$2,'value',72,72)`,
      [componentId, recordId],
    );
    await db.query(
      `UPDATE user_profiles.patient_caregivers SET permissions=ARRAY['view_measurements','edit_measurements']
      WHERE patient_id=$1 AND caregiver_id=$2`,
      [ids.patient, ids.caregiver],
    );
    await db.query(
      `UPDATE connections SET permissions='view_measurements' WHERE id=$1`,
      [ids.connection],
    );
    await grant(ids.connection, ['view_measurements']);
    await db.query(`CREATE ROLE "${role}" NOLOGIN NOBYPASSRLS`);
    const runner = db.createQueryRunner();
    const asActor = async <T>(
      actor: string,
      action: () => Promise<T>,
    ): Promise<T> => {
      await runner.startTransaction();
      try {
        await runner.query(`SET LOCAL ROLE "${role}"`);
        await runner.query(`SELECT set_config('app.user_id',$1,true)`, [actor]);
        return await action();
      } finally {
        await runner.rollbackTransaction();
      }
    };
    const read = (actor: string) =>
      asActor(actor, () =>
        runner.query(`SELECT id FROM measurement.records WHERE id=$1`, [
          recordId,
        ]),
      );
    const insertRecord = (recordedBy: string) =>
      runner.query(
        `INSERT INTO measurement.records
      (id,patient_id,recorded_by_user_id,measurement_definition_id,recorded_at,source,entered_unit_code,normalized_unit_code)
      VALUES ($1,$2,$3,$4,now(),'manual',$5,$5) RETURNING id`,
        [randomUUID(), ids.patient, recordedBy, ids.measurement, unit.code],
      );
    try {
      await db.query(
        `GRANT USAGE ON SCHEMA public,measurement,user_profiles TO "${role}"`,
      );
      await db.query(
        `GRANT SELECT,INSERT,UPDATE,DELETE ON measurement.records,measurement.record_components TO "${role}"`,
      );
      await db.query(`GRANT SELECT ON user_profiles.patient_caregivers,user_profiles.patients,user_profiles.caregivers,
        user_profiles.relationship_consents,public.connections TO "${role}"`);
      await runner.connect();
      expect(await read(ids.caregiverUser)).toHaveLength(1);
      expect(await read(ids.patientUser)).toHaveLength(1);
      expect(await read(ids.otherPatientUser)).toHaveLength(0);
      expect(await read('')).toHaveLength(0);
      expect(
        await asActor(ids.caregiverUser, () =>
          runner.query(
            `SELECT id FROM measurement.record_components WHERE id=$1`,
            [componentId],
          ),
        ),
      ).toHaveLength(1);
      await expect(
        asActor(ids.caregiverUser, () => insertRecord(ids.caregiverUser)),
      ).rejects.toMatchObject({ driverError: { code: '42501' } });
      await db.query(
        `UPDATE connections SET status='revoked',revoked_at=now() WHERE id=$1`,
        [ids.connection],
      );
      expect(await read(ids.caregiverUser)).toHaveLength(0);
      expect(
        await asActor(ids.caregiverUser, () =>
          runner.query(
            `SELECT id FROM measurement.record_components WHERE id=$1`,
            [componentId],
          ),
        ),
      ).toHaveLength(0);
      await db.query(
        `UPDATE connections SET status='active',revoked_at=NULL,expires_at=now()-interval '1 minute' WHERE id=$1`,
        [ids.connection],
      );
      expect(await read(ids.caregiverUser)).toHaveLength(0);
      await db.query(
        `UPDATE connections SET expires_at=NULL,permissions='log_measurements' WHERE id=$1`,
        [ids.connection],
      );
      // Connection permission alone cannot upgrade a view-only consent.
      await expect(
        asActor(ids.caregiverUser, () => insertRecord(ids.caregiverUser)),
      ).rejects.toMatchObject({ driverError: { code: '42501' } });
      await grant(ids.connection, ['log_measurements']);
      await asActor(ids.caregiverUser, async () => {
        const [created] = await insertRecord(ids.caregiverUser);
        const components = await runner.query(
          `INSERT INTO measurement.record_components
          (id,measurement_record_id,component_key,value,normalized_value) VALUES ($1,$2,'value',71,71) RETURNING id`,
          [randomUUID(), created.id],
        );
        expect(components).toHaveLength(1);
        // Logging does not imply permission to mutate previously stored rows.
        expect(
          await runner.query(
            `UPDATE measurement.records SET note='forbidden' WHERE id=$1 RETURNING id`,
            [recordId],
          ),
        ).toEqual([[], 0]);
        expect(
          await runner.query(
            `DELETE FROM measurement.record_components WHERE id=$1 RETURNING id`,
            [componentId],
          ),
        ).toEqual([[], 0]);
      });
      await expect(
        asActor(ids.caregiverUser, () => insertRecord(ids.patientUser)),
      ).rejects.toMatchObject({ driverError: { code: '42501' } });
      await db.query(
        `UPDATE user_profiles.relationship_consents SET status='withdrawn',revoked_at=now(),revoked_by=$1
        WHERE relationship_id=$2 AND status='granted'`,
        [ids.patientUser, ids.connection],
      );
      expect(await read(ids.caregiverUser)).toHaveLength(0);
    } finally {
      await runner.release();
      await db.query(`DROP OWNED BY "${role}"`);
      await db.query(`DROP ROLE "${role}"`);
      await db.query(`DELETE FROM measurement.records WHERE id=$1`, [recordId]);
      await db.query(
        `UPDATE user_profiles.patient_caregivers SET permissions=$1 WHERE patient_id=$2 AND caregiver_id=$3`,
        [permissions, ids.patient, ids.caregiver],
      );
    }
  });

  it('keeps content caregiver targeting and SQL estimates aligned to consented canonical relationships', async () => {
    await db.query(
      `UPDATE connections SET status='revoked',revoked_at=now() WHERE id=$1`,
      [ids.connection2],
    );
    const rule = {
      fact: AudienceFact.CAREGIVER_STATUS,
      value: { state: 'HAS_ACTIVE' as const },
    };
    const compiled = compileRuleToSql(rule);
    const check = async (expected: number) => {
      const subject = await app
        .get(ContentAudienceSubjectService)
        .build(ids.patientUser);
      expect(subject.caregiver.active_count).toBe(expected);
      expect(evaluateRule(rule, subject)).toBe(expected > 0);
      const matches = await db
        .createQueryBuilder()
        .select('u.user_id', 'user_id')
        .from('auth.users', 'u')
        .leftJoin(
          '(SELECT * FROM "user_profiles"."patients")',
          'p',
          'p.user_id = u.user_id',
        )
        .where('u.user_id = :userId', { userId: ids.patientUser })
        .andWhere(compiled.sql, compiled.params)
        .getRawMany();
      expect(matches).toHaveLength(expected > 0 ? 1 : 0);
    };
    try {
      await check(1);
      // A stale legacy row must not revive a revoked or expired relationship.
      await db.query(
        `UPDATE connections SET status='revoked',revoked_at=now() WHERE id=$1`,
        [ids.connection],
      );
      await check(0);
      await db.query(
        `UPDATE connections SET status='active',revoked_at=NULL,expires_at=now()-interval '1 minute' WHERE id=$1`,
        [ids.connection],
      );
      await check(0);
      await db.query(`UPDATE connections SET expires_at=NULL WHERE id=$1`, [
        ids.connection,
      ]);
      await db.query(
        `UPDATE user_profiles.relationship_consents SET status='withdrawn',revoked_at=now(),revoked_by=$1
        WHERE relationship_id=$2 AND status='granted'`,
        [ids.patientUser, ids.connection],
      );
      await check(0);
      await grant(ids.connection);
      await db.query(
        `DELETE FROM user_profiles.patient_caregivers WHERE patient_id=$1 AND caregiver_id=$2`,
        [ids.patient, ids.caregiver],
      );
      await check(1);
    } finally {
      await db.query(
        `INSERT INTO user_profiles.patient_caregivers (patient_id,caregiver_id,permissions)
        VALUES ($1,$2,$3) ON CONFLICT (patient_id,caregiver_id) DO UPDATE SET permissions=EXCLUDED.permissions,deleted_at=NULL`,
        [ids.patient, ids.caregiver, permissions],
      );
    }
  });

  it('serializes measurement plan and reminder creation against revocation, without partial side effects', async () => {
    const scope = ['manage_measurement_plan'];
    await db.query(`UPDATE connections SET permissions=$1 WHERE id=$2`, [
      scope.join(','),
      ids.connection,
    ]);
    await grant(ids.connection, scope);
    const [unit] = await db.query(
      `SELECT code FROM measurement.units WHERE id=$1`,
      [ids.measurementUnit],
    );
    const runner = db.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      const [backend] = await runner.query(`SELECT pg_backend_pid() AS pid`);
      await runner.query(
        `UPDATE connections SET status='revoked',revoked_at=now() WHERE id=$1`,
        [ids.connection],
      );
      let settled = false;
      const pending = request(app.getHttpServer())
        .post('/measurement/plans')
        .set('Authorization', auth(ids.caregiverUser, 'caregiver'))
        .set('Idempotency-Key', `measurement-plan-race-${randomUUID()}`)
        .send({
          patient_id: ids.patient,
          measurement_definition_id: ids.measurement,
          frequency_type: 'daily',
          times_of_day: ['08:00'],
          selected_unit_code: unit.code,
          reminder_enabled: true,
        })
        .then((res) => {
          settled = true;
          return res;
        });
      let blocked = false;
      for (let attempt = 0; attempt < 150 && !settled; attempt += 1) {
        const waiters = await db.query(
          `SELECT pid FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))`,
          [backend.pid],
        );
        if (waiters.length) {
          blocked = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      if (!blocked) {
        const premature = await pending;
        throw new Error(
          `Plan write did not wait for revoke; HTTP ${premature.status}`,
        );
      }
      await runner.commitTransaction();
      const response = await pending;
      expect(response.status).toBe(403);
      expect(response.body.code).toBe('RELATIONSHIP_REVOKED');
      const plans = await db.query(
        `SELECT id FROM measurement.plans WHERE patient_id=$1`,
        [ids.patient],
      );
      const reminders = await db.query(
        `SELECT reminder_id FROM reminder.reminder WHERE patient_id=$1 AND entity_type='measurement_plan'`,
        [ids.patient],
      );
      expect(plans).toHaveLength(0);
      expect(reminders).toHaveLength(0);
    } finally {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      await runner.release();
    }
  });

  it('creates a measurement plan, reminder, occurrences and audit exactly once for concurrent keyed retries', async () => {
    const scope = ['manage_measurement_plan'];
    await db.query(`UPDATE connections SET permissions=$1 WHERE id=$2`, [
      scope.join(','),
      ids.connection,
    ]);
    await grant(ids.connection, scope);
    const [unit] = await db.query(
      `SELECT code FROM measurement.units WHERE id=$1`,
      [ids.measurementUnit],
    );
    const body = {
      patient_id: ids.patient,
      measurement_definition_id: ids.measurement,
      frequency_type: 'daily',
      times_of_day: ['08:00'],
      selected_unit_code: unit.code,
      reminder_enabled: true,
    };
    const key = `measurement-plan-${randomUUID()}`;
    const send = (data = body) =>
      request(app.getHttpServer())
        .post('/measurement/plans')
        .set('Authorization', auth(ids.caregiverUser, 'caregiver'))
        .set('Idempotency-Key', key)
        .send(data);
    const results = await Promise.all([send(), send(), send()]);
    expect(results.map((r) => r.status)).toEqual([201, 201, 201]);
    expect(new Set(results.map((r) => r.body.id)).size).toBe(1);
    const planId = results[0].body.id;
    const reminders = await db.query(
      `SELECT reminder_id FROM reminder.reminder WHERE entity_type='measurement_plan' AND entity_id=$1`,
      [planId],
    );
    expect(reminders).toHaveLength(1);
    const occurrences = await db.query(
      `SELECT occurrence_id FROM reminder.reminder_occurrences WHERE reminder_id=$1`,
      [reminders[0].reminder_id],
    );
    expect(occurrences.length).toBeGreaterThan(0);
    const audits = await db.query(
      `SELECT id FROM audit.medical_audit_log WHERE entity_id=$1 AND action='measurement_plan.created'`,
      [planId],
    );
    expect(audits).toHaveLength(1);
    expect((await send({ ...body, times_of_day: ['09:00'] })).status).toBe(409);
    await db.query(
      `UPDATE connections SET status='revoked',revoked_at=now() WHERE id=$1`,
      [ids.connection],
    );
    expect((await send()).status).toBe(403);
    expect(
      await db.query(
        `SELECT reminder_id FROM reminder.reminder WHERE entity_id=$1`,
        [planId],
      ),
    ).toHaveLength(1);
  });

  it('rolls back the measurement plan, reminder, occurrences and retry key on an audit failure', async () => {
    const scope = ['manage_measurement_plan'];
    await db.query(`UPDATE connections SET permissions=$1 WHERE id=$2`, [
      scope.join(','),
      ids.connection,
    ]);
    await grant(ids.connection, scope);
    const [unit] = await db.query(
      `SELECT code FROM measurement.units WHERE id=$1`,
      [ids.measurementUnit],
    );
    const body = {
      patient_id: ids.patient,
      measurement_definition_id: ids.measurement,
      frequency_type: 'daily',
      times_of_day: ['09:00'],
      selected_unit_code: unit.code,
      reminder_enabled: true,
    };
    const key = `measurement-plan-audit-${randomUUID()}`;
    const keyHash = createHash('sha256')
      .update(
        JSON.stringify([ids.caregiverUser, 'POST /measurement/plans', key]),
      )
      .digest('hex');
    const beforePlans = await db.query(
      `SELECT id FROM measurement.plans WHERE patient_id=$1`,
      [ids.patient],
    );
    const beforeReminders = await db.query(
      `SELECT reminder_id FROM reminder.reminder WHERE patient_id=$1`,
      [ids.patient],
    );
    const beforeOccurrences = await db.query(
      `SELECT occurrence_id FROM reminder.reminder_occurrences WHERE patient_id=$1`,
      [ids.patient],
    );
    const send = () =>
      request(app.getHttpServer())
        .post('/measurement/plans')
        .set('Authorization', auth(ids.caregiverUser, 'caregiver'))
        .set('Idempotency-Key', key)
        .send(body);
    await db.query(`CREATE OR REPLACE FUNCTION public.yara_test_fail_plan_audit() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN IF NEW.action='measurement_plan.created' THEN RAISE EXCEPTION 'injected plan audit failure'; END IF; RETURN NEW; END $$`);
    await db.query(`CREATE TRIGGER yara_test_fail_plan_audit BEFORE INSERT ON audit.medical_audit_log
      FOR EACH ROW EXECUTE FUNCTION public.yara_test_fail_plan_audit()`);
    try {
      expect((await send()).status).toBe(500);
      expect(
        await db.query(`SELECT id FROM measurement.plans WHERE patient_id=$1`, [
          ids.patient,
        ]),
      ).toHaveLength(beforePlans.length);
      expect(
        await db.query(
          `SELECT reminder_id FROM reminder.reminder WHERE patient_id=$1`,
          [ids.patient],
        ),
      ).toHaveLength(beforeReminders.length);
      expect(
        await db.query(
          `SELECT occurrence_id FROM reminder.reminder_occurrences WHERE patient_id=$1`,
          [ids.patient],
        ),
      ).toHaveLength(beforeOccurrences.length);
      expect(
        await db.query(
          `SELECT key FROM public.api_idempotency_keys WHERE key=$1`,
          [keyHash],
        ),
      ).toHaveLength(0);
    } finally {
      await db.query(
        `DROP TRIGGER IF EXISTS yara_test_fail_plan_audit ON audit.medical_audit_log`,
      );
      await db.query(
        `DROP FUNCTION IF EXISTS public.yara_test_fail_plan_audit()`,
      );
    }
    const retry = await send();
    expect(retry.status).toBe(201);
    expect(
      await db.query(
        `SELECT key FROM public.api_idempotency_keys WHERE key=$1`,
        [keyHash],
      ),
    ).toHaveLength(1);
  });
});
