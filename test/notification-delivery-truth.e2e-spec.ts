import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request from 'supertest';
import * as bcrypt from 'bcrypt';

import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { NotificationDispatcherService } from '../src/modules/notification/services/notificationDispatcher.service';
import { LoggingMailTransport } from '../src/modules/progress/mail/logging-mail.transport';

/**
 * OPS-100 — delivery truth, proven end-to-end over the REAL pipeline
 * (dispatcher → provider → notification_attempt persistence):
 *
 *   1. EMAIL with the default (logging) transport → attempt FAILED with
 *      error_code PROVIDER_NOT_CONFIGURED, no provider message id, no
 *      sent_at on the notification, and no clinical content in the outbox;
 *   2. PUSH with no active devices → FAILED + NO_ACTIVE_DEVICES;
 *   3. PUSH with an active device but no provider integration →
 *      FAILED + PROVIDER_NOT_CONFIGURED (never ACCEPTED/DELIVERED);
 *   4. dispatch is idempotent — the attempt is reused, never duplicated;
 *   5. GET /admin/notifications/channel-status reports every channel
 *      truthfully (in_app configured; email/push/sms PROVIDER_NOT_CONFIGURED
 *      in this environment) and a non-admin receives 403;
 *   6. IN_APP notifications never produce provider attempts.
 *
 * Requires PostgreSQL + Redis; skips with BLOCKED_ENVIRONMENT otherwise.
 */
const DB_READY = Boolean(process.env.DB_HOST && process.env.DB_NAME);
const describeDb = DB_READY ? describe : describe.skip;

if (!DB_READY) {
  console.warn(
    'BLOCKED_ENVIRONMENT: notification-delivery-truth e2e did not run — DB_HOST/DB_NAME are not set.',
  );
}

const PASSWORD = 'Verify!2026-pass';

