import { INestApplication, ValidationPipe } from '@nestjs/common';
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcrypt';
import request from 'supertest';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';

import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import {
  ensureSuperAdminReviewer,
  verifyProviderCanonically,
} from './helpers/verified-provider.helper';

const PASS = 'Phase4!Test-2026';
const SALT = '36'.repeat(16);

const RLS_RESTRICTED_ENV =
  process.env.RUN_RLS_RESTRICTED_E2E === '1' &&
  process.env.DB_HOST === '127.0.0.1' &&
  process.env.DB_USERNAME === 'yara_runtime';

describe('Phase 4 Scheduling, Booking & Finance (Real PG + yara_runtime RLS e2e)', () => {
  let app: INestApplication;
  let server: Server;
  let db: DataSource;
  let seedDb: DataSource;
  let ownsSeedDb = false;

  let superAdminToken = '';
  let superAdminId = '';
  let pharmToken = '';
  let pharmId = '';
  let patientToken = '';
  let patientId = '';
  let patient2Token = '';
  let patient2Id = '';

  async function createTestUser(role: string, tag: string) {
    const userId = randomUUID();
    const email = `p4-${tag}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}@test.local`;
    const phone = `+9893${Math.floor(10000000 + Math.random() * 89999999)}`;
    const passwordHash = await bcrypt.hash(PASS + SALT, 4);
    await seedDb.query(
      `INSERT INTO auth.users (user_id, phone_number, email, password_hash, salt, role, status, onboarding_completed, preferred_language)
       VALUES ($1, $2, $3, $4, $5, $6, 'active', true, 'fa')`,
      [userId, phone, email, passwordHash, SALT, role],
    );
    if (role === 'pharmacist') {
      await seedDb.query(
        `INSERT INTO user_profiles.pharmacists (pharmacist_id, user_id, first_name, last_name, license_number)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT DO NOTHING`,
        [
          randomUUID(),
          userId,
          `Pharm-${tag}`,
          'User',
          `PH4-${tag}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        ],
      );
    } else if (role === 'doctor') {
      await seedDb.query(
        `INSERT INTO user_profiles.doctors (doctor_id, user_id, first_name, last_name, license_number)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT DO NOTHING`,
        [
          randomUUID(),
          userId,
          `Doc-${tag}`,
          'User',
          `DR4-${tag}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        ],
      );
    } else if (role === 'patient') {
      await seedDb.query(
        `INSERT INTO user_profiles.patients (patient_id, user_id, is_self, first_name, last_name, date_of_birth, gender)
         VALUES ($1, $2, true, $3, $4, '1992-05-10', 'female')
         ON CONFLICT DO NOTHING`,
        [randomUUID(), userId, `Pat-${tag}`, 'User'],
      );
    }
    const login = await request(server)
      .post('/auth/login')
      .send({ email, password: PASS });
    if (login.status !== 200 && login.status !== 201) {
      throw new Error(`login failed for ${email}: ${JSON.stringify(login.body)}`);
    }
    return {
      userId,
      token: (login.body as { access_token: string }).access_token,
    };
  }

  async function createSlot(providerId: string, daysAhead: number) {
    const start = new Date(Date.now() + daysAhead * 86_400_000);
    start.setMinutes(0, 0, 0);
    const end = new Date(start.getTime() + 30 * 60_000);
    const rows = await seedDb.query(
      `INSERT INTO care_matching.provider_availability_slots
         (provider_user_id, starts_at, ends_at, status, capacity_total)
       VALUES ($1, $2, $3, 'AVAILABLE', 1)
       RETURNING slot_id, starts_at, ends_at`,
      [providerId, start.toISOString(), end.toISOString()],
    );
    return rows[0] as { slot_id: string; starts_at: string; ends_at: string };
  }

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
    server = app.getHttpServer() as Server;
    db = moduleRef.get(DataSource);

    const seedUser = process.env.DB_SEED_USERNAME || process.env.DB_USERNAME;
    if (seedUser && seedUser !== process.env.DB_USERNAME) {
      seedDb = new DataSource({
        type: 'postgres',
        host: process.env.DB_HOST || '127.0.0.1',
        port: Number(process.env.DB_PORT || 5432),
        username: seedUser,
        password: process.env.DB_SEED_PASSWORD ?? process.env.DB_PASSWORD ?? '',
        database: process.env.DB_NAME || 'yara_care_test',
      });
      await seedDb.initialize();
      ownsSeedDb = true;
    } else {
      seedDb = db;
    }

    const superReviewer = await ensureSuperAdminReviewer(app, seedDb);
    superAdminToken = superReviewer.token;
    superAdminId = superReviewer.userId;

    const ph = await createTestUser('pharmacist', 'p4-ph1');
    pharmId = ph.userId;
    pharmToken = ph.token;
    await verifyProviderCanonically(app, seedDb, {
      userId: pharmId,
      token: pharmToken,
      providerType: 'pharmacist',
      firstName: 'نرگس',
      lastName: 'داروساز',
      licenseNumber: `PH4-ONE-${Date.now().toString(36)}`,
    });

    const pat = await createTestUser('patient', 'p4-pat1');
    patientId = pat.userId;
    patientToken = pat.token;

    const pat2 = await createTestUser('patient', 'p4-pat2');
    patient2Id = pat2.userId;
    patient2Token = pat2.token;

    // Operational profile: accepting requests, Tehran timezone.
    await request(server)
      .put('/care-matching/provider/profile')
      .set('Authorization', `Bearer ${pharmToken}`)
      .send({
        timezone: 'Asia/Tehran',
        accepting_requests: true,
        allowed_service_type_keys: ['text_consultation'],
      });
  }, 180000);

  afterAll(async () => {
    if (ownsSeedDb) await seedDb.destroy();
    await app.close();
  }, 60000);

  it('RLS environment is the restricted runtime role', () => {
    expect(RLS_RESTRICTED_ENV).toBe(true);
  });

  it('booking schema tables exist with FORCE RLS', async () => {
    const rows = await seedDb.query(
      `SELECT count(*)::int AS n FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'booking' AND c.relkind = 'r'
         AND c.relrowsecurity = true AND c.relforcerowsecurity = true`,
    );
    expect(rows[0].n).toBe(14);
  });

  it('seeded policies are NOT in force (awaiting_product_approval)', async () => {
    const rows = await seedDb.query(
      `SELECT version, active, approval_status FROM booking.cancellation_policies
       UNION ALL SELECT version, active, approval_status FROM booking.pro_benefit_policies
       UNION ALL SELECT version, active, approval_status FROM booking.payout_policies`,
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.active).toBe(false);
      expect(r.approval_status).toBe('awaiting_product_approval');
    }
  });

  it('patient can create a HELD booking with an immutable pricing snapshot', async () => {
    const slot = await createSlot(pharmId, 2);
    const res = await request(server)
      .post('/booking/holds')
      .set('Authorization', `Bearer ${patientToken}`)
      .set('Idempotency-Key', `p4-hold-${randomUUID()}`)
      .send({
        provider_user_id: pharmId,
        slot_id: slot.slot_id,
        service_type_key: 'text_consultation',
      });
    expect([200, 201]).toContain(res.status);
    const body = res.body as {
      booking_id: string;
      status: string;
      pricing_snapshot: Record<string, unknown>;
      hold_expires_at: string;
    };
    expect(body.status).toBe('HELD');
    expect(body.pricing_snapshot).toBeTruthy();
    expect(body.pricing_snapshot.final_amount_minor).toBeGreaterThan(0);
    expect(body.hold_expires_at).toBeTruthy();

    // Slot capacity is consumed.
    const slotRows = await seedDb.query(
      `SELECT capacity_reserved, capacity_total, status
       FROM care_matching.provider_availability_slots WHERE slot_id = $1`,
      [slot.slot_id],
    );
    expect(Number(slotRows[0].capacity_reserved)).toBe(1);
    expect(slotRows[0].status).toBe('HELD');
  });

  it('idempotent hold replay returns the same booking', async () => {
    const slot = await createSlot(pharmId, 3);
    const key = `p4-hold-replay-${randomUUID()}`;
    const first = await request(server)
      .post('/booking/holds')
      .set('Authorization', `Bearer ${patientToken}`)
      .set('Idempotency-Key', key)
      .send({
        provider_user_id: pharmId,
        slot_id: slot.slot_id,
        service_type_key: 'text_consultation',
      });
    expect([200, 201]).toContain(first.status);
    const second = await request(server)
      .post('/booking/holds')
      .set('Authorization', `Bearer ${patientToken}`)
      .set('Idempotency-Key', key)
      .send({
        provider_user_id: pharmId,
        slot_id: slot.slot_id,
        service_type_key: 'text_consultation',
      });
    expect([200, 201]).toContain(second.status);
    expect(second.body.booking_id).toBe(first.body.booking_id);
  });

  it('double-booking prevention: second patient cannot hold a full slot', async () => {
    const slot = await createSlot(pharmId, 4);
    const first = await request(server)
      .post('/booking/holds')
      .set('Authorization', `Bearer ${patientToken}`)
      .set('Idempotency-Key', `p4-dbl-1-${randomUUID()}`)
      .send({
        provider_user_id: pharmId,
        slot_id: slot.slot_id,
        service_type_key: 'text_consultation',
      });
    expect([200, 201]).toContain(first.status);

    const second = await request(server)
      .post('/booking/holds')
      .set('Authorization', `Bearer ${patient2Token}`)
      .set('Idempotency-Key', `p4-dbl-2-${randomUUID()}`)
      .send({
        provider_user_id: pharmId,
        slot_id: slot.slot_id,
        service_type_key: 'text_consultation',
      });
    expect(second.status).toBe(409);
    expect(JSON.stringify(second.body)).toMatch(/SLOT_NOT_AVAILABLE|SLOT_CAPACITY_EXCEEDED/);
  });

  it('patient can cancel a HELD booking and capacity is released', async () => {
    const slot = await createSlot(pharmId, 5);
    const hold = await request(server)
      .post('/booking/holds')
      .set('Authorization', `Bearer ${patientToken}`)
      .set('Idempotency-Key', `p4-cancel-${randomUUID()}`)
      .send({
        provider_user_id: pharmId,
        slot_id: slot.slot_id,
        service_type_key: 'text_consultation',
      });
    expect([200, 201]).toContain(hold.status);
    const bookingId = hold.body.booking_id as string;

    const cancel = await request(server)
      .post(`/booking/${bookingId}/cancel`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ reason: 'تغییر برنامه' });
    expect([200, 201]).toContain(cancel.status);
    expect(cancel.body.status).toBe('CANCELLED');

    const slotRows = await seedDb.query(
      `SELECT capacity_reserved, status
       FROM care_matching.provider_availability_slots WHERE slot_id = $1`,
      [slot.slot_id],
    );
    expect(Number(slotRows[0].capacity_reserved)).toBe(0);
    expect(slotRows[0].status).toBe('AVAILABLE');
  });

  it('cross-patient access is denied', async () => {
    const slot = await createSlot(pharmId, 6);
    const hold = await request(server)
      .post('/booking/holds')
      .set('Authorization', `Bearer ${patientToken}`)
      .set('Idempotency-Key', `p4-xpat-${randomUUID()}`)
      .send({
        provider_user_id: pharmId,
        slot_id: slot.slot_id,
        service_type_key: 'text_consultation',
      });
    expect([200, 201]).toContain(hold.status);
    const bookingId = hold.body.booking_id as string;

    const get = await request(server)
      .get(`/booking/${bookingId}`)
      .set('Authorization', `Bearer ${patient2Token}`);
    expect(get.status).toBe(403);
  });

  it('payment initiation is fail-closed without a configured PSP', async () => {
    const slot = await createSlot(pharmId, 7);
    const hold = await request(server)
      .post('/booking/holds')
      .set('Authorization', `Bearer ${patientToken}`)
      .set('Idempotency-Key', `p4-pay-${randomUUID()}`)
      .send({
        provider_user_id: pharmId,
        slot_id: slot.slot_id,
        service_type_key: 'text_consultation',
      });
    expect([200, 201]).toContain(hold.status);
    const bookingId = hold.body.booking_id as string;

    const pay = await request(server)
      .post(`/booking/${bookingId}/payment/initiate`)
      .set('Authorization', `Bearer ${patientToken}`)
      .set('Idempotency-Key', `p4-pay-init-${randomUUID()}`)
      .send({});
    expect(pay.status).toBe(409);
    expect(JSON.stringify(pay.body)).toMatch(/PAYMENT_GATEWAY_NOT_CONFIGURED/);

    // Fail-closed: no intent row is created when the gateway is unconfigured
    // (transaction rolls back — no fake money movement).
    const rows = await seedDb.query(
      `SELECT status FROM booking.payment_intents WHERE booking_id = $1`,
      [bookingId],
    );
    expect(rows.length).toBe(0);
  });

  it('attendance events can be recorded (no-show/delay hooks)', async () => {
    const slot = await createSlot(pharmId, 8);
    const hold = await request(server)
      .post('/booking/holds')
      .set('Authorization', `Bearer ${patientToken}`)
      .set('Idempotency-Key', `p4-att-${randomUUID()}`)
      .send({
        provider_user_id: pharmId,
        slot_id: slot.slot_id,
        service_type_key: 'text_consultation',
      });
    expect([200, 201]).toContain(hold.status);
    const bookingId = hold.body.booking_id as string;

    const att = await request(server)
      .post(`/booking/${bookingId}/attendance`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ event_type: 'PATIENT_DELAYED', note: 'در راه هستم' });
    expect([200, 201]).toContain(att.status);
    expect(att.body.attendance_id).toBeTruthy();
  });

  it('ops endpoints require booking.operations.read', async () => {
    const denied = await request(server)
      .get('/booking/ops/bookings')
      .set('Authorization', `Bearer ${patientToken}`);
    expect([401, 403]).toContain(denied.status);

    const allowed = await request(server)
      .get('/booking/ops/bookings')
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect([200, 201]).toContain(allowed.status);
    expect(allowed.body).toHaveProperty('items');
    expect(allowed.body).toHaveProperty('total');
  });

  it('expired holds are swept to EXPIRED with capacity released', async () => {
    const slot = await createSlot(pharmId, 9);
    const hold = await request(server)
      .post('/booking/holds')
      .set('Authorization', `Bearer ${patientToken}`)
      .set('Idempotency-Key', `p4-exp-${randomUUID()}`)
      .send({
        provider_user_id: pharmId,
        slot_id: slot.slot_id,
        service_type_key: 'text_consultation',
      });
    expect([200, 201]).toContain(hold.status);
    const bookingId = hold.body.booking_id as string;

    // Force expiry.
    await seedDb.query(
      `UPDATE booking.bookings SET hold_expires_at = now() - interval '1 minute'
       WHERE booking_id = $1`,
      [bookingId],
    );

    const sweep = await request(server)
      .post('/booking/ops/bookings/expire-holds')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({});
    expect([200, 201]).toContain(sweep.status);
    expect(sweep.body.expired).toBeGreaterThanOrEqual(1);

    const rows = await seedDb.query(
      `SELECT status FROM booking.bookings WHERE booking_id = $1`,
      [bookingId],
    );
    expect(rows[0].status).toBe('EXPIRED');
  });

  it('capacity trigger backstop rejects over-capacity reservation inserts', async () => {
    const slot = await createSlot(pharmId, 10);
    // First reservation fills capacity 1.
    await seedDb.query(
      `INSERT INTO care_matching.slot_reservations
         (slot_id, reserved_for_user_id, status, expires_at)
       VALUES ($1, $2, 'HELD', now() + interval '10 minutes')`,
      [slot.slot_id, patientId],
    );
    // Second insert must fail at the DB level.
    let failed = false;
    try {
      await seedDb.query(
        `INSERT INTO care_matching.slot_reservations
           (slot_id, reserved_for_user_id, status, expires_at)
         VALUES ($1, $2, 'HELD', now() + interval '10 minutes')`,
        [slot.slot_id, patient2Id],
      );
    } catch {
      failed = true;
    }
    expect(failed).toBe(true);
  });

  it('reschedule is rejected for HELD bookings (CONFIRMED only)', async () => {
    const slot1 = await createSlot(pharmId, 11);
    const slot2 = await createSlot(pharmId, 12);
    const hold = await request(server)
      .post('/booking/holds')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        provider_user_id: pharmId,
        slot_id: slot1.slot_id,
        service_type_key: 'text_consultation',
        idempotency_key: `resched-${Date.now()}`,
      });
    expect(hold.status).toBe(201);
    const bookingId = hold.body.booking_id;

    // HELD -> RESCHEDULED is not a valid transition (only CONFIRMED -> RESCHEDULED).
    const resched = await request(server)
      .post(`/booking/${bookingId}/reschedule`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ new_slot_id: slot2.slot_id });
    expect(resched.status).toBe(409);
    expect(resched.body.message).toContain('INVALID_BOOKING_TRANSITION');
  });

  it('booking with ineligible provider is rejected', async () => {
    const slot = await createSlot(patientId, 13); // patient as provider (ineligible)
    const res = await request(server)
      .post('/booking/holds')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        provider_user_id: patientId,
        slot_id: slot.slot_id,
        service_type_key: 'text_consultation',
        idempotency_key: `inelig-${Date.now()}`,
      });
    // Patient is not an eligible provider, so this must fail.
    expect([403, 409]).toContain(res.status);
  });
});
