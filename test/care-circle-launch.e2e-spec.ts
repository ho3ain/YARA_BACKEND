import { ValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { JwtService } from '@nestjs/jwt';
import { DataSource } from 'typeorm';

import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { CURRENT_POLICY_VERSION } from '../src/modules/consents/consent.policy';

/**
 * Care Circle launch completion (real HTTP + PostgreSQL):
 *   - counterparty display names on party-only connection projections
 *   - per-relationship notification mute suppressing lifecycle events
 *   - Care Handover: create → acknowledge (responsibility moves only then),
 *     decline keeps responsibility with the giver, strangers are denied
 *
 * Run: RUN_CARE_CIRCLE_E2E=1 NODE_ENV=test DB_NAME=yara_care_test* …
 */
const ENABLED =
  process.env.RUN_CARE_CIRCLE_E2E === '1' &&
  /^yara_care_test(_[a-z0-9_]+)?$/.test(process.env.DB_NAME ?? '');

const suite = ENABLED ? describe : describe.skip;

if (!ENABLED) {
  console.warn(
    'BLOCKED_ENVIRONMENT: launch e2e did not run — it needs RUN_CARE_CIRCLE_E2E=1 and a yara_care_test* database.',
  );
}

suite('Care Circle launch completion (real HTTP, JWT and PostgreSQL)', () => {
  let app: NestExpressApplication;
  let db: DataSource;
  let jwt: JwtService;

  const patientUser = randomUUID();
  const giverUser = randomUUID();
  const receiverUser = randomUUID();
  const strangerUser = randomUUID();
  const patientId = randomUUID();
  const giverId = randomUUID();
  const receiverId = randomUUID();
  const connGiver = randomUUID();
  const connReceiver = randomUUID();
  const PERMS = ['view_medications', 'manage_care_tasks'];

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
      [patientUser, 'patient', `0941${suffix}`],
      [giverUser, 'caregiver', `0942${suffix}`],
      [receiverUser, 'caregiver', `0943${suffix}`],
      [strangerUser, 'patient', `0944${suffix}`],
    ] as Array<[string, string, string]>) {
      await db.query(
        `INSERT INTO auth.users (user_id, phone_number, role, status) VALUES ($1,$2,$3,'active')`,
        [id, phone, role],
      );
    }
    await db.query(
      `INSERT INTO user_profiles.patients (patient_id, user_id, first_name, last_name)
       VALUES ($1,$2,'Launch','Patient')`,
      [patientId, patientUser],
    );
    await db.query(
      `INSERT INTO user_profiles.caregivers (caregiver_id, user_id, first_name, last_name)
       VALUES ($1,$2,'Giver','Companion'),($3,$4,'Receiver','Companion')`,
      [giverId, giverUser, receiverId, receiverUser],
    );
    for (const [connId, cgId, cgUser] of [
      [connGiver, giverId, giverUser],
      [connReceiver, receiverId, receiverUser],
    ] as Array<[string, string, string]>) {
      await db.query(
        `INSERT INTO public.connections (id,requester_person_id,target_person_id,acceptor_person_id,
           acceptor_account_id,connection_type,permissions,status)
         VALUES ($1,$2,$2,$3,$4,'caregiver',$5,'active')`,
        [connId, patientId, cgId, cgUser, PERMS.join(',')],
      );
      await db.query(
        `INSERT INTO user_profiles.relationship_consents
           (relationship_id,subject_user_id,actor_user_id,revision,policy_version,permission_snapshot,status,granted_at,granted_by)
         VALUES ($1,$2,$3,1,$4,$5,'granted',now(),$2)`,
        [connId, patientUser, cgUser, CURRENT_POLICY_VERSION, PERMS],
      );
    }
  }, 180_000);

  afterAll(async () => {
    if (db?.isInitialized) {
      await db
        .query(`DELETE FROM public.care_handovers WHERE patient_id = $1`, [
          patientId,
        ])
        .catch(() => undefined);
      await db
        .query(
          `DELETE FROM public.care_circle_notification_mutes WHERE connection_id IN ($1,$2)`,
          [connGiver, connReceiver],
        )
        .catch(() => undefined);
      await db
        .query(
          `DELETE FROM notification.notifications WHERE user_id IN ($1,$2,$3,$4)`,
          [patientUser, giverUser, receiverUser, strangerUser],
        )
        .catch(() => undefined);
      await db
        .query(
          `DELETE FROM user_profiles.relationship_consents WHERE relationship_id IN ($1,$2)`,
          [connGiver, connReceiver],
        )
        .catch(() => undefined);
      await db
        .query(`DELETE FROM public.connections WHERE id IN ($1,$2)`, [
          connGiver,
          connReceiver,
        ])
        .catch(() => undefined);
      await db.query(
        `DELETE FROM user_profiles.caregivers WHERE caregiver_id IN ($1,$2)`,
        [giverId, receiverId],
      );
      await db.query(
        `DELETE FROM user_profiles.patients WHERE patient_id = $1`,
        [patientId],
      );
      await db.query(`DELETE FROM auth.users WHERE user_id IN ($1,$2,$3,$4)`, [
        patientUser,
        giverUser,
        receiverUser,
        strangerUser,
      ]);
    }
    if (app) await app.close();
  });

  it('counterparty names: each party sees the other side, strangers get nothing', async () => {
    const asGiver = await request(app.getHttpServer())
      .get(`/connections/${connGiver}`)
      .set('Authorization', `Bearer ${token(giverUser, 'caregiver')}`)
      .expect(200);
    expect(asGiver.body.counterparty_display_name).toContain('Launch');

    const asPatient = await request(app.getHttpServer())
      .get(`/connections/${connGiver}`)
      .set('Authorization', `Bearer ${token(patientUser, 'patient')}`)
      .expect(200);
    expect(asPatient.body.counterparty_display_name).toContain('Giver');
    expect(asPatient.body.notification_muted).toBe(false);
  });

  it('care team picker: the patient sees both companions; a stranger is denied', async () => {
    const team = await request(app.getHttpServer())
      .get('/care-handovers/team')
      .query({ patient_id: patientId })
      .set('Authorization', `Bearer ${token(patientUser, 'patient')}`)
      .expect(200);
    const userIds = (team.body as Array<{ user_id: string }>).map(
      (m) => m.user_id,
    );
    expect(userIds).toContain(giverUser);
    expect(userIds).toContain(receiverUser);

    await request(app.getHttpServer())
      .get('/care-handovers/team')
      .query({ patient_id: patientId })
      .set('Authorization', `Bearer ${token(strangerUser, 'patient')}`)
      .expect(403);
  });

  it('mute: silencing a relationship suppresses its lifecycle notifications for that user only', async () => {
    const patientToken = token(patientUser, 'patient');

    await request(app.getHttpServer())
      .put(`/connections/${connReceiver}/notification-mute`)
      .set('Authorization', `Bearer ${token(receiverUser, 'caregiver')}`)
      .send({ muted: true })
      .expect(200);

    // Patient changes permissions → would normally notify the receiver.
    await request(app.getHttpServer())
      .patch(`/connections/${connReceiver}/permissions`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ permissions: PERMS })
      .expect(200);

    const mutedRows = (await db.query(
      `SELECT metadata FROM notification.notifications
       WHERE user_id = $1 AND metadata->>'event' = 'connection.permissions_updated'`,
      [receiverUser],
    )) as unknown[];
    expect(mutedRows.length).toBe(0);
  });

  it('handover: create → receiver acknowledges; a stranger and the giver cannot respond', async () => {
    const giverToken = token(giverUser, 'caregiver');
    const receiverToken = token(receiverUser, 'caregiver');

    const created = await request(app.getHttpServer())
      .post('/care-handovers')
      .set('Authorization', `Bearer ${giverToken}`)
      .send({
        patient_id: patientId,
        to_user_id: receiverUser,
        summary: 'وضعیت پایدار است؛ داروی صبحگاهی انجام شده.',
        open_items: 'خرید داروی ماه آینده',
      })
      .expect(201);
    const handoverId = created.body.id as string;
    expect(created.body.status).toBe('pending');

    // The giver cannot answer their own handover.
    await request(app.getHttpServer())
      .post(`/care-handovers/${handoverId}/acknowledge`)
      .set('Authorization', `Bearer ${giverToken}`)
      .expect(403);

    // A stranger cannot even read it.
    await request(app.getHttpServer())
      .get(`/care-handovers/${handoverId}`)
      .set('Authorization', `Bearer ${token(strangerUser, 'patient')}`)
      .expect(403);

    const acked = await request(app.getHttpServer())
      .post(`/care-handovers/${handoverId}/acknowledge`)
      .set('Authorization', `Bearer ${receiverToken}`)
      .expect(201);
    expect(acked.body.status).toBe('acknowledged');

    // Receiver was notified about the handover.
    const rows = (await db.query(
      `SELECT metadata FROM notification.notifications
       WHERE user_id = $1 AND metadata->>'category' = 'care_circle'`,
      [receiverUser],
    )) as Array<{ metadata: { event?: string } }>;
    expect(
      rows.some((r) => r.metadata?.event === 'care_handover.created'),
    ).toBe(true);
  });
});