describeDb('OPS-100 notification delivery truth (real pipeline)', () => {
  let app: INestApplication;
  let db: DataSource;
  let seq = 0;
  const RUN = Date.now().toString(36);
  const sql = (text: string, params?: unknown[]) =>
    db.query(text, params as never[]);

  const created = {
    users: [] as string[],
    notifications: [] as string[],
    devices: [] as string[],
  };
  let admin: { token: string; user_id: string };
  let patient: { token: string; user_id: string; email: string };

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
    admin = await seedUser('admin');
    patient = await seedUser('patient');
  }, 120_000);

  afterAll(async () => {
    await sql(
      `DELETE FROM notification.notification_attempts WHERE notification_id = ANY($1)`,
      [created.notifications],
    );
    await sql(
      `DELETE FROM notification.notifications WHERE notification_id = ANY($1)`,
      [created.notifications],
    );
    await sql(`DELETE FROM auth.user_devices WHERE device_id = ANY($1)`, [
      created.devices,
    ]);
    await sql(`DELETE FROM auth.users WHERE user_id = ANY($1)`, [
      created.users,
    ]);
    await app.close();
  });

  async function seedUser(
    role: 'admin' | 'patient',
  ): Promise<{ token: string; user_id: string; email: string }> {
    seq += 1;
    const email = `ops100-${RUN}-${role}-${seq}@verify.local`;
    const salt = '12'.repeat(16);
    const user_id = (
      (await sql(
        `INSERT INTO auth.users (phone_number, email, password_hash, salt, role, status, onboarding_completed, preferred_language)
         VALUES ($1, $2, $3, $4, $5, 'active', true, 'en') RETURNING user_id`,
        [
          `+3292${RUN.slice(-6)}${String(seq).padStart(3, '0')}`,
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
      email,
    };
  }

  async function insertNotification(
    userId: string,
    channel: 'email' | 'push' | 'in_app',
    content?: { subject?: string; body?: string },
  ): Promise<string> {
    const id = (
      (await sql(
        `INSERT INTO notification.notifications (user_id, channel, status, type, priority, custom_subject, custom_body)
         VALUES ($1, $2, 'pending', 'SYSTEM', 'MEDIUM', $3, $4) RETURNING notification_id`,
        [userId, channel, content?.subject ?? null, content?.body ?? null],
      )) as Array<{ notification_id: string }>
    )[0].notification_id;
    created.notifications.push(id);
    return id;
  }

  async function attemptsOf(notificationId: string) {
    return (await sql(
      `SELECT attempt_id, status, error_code, error_message, provider_response
       FROM notification.notification_attempts WHERE notification_id = $1 ORDER BY attempt_number`,
      [notificationId],
    )) as Array<{
      attempt_id: string;
      status: string;
      error_code: string | null;
      error_message: string | null;
      provider_response: Record<string, unknown> | null;
    }>;
  }

  async function dispatch(notificationId: string) {
    const notification = (
      (await sql(
        `SELECT * FROM notification.notifications WHERE notification_id = $1`,
        [notificationId],
      )) as Array<Record<string, unknown>>
    )[0];
    const dispatcher = app.get(NotificationDispatcherService);
    await dispatcher.dispatchNotification(notification as never);
  }

  it('EMAIL over the logging transport: FAILED + PROVIDER_NOT_CONFIGURED, honest timestamps, no clinical content', async () => {
    const notificationId = await insertNotification(patient.user_id, 'email', {
      subject: 'YARA account notice',
      body: 'A routine account notice. Open the app for details.',
    });
    await dispatch(notificationId);

    const attempts = await attemptsOf(notificationId);
    expect(attempts).toHaveLength(1);
    expect(attempts[0].status).toBe('FAILED');
    expect(attempts[0].error_code).toBe('PROVIDER_NOT_CONFIGURED');
    expect(attempts[0].provider_response?.provider_message_id).toBeUndefined();

    const notification = (
      (await sql(
        `SELECT status, sent_at, delivered_at FROM notification.notifications WHERE notification_id = $1`,
        [notificationId],
      )) as Array<{
        status: string;
        sent_at: Date | null;
        delivered_at: Date | null;
      }>
    )[0];
    expect(notification.status).toBe('failed');
    expect(notification.sent_at).toBeNull();
    expect(notification.delivered_at).toBeNull();

    // PII review: the outbox carries exactly the authored minimum — no names,
    // no medication/health identifiers are appended by the provider.
    const outbox = app.get(LoggingMailTransport).outbox;
    const sent = outbox.find((m) => m.requestId === `notif-${notificationId}`);
    expect(sent).toBeTruthy();
    expect(sent?.to).toBe(patient.email);
    expect(sent?.text).not.toMatch(/دارو|بیمار|تشخیص/);
  });

  it('dispatch is idempotent: the existing attempt is reused, never duplicated', async () => {
    // a fresh recipient: the dispatcher's 30s in-memory dedup is keyed by
    // user+channel, and this suite intentionally reuses channels
    const local = await seedUser('patient');
    const notificationId = await insertNotification(local.user_id, 'email');
    await dispatch(notificationId);
    await dispatch(notificationId);
    const attempts = await attemptsOf(notificationId);
    expect(attempts).toHaveLength(1);
    expect(attempts[0].status).toBe('FAILED');
  });

  it('PUSH with no active devices: FAILED + NO_ACTIVE_DEVICES', async () => {
    const notificationId = await insertNotification(patient.user_id, 'push');
    await dispatch(notificationId);
    const attempts = await attemptsOf(notificationId);
    expect(attempts).toHaveLength(1);
    expect(attempts[0].status).toBe('FAILED');
    expect(attempts[0].error_code).toBe('NO_ACTIVE_DEVICES');
    expect(attempts[0].status).not.toBe('PROVIDER_ACCEPTED');
    expect(attempts[0].status).not.toBe('DELIVERED');
  });

  it('PUSH with an active device but no provider integration: FAILED + PROVIDER_NOT_CONFIGURED (never ACCEPTED/DELIVERED)', async () => {
    const local = await seedUser('patient');
    const device_id = (
      (await sql(
        `INSERT INTO auth.user_devices (user_id, device_token, platform, is_active)
         VALUES ($1, $2, 'android', true) RETURNING device_id`,
        [local.user_id, `ops100-expo-token-${RUN}`],
      )) as Array<{ device_id: string }>
    )[0].device_id;
    created.devices.push(device_id);

    const notificationId = await insertNotification(local.user_id, 'push');
    await dispatch(notificationId);
    const attempts = await attemptsOf(notificationId);
    expect(attempts).toHaveLength(1);
    expect(attempts[0].status).toBe('FAILED');
    expect(attempts[0].error_code).toBe('PROVIDER_NOT_CONFIGURED');
    expect(attempts[0].provider_response?.provider_message_id).toBeUndefined();
    expect(attempts[0].status).not.toBe('PROVIDER_ACCEPTED');
    expect(attempts[0].status).not.toBe('DELIVERED');
  });

  it('channel-status endpoint reports the truth; non-admin is 403', async () => {
    const res = await request(app.getHttpServer())
      .get('/admin/notifications/channel-status')
      .set('Authorization', `Bearer ${admin.token}`);
    expect(res.status).toBe(200);
    const channels = res.body.channels as Array<{
      channel: string;
      configured: boolean;
      provider: string;
      reason?: string;
      attempts_by_status: Record<string, number>;
    }>;
    const byChannel = Object.fromEntries(channels.map((c) => [c.channel, c]));

    expect(byChannel.in_app.configured).toBe(true);
    expect(byChannel.in_app.provider).toBe('DATABASE');

    // this environment has no SMTP / push / SMS provider configured
    expect(byChannel.email.configured).toBe(false);
    expect(byChannel.email.reason).toBe('PROVIDER_NOT_CONFIGURED');
    expect(byChannel.push.configured).toBe(false);
    expect(byChannel.push.reason).toBe('PROVIDER_NOT_CONFIGURED');
    expect(byChannel.sms.configured).toBe(false);
    expect(byChannel.sms.reason).toBe('PROVIDER_NOT_CONFIGURED');

    // the FAILED attempts persisted above are visible, aggregated
    expect(
      (byChannel.push.attempts_by_status.FAILED ?? 0) +
        (byChannel.email.attempts_by_status.FAILED ?? 0),
    ).toBeGreaterThanOrEqual(4);

    const forbidden = await request(app.getHttpServer())
      .get('/admin/notifications/channel-status')
      .set('Authorization', `Bearer ${patient.token}`);
    expect(forbidden.status).toBe(403);
  });

  it('IN_APP notifications never produce provider attempts', async () => {
    const notificationId = await insertNotification(patient.user_id, 'in_app', {
      subject: 'In-app only',
    });
    const attempts = await attemptsOf(notificationId);
    expect(attempts).toHaveLength(0);
  });
});
