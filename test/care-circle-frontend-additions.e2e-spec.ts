import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { JwtService } from '@nestjs/jwt';
import { DataSource } from 'typeorm';

import { AppModule } from '../src/app.module';
import { CURRENT_POLICY_VERSION } from '../src/modules/consents/consent.policy';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';

/**
 * Care Circle frontend spec §10 backend additions (real HTTP + PostgreSQL):
 *   10.3 invitation duration_days → Connection.expires_at on accept
 *   10.1 GET /connections/:id/activity (party-only, whitelisted history)
 *   10.2 lifecycle notifications (in-app; no PHI) for accept + task assign
 *
 * Run: RUN_CARE_CIRCLE_E2E=1 NODE_ENV=test DB_NAME=yara_care_test* …
 */
const ENABLED =
  process.env.RUN_CARE_CIRCLE_E2E === '1' &&
  /^yara_care_test(_[a-z0-9_]+)?$/.test(process.env.DB_NAME ?? '');

const suite = ENABLED ? describe : describe.skip;

if (!ENABLED) {
  console.warn(
    'BLOCKED_ENVIRONMENT: frontend-additions e2e did not run — it needs RUN_CARE_CIRCLE_E2E=1 and a yara_care_test* database.',
  );
}

suite(
  'Care Circle frontend additions §10 (real HTTP, JWT and PostgreSQL)',
  () => {
    let app: NestExpressApplication;
    let db: DataSource;
    let jwt: JwtService;

    const patientUser = randomUUID();
    const caregiverUser = randomUUID();
    const strangerUser = randomUUID();
    const patientId = randomUUID();
    const caregiverId = randomUUID();

    const token = (userId: string, role: string) =>
      jwt.sign({ sub: userId, role }, { expiresIn: '15m' });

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
      for (const [id, role, phone] of [
        [patientUser, 'patient', `0911${suffix}`],
        [caregiverUser, 'caregiver', `0922${suffix}`],
        [strangerUser, 'patient', `0933${suffix}`],
      ] as Array<[string, string, string]>) {
        await db.query(
          `INSERT INTO auth.users (user_id, phone_number, role, status) VALUES ($1,$2,$3,'active')`,
          [id, phone, role],
        );
      }
      await db.query(
        `INSERT INTO user_profiles.patients (patient_id, user_id, first_name, last_name)
       VALUES ($1,$2,'Spec','Patient')`,
        [patientId, patientUser],
      );
      await db.query(
        `INSERT INTO user_profiles.caregivers (caregiver_id, user_id, first_name, last_name)
       VALUES ($1,$2,'Spec','Companion')`,
        [caregiverId, caregiverUser],
      );
    }, 180_000);

    afterAll(async () => {
      if (db?.isInitialized) {
        await db
          .query(`DELETE FROM care_tasks WHERE patient_id = $1`, [patientId])
          .catch(() => undefined);
        await db
          .query(
            `DELETE FROM notification.notifications WHERE user_id IN ($1,$2,$3)`,
            [patientUser, caregiverUser, strangerUser],
          )
          .catch(() => undefined);
        await db
          .query(
            `DELETE FROM public.connection_audits WHERE connection_id IN (SELECT id FROM public.connections WHERE target_person_id = $1)`,
            [patientId],
          )
          .catch(() => undefined);
        await db
          .query(
            `DELETE FROM user_profiles.relationship_consents WHERE relationship_id IN (SELECT id FROM public.connections WHERE target_person_id = $1)`,
            [patientId],
          )
          .catch(() => undefined);
        await db
          .query(`DELETE FROM public.connections WHERE target_person_id = $1`, [
            patientId,
          ])
          .catch(() => undefined);
        await db
          .query(
            `DELETE FROM public.connection_requests WHERE requester_person_id = $1`,
            [patientId],
          )
          .catch(() => undefined);
        await db.query(
          `DELETE FROM user_profiles.caregivers WHERE caregiver_id = $1`,
          [caregiverId],
        );
        await db.query(
          `DELETE FROM user_profiles.patients WHERE patient_id = $1`,
          [patientId],
        );
        await db.query(`DELETE FROM auth.users WHERE user_id IN ($1,$2,$3)`, [
          patientUser,
          caregiverUser,
          strangerUser,
        ]);
      }
      if (app) await app.close();
    });

    let connectionId = '';

    it('10.3+10.1+10.2: invite with duration_days → accept sets expires_at; activity is party-only; accept notifies the requester', async () => {
      const patientToken = token(patientUser, 'patient');
      const caregiverToken = token(caregiverUser, 'caregiver');
      const strangerToken = token(strangerUser, 'patient');

      const created = await request(app.getHttpServer())
        .post('/connection-requests')
        .set('Authorization', `Bearer ${patientToken}`)
        .send({
          connection_type: 'caregiver',
          target_type: 'patient',
          requested_permissions: ['view_medications', 'manage_care_tasks'],
          duration_days: 30,
        })
        .expect(201);

      const requestId = (created.body.id ?? created.body.data?.id) as string;
      expect(requestId).toBeTruthy();

      const accepted = await request(app.getHttpServer())
        .post(`/connection-requests/${requestId}/accept`)
        .set('Authorization', `Bearer ${caregiverToken}`)
        .expect(201);
      connectionId = (accepted.body.id ?? accepted.body.data?.id) as string;
      expect(connectionId).toBeTruthy();

      // expires_at ≈ now + 30 days
      const rows = (await db.query(
        `SELECT expires_at FROM public.connections WHERE id = $1`,
        [connectionId],
      )) as Array<{ expires_at: Date | string | null }>;
      expect(rows[0].expires_at).toBeTruthy();
      const deltaDays =
        (new Date(rows[0].expires_at as string).getTime() - Date.now()) /
        86_400_000;
      expect(deltaDays).toBeGreaterThan(29);
      expect(deltaDays).toBeLessThan(31);

      // Activity: the patient (party) sees lifecycle events incl. the accept.
      const activity = await request(app.getHttpServer())
        .get(`/connections/${connectionId}/activity`)
        .set('Authorization', `Bearer ${patientToken}`)
        .expect(200);
      const events = (activity.body.items as Array<{ event: string }>).map(
        (i) => i.event,
      );
      expect(events).toContain('CONNECTION_ACCEPTED');

      // Activity: a stranger is denied.
      await request(app.getHttpServer())
        .get(`/connections/${connectionId}/activity`)
        .set('Authorization', `Bearer ${strangerToken}`)
        .expect(403);

      // Notification: the requester received a care_circle accept event.
      const notifications = (await db.query(
        `SELECT metadata FROM notification.notifications
       WHERE user_id = $1 AND metadata->>'category' = 'care_circle'`,
        [patientUser],
      )) as Array<{ metadata: { event?: string } }>;
      expect(
        notifications.some((n) => n.metadata?.event === 'connection.accepted'),
      ).toBe(true);
    });

    it('10.2: assigning a care task notifies the assignee (in-app, no PHI)', async () => {
      const patientToken = token(patientUser, 'patient');

      // The relationship consent is a separate patient grant (seeded here the
      // same way the remaining-operations suite seeds it); the behaviour under
      // test is the assignment notification, not consent mechanics.
      await db.query(
        `INSERT INTO user_profiles.relationship_consents
         (relationship_id,subject_user_id,actor_user_id,revision,policy_version,permission_snapshot,status,granted_at,granted_by)
       VALUES ($1,$2,$3,1,$4,$5,'granted',now(),$2)`,
        [
          connectionId,
          patientUser,
          caregiverUser,
          CURRENT_POLICY_VERSION,
          ['view_medications', 'manage_care_tasks'],
        ],
      );

      const taskResponse = await request(app.getHttpServer())
        .post('/care-tasks')
        .set('Authorization', `Bearer ${patientToken}`)
        .send({ patient_id: patientId, title: 'Spec task' });
      expect(taskResponse.status).toBe(201);
      const task = taskResponse;
      const taskId = (task.body.id ?? task.body.data?.id) as string;
      expect(taskId).toBeTruthy();

      const assignResponse = await request(app.getHttpServer())
        .post(`/care-tasks/${taskId}/assign`)
        .set('Authorization', `Bearer ${patientToken}`)
        .send({ assigned_to_user_id: caregiverUser });
      expect(assignResponse.status).toBe(201);

      const notifications = (await db.query(
        `SELECT metadata FROM notification.notifications
       WHERE user_id = $1 AND metadata->>'category' = 'care_circle'`,
        [caregiverUser],
      )) as Array<{ metadata: { event?: string } }>;
      expect(
        notifications.some((n) => n.metadata?.event === 'care_task.assigned'),
      ).toBe(true);
    });
  },
);
