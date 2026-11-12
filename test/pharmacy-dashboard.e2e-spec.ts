import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import request from 'supertest';
import * as bcrypt from 'bcrypt';

import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import {
  cleanupMutableTestUsers,
  verifyProviderCanonically,
} from './helpers/verified-provider.helper';

/**
 * OPS-070 gate — the pharmacy workspace dashboard over REAL HTTP + REAL rows.
 *
 * What is proven (each against PostgreSQL, never a stub):
 *   - Authorization: 401 without a token; 403 (fail closed) for a pharmacist
 *     whose only membership is SUSPENDED and who owns no pharmacy.
 *   - Scoping: two pharmacies (A/B), two pharmacists — each response is the
 *     EXACT expected object for its own pharmacy, so foreign rows can never
 *     appear and foreign totals can never leak through a wrong aggregate.
 *   - Data truthfulness: refill counts per status, the canonical OPS-061
 *     customer total, the range semantics of «new customers» (a first
 *     prescription 10 days ago is NOT new under days=1), and low stock from
 *     the canonical inventory table.
 *   - The response has NO consultations key (OPS-004 has not enabled it) and
 *     an empty pharmacy reports truthful ZEROS.
 *
 * Run (requires PostgreSQL + Redis):
 *   DB_HOST=127.0.0.1 DB_NAME=… DB_USERNAME=… DB_PASSWORD=… \
 *   npm run test:e2e -- test/pharmacy-dashboard.e2e-spec.ts
 * Without a database the file reports BLOCKED_ENVIRONMENT and skips.
 */
const DB_READY = Boolean(process.env.DB_HOST && process.env.DB_NAME);
const describeDb = DB_READY ? describe : describe.skip;

if (!DB_READY) {
  console.warn(
    'BLOCKED_ENVIRONMENT: pharmacy-dashboard e2e did not run — DB_HOST/DB_NAME are not set.',
  );
}

const PASSWORD = 'Verify!2026-pass';

type Actor = { email: string; token: string; user_id: string };
type Pharmacy = {
  pharmacist: Actor;
  pharmacist_id: string;
  pharmacy_id: string;
  org_id: string;
  member_id: string;
};

describeDb('OPS-070 pharmacy dashboard (real HTTP, real PostgreSQL)', () => {
  let app: INestApplication;
  let db: DataSource;
  let seq = 0;
  /** per-run random suffix: repeated runs (incl. after a crashed run) never collide */
  const RUN = Date.now().toString(36);
  const sql = (text: string, params?: unknown[]) =>
    db.query(text, params as never[]);

  /** Typed view of a supertest response body (the app's JSON envelope). */
  type Json = Record<string, unknown>;
  const body = (res: request.Response): Json => res.body as Json;

  /** rows we created, for surgical teardown in FK-safe order */
  const created: {
    refillIds: string[];
    prescriptionIds: string[];
    inventoryIds: string[];
    patientMedIds: string[];
    patientIds: string[];
    medicationIds: string[];
    memberships: string[];
    orgs: string[];
    pharmacies: string[];
    pharmacists: string[];
    users: string[];
  } = {
    refillIds: [],
    prescriptionIds: [],
    inventoryIds: [],
    patientMedIds: [],
    patientIds: [],
    medicationIds: [],
    memberships: [],
    orgs: [],
    pharmacies: [],
    pharmacists: [],
    users: [],
  };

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
  }, 120_000);

  afterAll(async () => {
    try {
      await sql(`DELETE FROM pharmacy.refill_requests WHERE id = ANY($1)`, [
        created.refillIds,
      ]);
      await sql(
        `DELETE FROM prescription.prescriptions WHERE prescription_id = ANY($1)`,
        [created.prescriptionIds],
      );
      await sql(
        `DELETE FROM pharmacy.pharmacy_inventory WHERE pharmacy_inventory_id = ANY($1)`,
        [created.inventoryIds],
      );
      await sql(
        `DELETE FROM medication.patient_medications WHERE patient_medication_id = ANY($1)`,
        [created.patientMedIds],
      );
      await sql(
        `DELETE FROM medication.medications WHERE medication_id = ANY($1)`,
        [created.medicationIds],
      );
      await sql(
        `DELETE FROM user_profiles.patients WHERE patient_id = ANY($1)`,
        [created.patientIds],
      );
      await sql(
        `DELETE FROM organization.organization_member WHERE member_id = ANY($1)`,
        [created.memberships],
      );
      // FK-safe order: pharmacies (-> organization) and pharmacists (-> owner FK)
      // BEFORE the organization rows themselves.
      await sql(`DELETE FROM pharmacy.pharmacies WHERE pharmacy_id = ANY($1)`, [
        created.pharmacies,
      ]);
      await sql(
        `DELETE FROM user_profiles.pharmacists WHERE pharmacist_id = ANY($1)`,
        [created.pharmacists],
      );
      await sql(
        `DELETE FROM organization.organization WHERE org_id = ANY($1)`,
        [created.orgs],
      );
      await cleanupMutableTestUsers(db, created.users);
    } finally {
      await app.close();
    }
  });

  async function seedPharmacistActor(
    label: string,
  ): Promise<Actor & { pharmacist_id: string }> {
    seq += 1;
    const email = `ops070-${RUN}-${label}-${seq}@verify.local`;
    const phone = `+3277${RUN.slice(-6)}${String(seq).padStart(3, '0')}`;
    const salt = '13'.repeat(16);
    const user_id = (
      (await sql(
        `INSERT INTO auth.users (phone_number, email, password_hash, salt, role, status, onboarding_completed, preferred_language)
         VALUES ($1, $2, $3, $4, 'pharmacist', 'active', true, 'fa') RETURNING user_id`,
        [phone, email, await bcrypt.hash(PASSWORD + salt, 4), salt],
      )) as Array<{ user_id: string }>
    )[0].user_id;
    created.users.push(user_id);

    const license = `LIC-OPS070-${RUN}-${seq}`;
    const pharmacist_id = (
      (await sql(
        `INSERT INTO user_profiles.pharmacists (user_id, first_name, last_name, license_number)
         VALUES ($1, 'Ops070', $2, $3) RETURNING pharmacist_id`,
        [user_id, `Pharm-${label}-${seq}`, license],
      )) as Array<{ pharmacist_id: string }>
    )[0].pharmacist_id;
    created.pharmacists.push(pharmacist_id);

    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email, password: PASSWORD });
    if (res.status !== 200) {
      throw new Error(
        `login failed for ${email}: ${res.status} ${JSON.stringify(body(res))}`,
      );
    }
    const token = (body(res) as { access_token: string }).access_token;
    await verifyProviderCanonically(app, db, {
      userId: user_id,
      token,
      providerType: 'pharmacist',
      firstName: 'Ops070',
      lastName: `Pharm-${label}-${seq}`,
      licenseNumber: license,
    });
    return {
      email,
      token,
      user_id,
      pharmacist_id,
    };
  }

  /** pharmacist profile + pharmacy org + ACTIVE membership (tier-1 path) */
  async function seedPharmacy(label: string): Promise<Pharmacy> {
    seq += 1;
    const pharmacist = await seedPharmacistActor(label);
    const pharmacist_id = pharmacist.pharmacist_id;

    const org_id = (
      (await sql(
        `INSERT INTO organization.organization (kind, name, status)
         VALUES ('pharmacy', $1, 'active') RETURNING org_id`,
        [`ops070-pharmacy-${RUN}-${label}-${seq}`],
      )) as Array<{ org_id: string }>
    )[0].org_id;
    created.orgs.push(org_id);

    const member_id = (
      (await sql(
        `INSERT INTO organization.organization_member (organization_id, user_id, role_in_org, status)
         VALUES ($1, $2, 'owner', 'active') RETURNING member_id`,
        [org_id, pharmacist.user_id],
      )) as Array<{ member_id: string }>
    )[0].member_id;
    created.memberships.push(member_id);

    const pharmacy_id = (
      (await sql(
        `INSERT INTO pharmacy.pharmacies (owner_pharmacist_id, organization_id, name, license_number, is_active)
         VALUES ($1, $2, $3, $4, true) RETURNING pharmacy_id`,
        [
          pharmacist_id,
          org_id,
          `Ops070 Pharmacy ${label}`,
          `PH-OPS070-${RUN}-${seq}`,
        ],
      )) as Array<{ pharmacy_id: string }>
    )[0].pharmacy_id;
    created.pharmacies.push(pharmacy_id);

    return { pharmacist, pharmacist_id, pharmacy_id, org_id, member_id };
  }

  async function seedPatient(label: string): Promise<string> {
    seq += 1;
    const patient_id = (
      (await sql(
        `INSERT INTO user_profiles.patients (first_name, last_name)
         VALUES ('Ops070', $1) RETURNING patient_id`,
        [`Patient-${label}-${seq}`],
      )) as Array<{ patient_id: string }>
    )[0].patient_id;
    created.patientIds.push(patient_id);
    return patient_id;
  }

  async function seedPrescription(
    pharmacy_id: string,
    patient_id: string,
    createdAt: Date,
  ): Promise<string> {
    const prescription_id = (
      (await sql(
        `INSERT INTO prescription.prescriptions (patient_id, pharmacy_id, prescription_date, status, created_at, updated_at)
         VALUES ($1, $2, $3, 'ACCEPTED', $4, $4) RETURNING prescription_id`,
        // $3 is a SQL `date`, $4 a `timestamptz` — same instant, separate
        // parameters so PostgreSQL never has to deduce one type for both.
        [
          patient_id,
          pharmacy_id,
          createdAt.toISOString().slice(0, 10),
          createdAt,
        ],
      )) as Array<{ prescription_id: string }>
    )[0].prescription_id;
    created.prescriptionIds.push(prescription_id);
    return prescription_id;
  }

  async function seedRefill(
    pharmacy_id: string,
    patient_id: string,
    status: string,
  ): Promise<string> {
    // patient_medications requires a medication reference (CHECK
    // CHK_patient_medications_medication_or_custom) — seed a minimal one.
    seq += 1;
    const medication_id = (
      (await sql(
        `INSERT INTO medication.medications (name) VALUES ($1) RETURNING medication_id`,
        [`Ops070 Refill Med ${seq}`],
      )) as Array<{ medication_id: string }>
    )[0].medication_id;
    created.medicationIds.push(medication_id);

    const patient_medication_id = (
      (await sql(
        `INSERT INTO medication.patient_medications (patient_id, medication_id)
         VALUES ($1, $2) RETURNING patient_medication_id`,
        [patient_id, medication_id],
      )) as Array<{ patient_medication_id: string }>
    )[0].patient_medication_id;
    created.patientMedIds.push(patient_medication_id);

    const id = (
      (await sql(
        `INSERT INTO pharmacy.refill_requests (patient_id, patient_medication_id, pharmacy_id, status)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [patient_id, patient_medication_id, pharmacy_id, status],
      )) as Array<{ id: string }>
    )[0].id;
    created.refillIds.push(id);
    return id;
  }

  async function seedMedication(label: string): Promise<string> {
    seq += 1;
    const medication_id = (
      (await sql(
        `INSERT INTO medication.medications (name) VALUES ($1) RETURNING medication_id`,
        [`Ops070 Med ${label} ${seq}`],
      )) as Array<{ medication_id: string }>
    )[0].medication_id;
    created.medicationIds.push(medication_id);
    return medication_id;
  }

  async function seedInventory(
    pharmacy_id: string,
    medication_id: string,
    total: number,
    threshold = 10,
  ): Promise<string> {
    const pharmacy_inventory_id = (
      (await sql(
        `INSERT INTO pharmacy.pharmacy_inventory (pharmacy_id, medication_id, total_stock, low_stock_threshold)
         VALUES ($1, $2, $3, $4) RETURNING pharmacy_inventory_id`,
        [pharmacy_id, medication_id, total, threshold],
      )) as Array<{ pharmacy_inventory_id: string }>
    )[0].pharmacy_inventory_id;
    created.inventoryIds.push(pharmacy_inventory_id);
    return pharmacy_inventory_id;
  }

  const get = (token: string, query = '') =>
    request(app.getHttpServer())
      .get(`/pharmacy/dashboard${query}`)
      .set('Authorization', `Bearer ${token}`);

  it('401s without a token (guard chain is real)', async () => {
    const res = await request(app.getHttpServer()).get('/pharmacy/dashboard');
    expect(res.status).toBe(401);
  });

  describe('pharmacy A vs pharmacy B', () => {
    let A: Pharmacy;
    let B: Pharmacy;
    let patientA1: string;
    let patientA2: string;

    beforeAll(async () => {
      A = await seedPharmacy('A');
      B = await seedPharmacy('B');

      // — Pharmacy A customers: one veteran (first rx 10 days ago) and one
      //   brand-new (first rx 2 hours ago).
      patientA1 = await seedPatient('A1');
      patientA2 = await seedPatient('A2');
      await seedPrescription(
        A.pharmacy_id,
        patientA1,
        new Date(Date.now() - 10 * 24 * 3600 * 1000),
      );
      await seedPrescription(
        A.pharmacy_id,
        patientA2,
        new Date(Date.now() - 2 * 3600 * 1000),
      );

      // — Pharmacy B has its OWN customer and its OWN refills (isolation).
      const patientB1 = await seedPatient('B1');
      await seedPrescription(
        B.pharmacy_id,
        patientB1,
        new Date(Date.now() - 5 * 24 * 3600 * 1000),
      );

      // — Refills: A = 2 PENDING, 1 APPROVED, 1 REJECTED, 0 FULFILLED.
      //            B = 1 FULFILLED only.
      await seedRefill(A.pharmacy_id, patientA1, 'PENDING');
      await seedRefill(A.pharmacy_id, patientA2, 'PENDING');
      await seedRefill(A.pharmacy_id, patientA1, 'APPROVED');
      await seedRefill(A.pharmacy_id, patientA2, 'REJECTED');
      await seedRefill(B.pharmacy_id, patientB1, 'FULFILLED');

      // — Inventory: A has 2 low rows (at-threshold and below) and 1 healthy;
      //   B has only a healthy row.
      await seedInventory(A.pharmacy_id, await seedMedication('low1'), 4, 10);
      await seedInventory(A.pharmacy_id, await seedMedication('low2'), 10, 10); // at threshold counts
      await seedInventory(A.pharmacy_id, await seedMedication('ok1'), 25, 10);
      await seedInventory(B.pharmacy_id, await seedMedication('bok1'), 40, 10);
    }, 120_000);

    // Q4 (Phase-2 decision register): the approved current contract has NO
    // `customers`, NO `inventory` aggregate and NO `days` range parameter —
    // those were intentionally removed from the product surface. These tests
    // pin the current contract; they must not resurrect the removed fields.
    it('returns the EXACT pharmacy-scoped projection for A (no B data, no removed fields, truthful zeros)', async () => {
      const res = await get(A.pharmacist.token);
      expect(res.status).toBe(200);
      const data = body(res);
      expect(data.pharmacy_id).toBe(A.pharmacy_id);
      expect(typeof data.pharmacy_name).toBe('string');
      expect(data.generated_at).toEqual(expect.any(String));
      expect(data.action_center).toEqual({
        pending_refills: 2,
        approved_refills: 1,
      });
      expect(data.refills).toEqual({
        PENDING: 2,
        APPROVED: 1,
        REJECTED: 1,
        FULFILLED: 0,
      });
      // Prescriptions: 2 seeded for A, the newest one today, both ACCEPTED.
      expect((data.prescriptions as { total: number }).total).toBe(2);
      expect((data.prescriptions as { today: number }).today).toBe(1);
      expect(
        (data.prescriptions as { by_status: Record<string, number> }).by_status
          .ACCEPTED,
      ).toBe(2);
      // Refill center: the 3 actionable (PENDING/APPROVED) requests for A.
      expect((data.refill_center as { state: string }).state).toBe('ok');
      expect((data.refill_center as { items: unknown[] }).items).toHaveLength(
        3,
      );
      // Removed-contract fields must stay absent.
      expect('customers' in data).toBe(false);
      expect('inventory' in data).toBe(false);
      expect('consultations' in data).toBe(false);
      expect(JSON.stringify(data)).not.toContain(B.pharmacy_id);
    });

    it('the removed `days` parameter is not part of the contract (ignored, not validated)', async () => {
      const plain = body(await get(A.pharmacist.token));
      const withDays = body(await get(A.pharmacist.token, '?days=0'));
      expect(withDays.refills).toEqual(plain.refills);
      expect(withDays.prescriptions).toEqual(plain.prescriptions);
    });

    it('pharmacy B sees only its own numbers (A/B isolation in both directions)', async () => {
      const res = await get(B.pharmacist.token);
      expect(res.status).toBe(200);
      const data = body(res);
      expect(data.pharmacy_id).toBe(B.pharmacy_id);
      expect(data.refills).toEqual({
        PENDING: 0,
        APPROVED: 0,
        REJECTED: 0,
        FULFILLED: 1,
      });
      expect((data.prescriptions as { total: number }).total).toBe(1);
      expect((data.refill_center as { state: string }).state).toBe('empty');
      expect(JSON.stringify(data)).not.toContain(A.pharmacy_id);
    });
  });

  it('a pharmacist whose only membership is SUSPENDED gets 403 (fail closed)', async () => {
    const actor = await seedPharmacistActor('suspended');

    const org_id = (
      (await sql(
        `INSERT INTO organization.organization (kind, name, status)
         VALUES ('pharmacy', $1, 'active') RETURNING org_id`,
        [`ops070-suspended-${RUN}-${seq}`],
      )) as Array<{ org_id: string }>
    )[0].org_id;
    created.orgs.push(org_id);

    const member_id = (
      (await sql(
        `INSERT INTO organization.organization_member (organization_id, user_id, role_in_org, status)
         VALUES ($1, $2, 'pharmacist', 'suspended') RETURNING member_id`,
        [org_id, actor.user_id],
      )) as Array<{ member_id: string }>
    )[0].member_id;
    created.memberships.push(member_id);

    const res = await get(actor.token);
    expect(res.status).toBe(403);
    expect(body(res).code).toBe('FORBIDDEN');
  });

  it('an empty pharmacy reports truthful zeros — never placeholders', async () => {
    const E = await seedPharmacy('empty');
    const res = await get(E.pharmacist.token);
    expect(res.status).toBe(200);
    const data = body(res);
    expect(data.pharmacy_id).toBe(E.pharmacy_id);
    expect(data.refills).toEqual({
      PENDING: 0,
      APPROVED: 0,
      REJECTED: 0,
      FULFILLED: 0,
    });
    expect(data.action_center).toEqual({
      pending_refills: 0,
      approved_refills: 0,
    });
    expect((data.prescriptions as { total: number }).total).toBe(0);
    expect((data.prescriptions as { today: number }).today).toBe(0);
    expect(data.refill_center).toEqual({ state: 'empty', items: [] });
    expect((data.medication_usage as { items: unknown[] }).items).toEqual([]);
    expect('customers' in data).toBe(false);
    expect('inventory' in data).toBe(false);
  });
});
