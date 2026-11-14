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

const PASS = 'Phase3!Test-2026';
const SALT = '36'.repeat(16);

const RLS_RESTRICTED_ENV =
  process.env.RUN_RLS_RESTRICTED_E2E === '1' &&
  process.env.DB_HOST === '127.0.0.1' &&
  process.env.DB_USERNAME === 'yara_runtime';

interface CareRequestResponse {
  care_request: {
    care_request_id: string;
    status: string;
    guided_routing_summary?: unknown;
  };
  safety_assessment: {
    routing_path: string;
    matching_permitted: boolean;
    safety_disposition: string;
  };
  latest_offer: {
    offer_id: string;
    allocation_mode: string;
    status: string;
    provider_type: string;
  } | null;
  shortlist: Array<Record<string, unknown>>;
  assignment?: {
    assignment_id: string;
    status: string;
    pre_connection_checks?: Record<string, unknown>;
    pre_connection_verified_at?: string | null;
  };
}

describe('Phase 3 Safety Layer & Care Matching Engine (Real PG + yara_runtime RLS e2e)', () => {
  let app: INestApplication;
  let server: Server;
  let db: DataSource;
  let seedDb: DataSource;
  let ownsSeedDb = false;

  let authorAdminToken = '';
  let publisherAdminToken = '';
  let superAdminToken = '';
  let superAdminId = '';
  let pharm1Token = '';
  let pharm1Id = '';
  let pharm1AppId = '';
  let pharm2Token = '';
  let pharm2Id = '';
  let pharm2AppId = '';
  let doc1Token = '';
  let doc1Id = '';
  let patient1Token = '';
  let patient1Id = '';
  let patient2Token = '';
  let patient2Id = '';

  async function createTestUser(role: string, tag: string) {
    const userId = randomUUID();
    const email = `p3-${tag}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}@test.local`;
    const phone = `+9893${Math.floor(10000000 + Math.random() * 89999999)}`;
    const passwordHash = await bcrypt.hash(PASS + SALT, 4);
    await seedDb.query(
      `INSERT INTO auth.users (user_id, phone_number, email, password_hash, salt, role, status, onboarding_completed, preferred_language)
       VALUES ($1, $2, $3, $4, $5, $6, 'active', true, 'fa')`,
      [userId, phone, email, passwordHash, SALT, role],
    );
    if (role === 'patient' || role === 'caregiver') {
      await seedDb.query(
        `INSERT INTO user_profiles.patients (patient_id, user_id, is_self, first_name, last_name, date_of_birth, gender)
         VALUES ($1, $2, true, $3, $4, '1992-05-10', 'female')
         ON CONFLICT DO NOTHING`,
        [randomUUID(), userId, `Pat-${tag}`, 'User'],
      );
    } else if (role === 'pharmacist') {
      await seedDb.query(
        `INSERT INTO user_profiles.pharmacists (pharmacist_id, user_id, first_name, last_name, license_number)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT DO NOTHING`,
        [
          randomUUID(),
          userId,
          `Pharm-${tag}`,
          'User',
          `PH3-${tag}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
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
          `DR3-${tag}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        ],
      );
    }

    const login = await request(server)
      .post('/auth/login')
      .send({ email, password: PASS });
    if (login.status !== 200) {
      throw new Error(
        `Login failed for ${role} (${login.status}): ${JSON.stringify(login.body)}`,
      );
    }
    return {
      userId,
      token: (login.body as { access_token: string }).access_token,
    };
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

    // Deactivate any prior test-run Phase 3 providers so candidate ranking is 100% deterministic to this run
    await seedDb.query(
      `UPDATE care_matching.provider_operational_profiles
       SET accepting_requests = false
       WHERE user_id IN (SELECT user_id FROM auth.users WHERE email LIKE 'p3-%@test.local')`,
    );

    const a1 = await createTestUser('admin', 'p3-author');
    authorAdminToken = a1.token;
    const a2 = await createTestUser('admin', 'p3-publisher');
    publisherAdminToken = a2.token;

    const ph1 = await createTestUser('pharmacist', 'p3-ph1');
    pharm1Id = ph1.userId;
    pharm1Token = ph1.token;
    const ph1Ver = await verifyProviderCanonically(app, seedDb, {
      userId: pharm1Id,
      token: pharm1Token,
      providerType: 'pharmacist',
      firstName: 'نرگس',
      lastName: 'داروساز',
      licenseNumber: `PH3-ONE-${Date.now().toString(36)}`,
    });
    pharm1AppId = ph1Ver.applicationId;

    const ph2 = await createTestUser('pharmacist', 'p3-ph2');
    pharm2Id = ph2.userId;
    pharm2Token = ph2.token;
    const ph2Ver = await verifyProviderCanonically(app, seedDb, {
      userId: pharm2Id,
      token: pharm2Token,
      providerType: 'pharmacist',
      firstName: 'سهراب',
      lastName: 'داروساز',
      licenseNumber: `PH3-TWO-${Date.now().toString(36)}`,
    });
    pharm2AppId = ph2Ver.applicationId;

    const d1 = await createTestUser('doctor', 'p3-doc1');
    doc1Id = d1.userId;
    doc1Token = d1.token;
    await verifyProviderCanonically(app, seedDb, {
      userId: doc1Id,
      token: doc1Token,
      providerType: 'doctor',
      firstName: 'آرش',
      lastName: 'پزشک',
      licenseNumber: `DR3-ONE-${Date.now().toString(36)}`,
    });

    const pat1 = await createTestUser('patient', 'p3-pat1');
    patient1Token = pat1.token;
    patient1Id = pat1.userId;

    const pat2 = await createTestUser('patient', 'p3-pat2');
    patient2Token = pat2.token;
    patient2Id = pat2.userId;

    for (const [uid, tok, title] of [
      [pharm1Id, pharm1Token, 'داروساز بالینی مشاور'],
      [doc1Id, doc1Token, 'پزشک عمومی مشاور'],
    ]) {
      const getPub = await request(server)
        .get('/provider/public-profile/me')
        .set('Authorization', `Bearer ${tok}`);
      const pubBody = getPub.body as {
        profile?: { version?: number } | null;
        version?: number;
      };
      const rev = pubBody?.profile?.version ?? pubBody?.version ?? 0;
      const pubRes = await request(server)
        .patch('/provider/public-profile/me')
        .set('Authorization', `Bearer ${tok}`)
        .send({
          expected_version: rev,
          published: true,
          consent_text: 'تأیید نمایش نمایه عمومی در پلتفرم یارا',
          headline: title,
          about: 'متخصص تأییدشده پلتفرم یارا',
          city: 'تهران',
          languages: ['fa'],
          experience: [],
          reason: 'تکمیل نمایه عمومی جهت تست فاز ۳',
        });
      if (![200, 201].includes(pubRes.status)) {
        throw new Error(
          `Failed to publish public profile for ${uid} (${pubRes.status}): ${JSON.stringify(pubRes.body)}`,
        );
      }
    }
  }, 120000);

  afterAll(async () => {
    try {
      if (ownsSeedDb && seedDb?.isInitialized) await seedDb.destroy();
    } finally {
      if (app) await app.close();
    }
  });

  it('verifies PostgreSQL FORCE ROW LEVEL SECURITY across all 23 safety & care_matching tables and runtime role isolation', async () => {
    const rlsRows = await seedDb.query<
      Array<{
        schemaname: string;
        tablename: string;
        relrowsecurity: boolean;
        relforcerowsecurity: boolean;
      }>
    >(
      `SELECT n.nspname AS schemaname,
              c.relname AS tablename,
              c.relrowsecurity,
              c.relforcerowsecurity
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname IN ('safety', 'care_matching') AND c.relkind = 'r'`,
    );
    expect(rlsRows).toHaveLength(23);
    for (const r of rlsRows) {
      expect(r.relrowsecurity).toBe(true);
      expect(r.relforcerowsecurity).toBe(true);
    }

    if (RLS_RESTRICTED_ENV) {
      const roleCheck = await db.query<
        Array<{ rolsuper: boolean; rolbypassrls: boolean }>
      >(
        `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
      );
      expect(roleCheck[0].rolsuper).toBe(false);
      expect(roleCheck[0].rolbypassrls).toBe(false);
    }
  });

  it('verifies 12 seeded inactive DRAFT protocol templates, blocks template publication, and enforces SafetyRule SoD', async () => {
    const protoList = await request(server)
      .get('/safety/protocols')
      .set('Authorization', `Bearer ${authorAdminToken}`);
    expect(protoList.status).toBe(200);
    const protocols = protoList.body as Array<{
      protocol_id: string;
      protocol_key: string;
      governance_status: string;
      is_template_only: boolean;
      governance_blueprint?: {
        clinical_authoring_status?: string;
        executable_in_runtime?: boolean;
      };
    }>;
    expect(protocols.length).toBeGreaterThanOrEqual(12);
    const templates = protocols.filter(
      (p) => p.is_template_only && p.governance_status === 'DRAFT',
    );
    expect(templates.length).toBeGreaterThanOrEqual(12);
    for (const tpl of templates) {
      expect(tpl.governance_blueprint?.clinical_authoring_status).toBe(
        'PENDING_CLINICAL_AUTHORING',
      );
      expect(tpl.governance_blueprint?.executable_in_runtime).toBe(false);
    }

    // Attempt to submit a DRAFT template-only protocol must be rejected
    const blockedTemplateSubmit = await request(server)
      .post(`/safety/protocols/${templates[0].protocol_id}/submit`)
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({});
    expect(blockedTemplateSubmit.status).toBe(400);

    const ruleKey = `p3_urgent_fever_${Date.now().toString(36)}`;
    const createRule = await request(server)
      .post('/safety/rules')
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({
        rule_key: ruleKey,
        scenario_category: 'INFECTIOUS_SEPSIS_FEVER',
        safety_layer: 'L1_CRITICAL_RED_FLAG',
        rule_category: 'URGENT_REVIEW_TRIGGER',
        title_fa: 'بررسی آزمایشی نشانه هشدار فوری',
        title_en: 'Test urgent flag rule',
        routing_impact: 'URGENT_CLINICAL_REVIEW',
        country_scope: ['IR'],
        is_template_only: false,
        condition_ast: {
          op: 'EQ',
          field: 'test_urgent_flag_signal',
          value: true,
        },
        effect_payload: { note: 'e2e_test_rule' },
      });
    expect(createRule.status).toBe(201);
    const ruleId = (createRule.body as { rule_id: string }).rule_id;

    const sub = await request(server)
      .post(`/safety/rules/${ruleId}/submit`)
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({});
    expect(sub.status).toBe(201);

    const claim = await request(server)
      .post(`/safety/rules/${ruleId}/claim-review`)
      .set('Authorization', `Bearer ${pharm1Token}`)
      .send({});
    expect(claim.status).toBe(201);

    const approve = await request(server)
      .post(`/safety/rules/${ruleId}/review-decision`)
      .set('Authorization', `Bearer ${pharm1Token}`)
      .send({
        decision: 'APPROVE',
        notes: 'Approved for E2E deterministic test',
      });
    expect(approve.status).toBe(201);

    const publish = await request(server)
      .post(`/safety/rules/${ruleId}/publish`)
      .set('Authorization', `Bearer ${publisherAdminToken}`)
      .send({});
    expect(publish.status).toBe(201);
    expect(
      (publish.body as { governance_status: string }).governance_status,
    ).toBe('PUBLISHED');

    const susp = await request(server)
      .post(`/safety/rules/${ruleId}/suspend`)
      .set('Authorization', `Bearer ${publisherAdminToken}`)
      .send({ reason: 'Test verification complete' });
    expect(susp.status).toBe(201);
  });

  it('enforces Iran-only jurisdiction, 3 Safety routing outcomes, and prevents clearing EMERGENCY escalation', async () => {
    const countries = await request(server)
      .get('/intake/countries')
      .set('Authorization', `Bearer ${patient1Token}`);
    expect(countries.status).toBe(200);
    const iranRow = (
      countries.body as Array<{
        country_code: string;
        phase3_jurisdiction_active?: boolean;
      }>
    ).find((c) => c.country_code === 'IR');
    expect(iranRow?.phase3_jurisdiction_active).toBe(true);

    const nonIranReq = await request(server)
      .post('/matching/care-requests')
      .set('Authorization', `Bearer ${patient1Token}`)
      .send({
        request_mode: 'SMART_INSTANT',
        requested_provider_type: 'pharmacist',
        physical_country_code: 'DE',
        service_modality: 'text_consultation',
        auto_evaluate: true,
      });
    expect(nonIranReq.status).toBe(201);
    const nonIranBody = nonIranReq.body as CareRequestResponse;
    expect(nonIranBody.care_request.status).toBe('CLOSED_REFERRED');
    expect(nonIranBody.safety_assessment.matching_permitted).toBe(false);
    expect(nonIranBody.safety_assessment.safety_disposition).toBe(
      'BLOCKED_JURISDICTION',
    );

    const emgReq = await request(server)
      .post('/matching/care-requests')
      .set('Authorization', `Bearer ${patient1Token}`)
      .send({
        request_mode: 'SMART_INSTANT',
        requested_provider_type: 'pharmacist',
        physical_country_code: 'IR',
        emergency_red_flags: ['ACUTE_CHEST_PAIN'],
        auto_evaluate: true,
      });
    expect(emgReq.status).toBe(201);
    const emgBody = emgReq.body as CareRequestResponse;
    expect(emgBody.care_request.status).toBe('EMERGENCY_STOPPED');
    expect(emgBody.safety_assessment.routing_path).toBe('EMERGENCY');
    expect(emgBody.safety_assessment.matching_permitted).toBe(false);
    expect(emgBody.latest_offer).toBeNull();

    const escList = await request(server)
      .get('/safety/escalations')
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(escList.status).toBe(200);
    const emgEsc = (
      escList.body as Array<{ escalation_id: string; care_request_id: string }>
    ).find((e) => e.care_request_id === emgBody.care_request.care_request_id);
    expect(emgEsc).toBeDefined();

    await request(server)
      .post(`/safety/escalations/${emgEsc!.escalation_id}/claim`)
      .set('Authorization', `Bearer ${doc1Token}`)
      .send({});
    const badClear = await request(server)
      .post(`/safety/escalations/${emgEsc!.escalation_id}/resolve`)
      .set('Authorization', `Bearer ${doc1Token}`)
      .send({ action: 'CLEARED_FOR_MATCHING', notes: 'Should be rejected' });
    expect(badClear.status).toBe(409);

    const urgentReq = await request(server)
      .post('/matching/care-requests')
      .set('Authorization', `Bearer ${patient1Token}`)
      .send({
        request_mode: 'SMART_INSTANT',
        requested_provider_type: 'pharmacist',
        physical_country_code: 'IR',
        answers: [
          {
            question_key: 'critical_allergy_check',
            answer_status: 'UNKNOWN',
            safety_critical: true,
          },
        ],
        auto_evaluate: true,
      });
    expect(urgentReq.status).toBe(201);
    const urgentBody = urgentReq.body as CareRequestResponse;
    expect(urgentBody.care_request.status).toBe('URGENT_REVIEW_PENDING');
    expect(urgentBody.safety_assessment.routing_path).toBe(
      'URGENT_CLINICAL_REVIEW',
    );
    expect(urgentBody.safety_assessment.matching_permitted).toBe(false);

    const escList2 = await request(server)
      .get('/safety/escalations')
      .set('Authorization', `Bearer ${superAdminToken}`);
    const urgEsc = (
      escList2.body as Array<{ escalation_id: string; care_request_id: string }>
    ).find(
      (e) => e.care_request_id === urgentBody.care_request.care_request_id,
    );
    expect(urgEsc).toBeDefined();

    const clm = await request(server)
      .post(`/safety/escalations/${urgEsc!.escalation_id}/claim`)
      .set('Authorization', `Bearer ${doc1Token}`)
      .send({});
    expect(clm.status).toBe(201);

    const resUrg = await request(server)
      .post(`/safety/escalations/${urgEsc!.escalation_id}/resolve`)
      .set('Authorization', `Bearer ${doc1Token}`)
      .send({
        action: 'CLEARED_FOR_MATCHING',
        notes: 'Cleared after clinician review',
      });
    expect(resUrg.status).toBe(201);
  });

  it('executes end-to-end Sequential Allocation, Provider Availability (Asia/Tehran), Patient Confirmation, ServiceCase creation (pharmacist) vs Catalog Gate (doctor), Shortlist, Specific Provider, Guided Routing & RLS Cross-Tenant Isolation', async () => {
    const futureStart = new Date(Date.now() + 2 * 3600_000).toISOString();
    const futureEnd = new Date(Date.now() + 3 * 3600_000).toISOString();

    for (const tok of [pharm1Token, pharm2Token, doc1Token]) {
      const upProf = await request(server)
        .put('/matching/provider/operational-profile')
        .set('Authorization', `Bearer ${tok}`)
        .send({
          accepting_requests: true,
          allowed_modalities: ['text_consultation'],
          allowed_country_codes: ['IR'],
          advisory_max_active_cases: 10,
        });
      expect(upProf.status).toBe(200);

      const addSlot = await request(server)
        .post('/matching/provider/slots')
        .set('Authorization', `Bearer ${tok}`)
        .send({
          slots: [
            {
              starts_at: futureStart,
              ends_at: futureEnd,
              modality: 'text_consultation',
            },
          ],
        });
      expect(addSlot.status).toBe(201);
    }

    const myElig = await request(server)
      .get('/matching/provider/eligibility')
      .set('Authorization', `Bearer ${pharm1Token}`);
    expect(myElig.status).toBe(200);
    expect((myElig.body as { reasons: string[] }).reasons).toEqual([]);

    const instantReq = await request(server)
      .post('/matching/care-requests')
      .set('Authorization', `Bearer ${patient1Token}`)
      .send({
        request_mode: 'SMART_INSTANT',
        requested_provider_type: 'pharmacist',
        physical_country_code: 'IR',
        service_modality: 'text_consultation',
        answers: [
          {
            question_key: 'symptom_main',
            answer_status: 'ANSWERED',
            value: 'medication_question',
          },
        ],
        auto_evaluate: true,
      });
    expect(instantReq.status).toBe(201);
    const instantBody = instantReq.body as CareRequestResponse;
    const reqId = instantBody.care_request.care_request_id;
    expect(instantBody.safety_assessment.matching_permitted).toBe(true);
    expect(instantBody.latest_offer).toBeTruthy();
    expect(instantBody.latest_offer!.allocation_mode).toBe('SEQUENTIAL');
    expect(instantBody.latest_offer!.status).toBe('OFFERED');

    const activeOfferRows = await seedDb.query<
      Array<{ offer_id: string; provider_user_id: string }>
    >(
      `SELECT offer_id, provider_user_id FROM care_matching.care_match_offers
       WHERE care_request_id = $1::uuid AND status IN ('OFFERED','PROVIDER_ACCEPTED')`,
      [reqId],
    );
    expect(activeOfferRows).toHaveLength(1);

    const firstOfferId = activeOfferRows[0].offer_id;
    const firstOfferOwnerId = activeOfferRows[0].provider_user_id;
    const firstOwnerToken =
      firstOfferOwnerId === pharm1Id ? pharm1Token : pharm2Token;
    const otherPharmToken =
      firstOfferOwnerId === pharm1Id ? pharm2Token : pharm1Token;

    const wrongAccept = await request(server)
      .post(`/matching/provider/offers/${firstOfferId}/respond`)
      .set('Authorization', `Bearer ${otherPharmToken}`)
      .send({ decision: 'ACCEPT' });
    expect([403, 404]).toContain(wrongAccept.status);

    const crossPat = await request(server)
      .get(`/matching/care-requests/${reqId}`)
      .set('Authorization', `Bearer ${patient2Token}`);
    expect([403, 404]).toContain(crossPat.status);

    const decline1 = await request(server)
      .post(`/matching/provider/offers/${firstOfferId}/respond`)
      .set('Authorization', `Bearer ${firstOwnerToken}`)
      .send({ decision: 'DECLINE', reason: 'CAPACITY_FULL' });
    expect(decline1.status).toBe(201);

    const offerRowsAfterDecline = await seedDb.query<
      Array<{ offer_id: string; provider_user_id: string; sequence_no: number }>
    >(
      `SELECT offer_id, provider_user_id, sequence_no FROM care_matching.care_match_offers
       WHERE care_request_id = $1::uuid AND status = 'OFFERED'`,
      [reqId],
    );
    expect(offerRowsAfterDecline).toHaveLength(1);
    expect(offerRowsAfterDecline[0].sequence_no).toBe(2);
    expect(offerRowsAfterDecline[0].provider_user_id).not.toBe(
      firstOfferOwnerId,
    );

    const secondOfferId = offerRowsAfterDecline[0].offer_id;
    const accept2 = await request(server)
      .post(`/matching/provider/offers/${secondOfferId}/respond`)
      .set('Authorization', `Bearer ${otherPharmToken}`)
      .send({ decision: 'ACCEPT' });
    expect(accept2.status).toBe(201);
    expect((accept2.body as { offer_status: string }).offer_status).toBe(
      'PROVIDER_ACCEPTED',
    );

    const patConfirm = await request(server)
      .post(`/matching/offers/${secondOfferId}/patient-confirm`)
      .set('Authorization', `Bearer ${patient1Token}`)
      .send({ decision: 'CONFIRM' });
    expect(patConfirm.status).toBe(201);
    const patConfirmBody = patConfirm.body as CareRequestResponse;
    expect(patConfirmBody.assignment?.status).toBe('ASSIGNED');
    const assignmentId = patConfirmBody.assignment!.assignment_id;

    const startPharmSession = await request(server)
      .post(`/matching/assignments/${assignmentId}/start-session`)
      .set('Authorization', `Bearer ${patient1Token}`)
      .send({});
    expect(startPharmSession.status).toBe(201);
    const startSessionBody = startPharmSession.body as {
      assignment: { status: string };
      service_case: { case_id: string };
    };
    expect(startSessionBody.assignment.status).toBe('SESSION_STARTED');
    expect(startSessionBody.service_case.case_id).toBeDefined();

    const docReq = await request(server)
      .post('/matching/care-requests')
      .set('Authorization', `Bearer ${patient1Token}`)
      .send({
        request_mode: 'SMART_INSTANT',
        requested_provider_type: 'doctor',
        physical_country_code: 'IR',
        service_modality: 'text_consultation',
        auto_evaluate: true,
      });
    expect(docReq.status).toBe(201);
    const docBody = docReq.body as CareRequestResponse;
    expect(docBody.latest_offer?.provider_type).toBe('doctor');
    const docOfferId = docBody.latest_offer!.offer_id;

    await request(server)
      .post(`/matching/provider/offers/${docOfferId}/respond`)
      .set('Authorization', `Bearer ${doc1Token}`)
      .send({ decision: 'ACCEPT' });
    const docConfirm = await request(server)
      .post(`/matching/offers/${docOfferId}/patient-confirm`)
      .set('Authorization', `Bearer ${patient1Token}`)
      .send({ decision: 'CONFIRM' });
    expect(docConfirm.status).toBe(201);
    const docAssignId = (docConfirm.body as CareRequestResponse).assignment!
      .assignment_id;

    const docStart = await request(server)
      .post(`/matching/assignments/${docAssignId}/start-session`)
      .set('Authorization', `Bearer ${patient1Token}`)
      .send({});
    expect(docStart.status).toBe(409);
    expect((docStart.body as { code: string }).code).toBe(
      'CATALOG_APPROVAL_REQUIRED_FOR_CARE_SESSION',
    );

    const shortlistReq = await request(server)
      .post('/matching/care-requests')
      .set('Authorization', `Bearer ${patient1Token}`)
      .send({
        request_mode: 'SMART_SHORTLIST',
        requested_provider_type: 'pharmacist',
        physical_country_code: 'IR',
        service_modality: 'text_consultation',
        auto_evaluate: true,
      });
    expect(shortlistReq.status).toBe(201);
    const shortlistBody = shortlistReq.body as CareRequestResponse;
    expect(shortlistBody.care_request.status).toBe(
      'AWAITING_PATIENT_SHORTLIST_CHOICE',
    );
    expect(shortlistBody.shortlist.length).toBeGreaterThanOrEqual(1);
    expect(shortlistBody.shortlist.length).toBeLessThanOrEqual(5);

    const specificElig = await request(server)
      .get(`/matching/providers/by-profile/${pharm1AppId}/eligibility`)
      .set('Authorization', `Bearer ${patient1Token}`);
    expect(specificElig.status).toBe(200);
    const specificBody = specificElig.body as {
      eligible_for_specific_selection: boolean;
      safety_evaluation_required: boolean;
    };
    expect(specificBody.eligible_for_specific_selection).toBe(true);
    expect(specificBody.safety_evaluation_required).toBe(true);

    const guidedReq = await request(server)
      .post('/matching/care-requests')
      .set('Authorization', `Bearer ${patient1Token}`)
      .send({
        request_mode: 'GUIDED_ROUTING',
        requested_provider_type: 'any_eligible',
        physical_country_code: 'IR',
        auto_evaluate: true,
      });
    expect(guidedReq.status).toBe(201);
    expect(
      (guidedReq.body as CareRequestResponse).care_request
        .guided_routing_summary,
    ).toBeDefined();

    const trace = await request(server)
      .get(`/matching/ops/requests/${reqId}/trace`)
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(trace.status).toBe(200);
    const traceBody = trace.body as {
      matching_runs: unknown[];
      candidates: unknown[];
      offers: unknown[];
    };
    expect(traceBody.matching_runs.length).toBeGreaterThanOrEqual(1);
    expect(traceBody.candidates.length).toBeGreaterThanOrEqual(2);
    expect(traceBody.offers.length).toBe(2);

    const outbox = await request(server)
      .get('/matching/ops/outbox')
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(outbox.status).toBe(200);
    expect((outbox.body as unknown[]).length).toBeGreaterThanOrEqual(1);

    const pubList = await request(server).get('/professionals?page=1&limit=20');
    expect(pubList.status).toBe(200);
    for (const item of (
      pubList.body as { items: Array<Record<string, unknown>> }
    ).items) {
      expect(item.user_id).toBeUndefined();
      expect(item.owner_user_id).toBeUndefined();
      expect(item.consultation).toEqual({
        direct_booking_enabled: false,
        provider_selection_enabled: false,
      });
    }

    const legacyDoctorOrder = await request(server)
      .post('/consultation-lifecycle/patient/checkout-intents')
      .set('Authorization', `Bearer ${patient1Token}`)
      .send({
        caseId: startSessionBody.service_case.case_id,
        method: 'cash',
        serviceTypeKey: 'doctor',
        idempotencyKey: 'p3-doc-gate-check-01',
      });
    expect(legacyDoctorOrder.status).toBe(503);
    expect((legacyDoctorOrder.body as { message: string }).message).toBe(
      'DOCTOR_SERVICE_NOT_ENABLED',
    );
  }, 60000);

  it('proves all 7 frozen Safety Lifecycle Controls end-to-end (Pre-Intake -> 7-part Pre-Connection -> In-Session deterioration -> Post-Consultation follow-up -> System incident)', async () => {
    // 1. Pre-Intake Safety guidance
    const preIntake = await request(server)
      .get('/safety/pre-intake-guidance')
      .set('Authorization', `Bearer ${patient1Token}`);
    expect(preIntake.status).toBe(200);
    const preBody = preIntake.body as {
      active_jurisdiction: string;
      emergency_hotline_ir: string;
      ai_execution_mode: string;
      lifecycle_controls: string[];
    };
    expect(preBody.active_jurisdiction).toBe('IR');
    expect(preBody.emergency_hotline_ir).toBe('115');
    expect(preBody.ai_execution_mode).toBe('DISABLED_DETERMINISTIC_ONLY');
    expect(preBody.lifecycle_controls).toHaveLength(7);

    // Ensure slot available for pharm1
    const sStart = new Date(Date.now() + 4 * 3600_000).toISOString();
    const sEnd = new Date(Date.now() + 5 * 3600_000).toISOString();
    await request(server)
      .post('/matching/provider/slots')
      .set('Authorization', `Bearer ${pharm1Token}`)
      .send({
        slots: [
          { starts_at: sStart, ends_at: sEnd, modality: 'text_consultation' },
        ],
      });

    // 2. Intake + 3. Matching with pre_intake_acknowledged = true
    const reqRes = await request(server)
      .post('/matching/care-requests')
      .set('Authorization', `Bearer ${patient1Token}`)
      .send({
        request_mode: 'SMART_INSTANT',
        requested_provider_type: 'pharmacist',
        physical_country_code: 'IR',
        service_modality: 'text_consultation',
        pre_intake_acknowledged: true,
        auto_evaluate: true,
      });
    expect(reqRes.status).toBe(201);
    const reqData = reqRes.body as CareRequestResponse & {
      care_request: { pre_intake_acknowledged_at?: string | null };
    };
    expect(reqData.care_request.pre_intake_acknowledged_at).toBeTruthy();

    const offerId = reqData.latest_offer!.offer_id;
    const offerRow = await seedDb.query<Array<{ provider_user_id: string }>>(
      `SELECT provider_user_id FROM care_matching.care_match_offers WHERE offer_id = $1::uuid`,
      [offerId],
    );
    const responderToken =
      offerRow[0].provider_user_id === pharm1Id ? pharm1Token : pharm2Token;

    await request(server)
      .post(`/matching/provider/offers/${offerId}/respond`)
      .set('Authorization', `Bearer ${responderToken}`)
      .send({ decision: 'ACCEPT' });

    const confirmRes = await request(server)
      .post(`/matching/offers/${offerId}/patient-confirm`)
      .set('Authorization', `Bearer ${patient1Token}`)
      .send({ decision: 'CONFIRM' });
    expect(confirmRes.status).toBe(201);
    const assignId = (confirmRes.body as CareRequestResponse).assignment!
      .assignment_id;

    // 4. Atomic 7-part Pre-Connection verification
    const startRes = await request(server)
      .post(`/matching/assignments/${assignId}/start-session`)
      .set('Authorization', `Bearer ${patient1Token}`)
      .send({ data_sharing_confirmed: true });
    expect(startRes.status).toBe(201);
    const startBody = startRes.body as {
      assignment: {
        pre_connection_verified_at: string | null;
        pre_connection_checks: {
          checks: Record<string, { passed: boolean }>;
        };
      };
      service_case: { case_id: string };
    };
    expect(startBody.assignment.pre_connection_verified_at).toBeTruthy();
    expect(
      Object.keys(startBody.assignment.pre_connection_checks.checks),
    ).toHaveLength(7);
    for (const chk of Object.values(
      startBody.assignment.pre_connection_checks.checks,
    )) {
      expect(chk.passed).toBe(true);
    }
    const caseId = startBody.service_case.case_id;

    // 5. In-Session deterioration trigger -> creates SafetyAssessment + Emergency Escalation + Incident + CaseTimelineEntry
    const detRes = await request(server)
      .post(`/safety/sessions/${caseId}/deterioration`)
      .set('Authorization', `Bearer ${patient1Token}`)
      .send({
        severity_level: 'EMERGENCY',
        red_flags: ['ACUTE_DYSPNEA'],
        non_phi_summary: 'Patient reported acute dyspnea during active session',
      });
    expect(detRes.status).toBe(201);
    const detBody = detRes.body as {
      assessment: { trigger_source: string; routing_path: string };
      escalation: { escalation_type: string; status: string };
      incident: { incident_type: string };
      emergency_notice_fa: string | null;
    };
    expect(detBody.assessment.trigger_source).toBe('IN_SESSION_DETERIORATION');
    expect(detBody.assessment.routing_path).toBe('EMERGENCY');
    expect(detBody.escalation.escalation_type).toBe('IN_SESSION_DETERIORATION');
    expect(detBody.escalation.status).toBe('ESCALATED_EMERGENCY');
    expect(detBody.incident.incident_type).toBe('IN_SESSION_DETERIORATION');
    expect(detBody.emergency_notice_fa).toBeTruthy();

    // 6. Post-Consultation safety follow-up creation -> patient listing -> deterioration escalation
    const fuCreate = await request(server)
      .post(`/safety/sessions/${caseId}/followups`)
      .set('Authorization', `Bearer ${responderToken}`)
      .send({
        followup_type: 'POST_CONSULTATION_GUIDANCE',
        warning_signs_fa: 'تنگی نفس یا تب بالای ۳۹ درجه',
        action_plan_fa:
          'در صورت بروز علائم هشدار فوراً به اورژانس مراجعه کنید.',
      });
    expect(fuCreate.status).toBe(201);
    const followupId = (fuCreate.body as { followup_id: string }).followup_id;

    const fuList = await request(server)
      .get(`/safety/sessions/${caseId}/followups`)
      .set('Authorization', `Bearer ${patient1Token}`);
    expect(fuList.status).toBe(200);
    expect((fuList.body as unknown[]).length).toBeGreaterThanOrEqual(1);

    const fuEscalate = await request(server)
      .post(`/safety/followups/${followupId}/respond`)
      .set('Authorization', `Bearer ${patient1Token}`)
      .send({
        action: 'REPORT_DETERIORATION',
        notes: 'Symptoms worsened 12h post consultation',
      });
    expect(fuEscalate.status).toBe(201);
    const fuEscBody = fuEscalate.body as {
      followup: { status: string; patient_reported_deterioration: boolean };
      escalation: { escalation_type: string };
      incident: { incident_type: string };
    };
    expect(fuEscBody.followup.status).toBe('ESCALATED_DETERIORATION');
    expect(fuEscBody.followup.patient_reported_deterioration).toBe(true);
    expect(fuEscBody.escalation.escalation_type).toBe(
      'POST_CONSULTATION_ALERT',
    );
    expect(fuEscBody.incident.incident_type).toBe('POST_CONSULTATION_ALERT');

    // 7. System-Level safety complaint reporting by patient under yara_runtime RLS
    const cmpRes = await request(server)
      .post('/safety/incidents/report')
      .set('Authorization', `Bearer ${patient1Token}`)
      .send({
        incident_type: 'SAFETY_COMPLAINT',
        severity: 'HIGH',
        service_case_id: caseId,
        summary_non_phi: 'Post-session safety guidance feedback complaint',
      });
    expect(cmpRes.status).toBe(201);
    expect((cmpRes.body as { incident_type: string }).incident_type).toBe(
      'SAFETY_COMPLAINT',
    );
  }, 60000);

  it('enforces Stage 1 hard filters (required_language, patient_age_band, verified specialty vs declared_area), prevents Stage 3/4 override, and blocks suspended/expired providers live', async () => {
    const stamp = Date.now().toString(36);
    const specKey = `p31_clinical_pharm_${stamp}`;
    const verEntryId = randomUUID();
    const decEntryId = randomUUID();

    // Seed verified specialty catalog entry + self_declared interest entry
    await seedDb.query(
      `INSERT INTO user_profiles.provider_catalog (entry_id, kind, key, provider_type, label_fa, label_en, evidence_required, source_reference, status, version)
       VALUES
         ($1, 'specialty', $3, 'pharmacist', 'داروسازی بالینی تاییدشده', 'Clinical Pharmacy Verified', true, 'Board-Cert-Ref', 'active', 1),
         ($2, 'declared_area', $4, 'pharmacist', 'علاقه‌مندی خوداظهاری داروسازی بالینی', 'Clinical Pharmacy Declared', false, 'Self-Declared-Ref', 'active', 1)`,
      [verEntryId, decEntryId, specKey, `${specKey}_declared`],
    );

    const [ph1App] = await seedDb.query<Array<{ approved_revision: number }>>(
      `SELECT approved_revision FROM user_profiles.provider_applications WHERE application_id = $1::uuid`,
      [pharm1AppId],
    );
    const [ph2App] = await seedDb.query<Array<{ approved_revision: number }>>(
      `SELECT approved_revision FROM user_profiles.provider_applications WHERE application_id = $1::uuid`,
      [pharm2AppId],
    );

    // pharm1 gets VERIFIED specialty claim (submitted -> verified under governance trigger);
    // pharm2 ONLY gets self_declared declared_area with matching keyword
    const [pharm1Claim] = await seedDb.query<Array<{ claim_id: string }>>(
      `INSERT INTO user_profiles.provider_claims
         (user_id, application_id, revision, dimension, catalog_entry_id, catalog_version, value_encrypted, status, provenance)
       VALUES
         ($1, $2, $3, 'specialty', $4, 1, 'verified_spec', 'submitted', 'self_declared')
       RETURNING claim_id`,
      [pharm1Id, pharm1AppId, ph1App.approved_revision, verEntryId],
    );
    await seedDb.query(
      `INSERT INTO user_profiles.provider_claims
         (user_id, application_id, revision, dimension, catalog_entry_id, catalog_version, value_encrypted, status, provenance)
       VALUES
         ($1, $2, $3, 'declared_area', $4, 1, 'self_declared_interest', 'submitted', 'self_declared')`,
      [pharm2Id, pharm2AppId, ph2App.approved_revision, decEntryId],
    );
    await seedDb.transaction(async (tx) => {
      await tx.query(`SELECT set_config('app.user_id', $1, true)`, [
        superAdminId,
      ]);
      await tx.query(
        `SELECT set_config('app.permissions', 'provider.review.approve', true)`,
      );
      await tx.query(
        `UPDATE user_profiles.provider_claims
         SET status = 'verified',
             provenance = 'human_reviewed',
             valid_from = now() - interval '1 day',
             reviewed_by = $2::uuid,
             version = 1
         WHERE claim_id = $1::uuid`,
        [pharm1Claim.claim_id, superAdminId],
      );
    });

    // pharm1 supports ['fa','en'] and age ['18_39','40_64']; pharm2 supports ONLY ['fa'] and ['under_18','18_39']
    await request(server)
      .put('/matching/provider/operational-profile')
      .set('Authorization', `Bearer ${pharm1Token}`)
      .send({
        accepting_requests: true,
        allowed_modalities: ['text_consultation'],
        allowed_country_codes: ['IR'],
        supported_languages: ['fa', 'en'],
        supported_age_bands: ['18_39', '40_64'],
        advisory_max_active_cases: 10,
      });

    await request(server)
      .put('/matching/provider/operational-profile')
      .set('Authorization', `Bearer ${pharm2Token}`)
      .send({
        accepting_requests: true,
        allowed_modalities: ['text_consultation'],
        allowed_country_codes: ['IR'],
        supported_languages: ['fa'],
        supported_age_bands: ['under_18', '18_39'],
        advisory_max_active_cases: 10,
      });

    // Request requiring language='en', age='18_39', verified specialty=specKey
    const stage1Req = await request(server)
      .post('/matching/care-requests')
      .set('Authorization', `Bearer ${patient1Token}`)
      .send({
        request_mode: 'SMART_SHORTLIST',
        requested_provider_type: 'pharmacist',
        physical_country_code: 'IR',
        service_modality: 'text_consultation',
        required_language: 'en',
        preferred_language: 'fa',
        patient_age_band: '18_39',
        required_specialty_key: specKey,
        auto_evaluate: true,
      });
    expect(stage1Req.status).toBe(201);
    const s1Body = stage1Req.body as CareRequestResponse & {
      shortlist: Array<{
        provider_user_id: string;
        verified_specialties?: string[];
        declared_interests?: string[];
      }>;
    };
    expect(s1Body.shortlist.map((c) => c.provider_user_id)).toContain(pharm1Id);
    expect(s1Body.shortlist.map((c) => c.provider_user_id)).not.toContain(
      pharm2Id,
    );

    const trace = await request(server)
      .get(
        `/matching/ops/requests/${s1Body.care_request.care_request_id}/trace`,
      )
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(trace.status).toBe(200);
    const candidates = (
      trace.body as {
        candidates: Array<{
          provider_user_id: string;
          eligible: boolean;
          stage_reached: string;
          disqualification_codes: string[];
          total_score: number;
        }>;
      }
    ).candidates;
    const ph2Cand = candidates.find((c) => c.provider_user_id === pharm2Id);
    expect(ph2Cand).toBeDefined();
    expect(ph2Cand!.eligible).toBe(false);
    expect(ph2Cand!.stage_reached).toBe('STAGE1_ELIGIBILITY');
    expect(Number(ph2Cand!.total_score)).toBe(0);
    expect(ph2Cand!.disqualification_codes).toEqual(
      expect.arrayContaining([
        'REQUIRED_LANGUAGE_NOT_SUPPORTED',
        'VERIFIED_SPECIALTY_MISMATCH',
      ]),
    );

    // Age band exclusion check: patient_age_band='under_18' must reject pharm1 in Stage 1
    const ageReq = await request(server)
      .post('/matching/care-requests')
      .set('Authorization', `Bearer ${patient1Token}`)
      .send({
        request_mode: 'SPECIFIC_PROVIDER',
        requested_provider_type: 'pharmacist',
        target_provider_user_id: pharm1Id,
        physical_country_code: 'IR',
        service_modality: 'text_consultation',
        patient_age_band: 'under_18',
        auto_evaluate: true,
      });
    expect(ageReq.status).toBe(201);
    expect((ageReq.body as CareRequestResponse).care_request.status).toBe(
      'NO_ELIGIBLE_PROVIDER',
    );

    // Provider suspension / credential revocation test using an isolated provider user
    const ph3 = await createTestUser('pharmacist', 'p3-suspended');
    await verifyProviderCanonically(app, seedDb, {
      userId: ph3.userId,
      token: ph3.token,
      providerType: 'pharmacist',
      firstName: 'مریم',
      lastName: 'معلق',
      licenseNumber: `PH3-SUSP-${stamp}`,
    });
    await request(server)
      .put('/matching/provider/operational-profile')
      .set('Authorization', `Bearer ${ph3.token}`)
      .send({
        accepting_requests: true,
        allowed_modalities: ['text_consultation'],
        allowed_country_codes: ['IR'],
      });
    await request(server)
      .post('/matching/provider/slots')
      .set('Authorization', `Bearer ${ph3.token}`)
      .send({
        slots: [
          {
            starts_at: new Date(Date.now() + 6 * 3600_000).toISOString(),
            ends_at: new Date(Date.now() + 7 * 3600_000).toISOString(),
            modality: 'text_consultation',
          },
        ],
      });

    // Dispatch offer to ph3 BEFORE suspension, then suspend ph3 via canonical endpoint
    const suspReq = await request(server)
      .post('/matching/care-requests')
      .set('Authorization', `Bearer ${patient2Token}`)
      .send({
        request_mode: 'SPECIFIC_PROVIDER',
        requested_provider_type: 'pharmacist',
        target_provider_user_id: ph3.userId,
        physical_country_code: 'IR',
        service_modality: 'text_consultation',
        auto_evaluate: true,
      });
    expect(suspReq.status).toBe(201);
    const ph3OfferId = (suspReq.body as CareRequestResponse).latest_offer!
      .offer_id;

    // Suspend ph3 via canonical admin provider-activity endpoint
    const actBefore = await request(server)
      .get(`/admin/provider-activity/${ph3.userId}`)
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(actBefore.status).toBe(200);
    const suspAction = await request(server)
      .patch(`/admin/provider-activity/${ph3.userId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        expected_version: (actBefore.body as { version: number }).version,
        status: 'suspended',
        reason: 'Phase 3.1 live revocation/suspension enforcement test',
      });
    expect([200, 201]).toContain(suspAction.status);

    // Suspended provider MUST be blocked from responding to offer (403)
    const ph3Respond = await request(server)
      .post(`/matching/provider/offers/${ph3OfferId}/respond`)
      .set('Authorization', `Bearer ${ph3.token}`)
      .send({ decision: 'ACCEPT' });
    expect(ph3Respond.status).toBe(403);

    // And blocked from matching Stage 1 on new requests
    const ph3NewReq = await request(server)
      .post('/matching/care-requests')
      .set('Authorization', `Bearer ${patient2Token}`)
      .send({
        request_mode: 'SPECIFIC_PROVIDER',
        requested_provider_type: 'pharmacist',
        target_provider_user_id: ph3.userId,
        physical_country_code: 'IR',
        service_modality: 'text_consultation',
        auto_evaluate: true,
      });
    expect(ph3NewReq.status).toBe(201);
    expect((ph3NewReq.body as CareRequestResponse).care_request.status).toBe(
      'NO_ELIGIBLE_PROVIDER',
    );

    // Restore pharm1/pharm2 default operational profile for subsequent tests
    await request(server)
      .put('/matching/provider/operational-profile')
      .set('Authorization', `Bearer ${pharm2Token}`)
      .send({
        accepting_requests: true,
        allowed_modalities: ['text_consultation'],
        allowed_country_codes: ['IR'],
        supported_languages: ['fa'],
        supported_age_bands: ['under_18', '18_39', '40_64', '65_plus'],
        advisory_max_active_cases: 10,
      });
    await request(server)
      .put('/matching/provider/operational-profile')
      .set('Authorization', `Bearer ${pharm1Token}`)
      .send({
        accepting_requests: true,
        allowed_modalities: ['text_consultation'],
        allowed_country_codes: ['IR'],
        supported_languages: ['fa', 'en'],
        supported_age_bands: ['under_18', '18_39', '40_64', '65_plus'],
        advisory_max_active_cases: 10,
      });
  }, 60000);

  it('enforces concurrent single-slot reservation safety, idempotent CareSession start, Patient Decline sequential forwarding, and Specific Selection payment boundary without PSP simulation', async () => {
    // 1. Concurrent slot contention test on isolated provider ph4 with exactly ONE OPEN slot
    const ph4 = await createTestUser('pharmacist', 'p3-race');
    await verifyProviderCanonically(app, seedDb, {
      userId: ph4.userId,
      token: ph4.token,
      providerType: 'pharmacist',
      firstName: 'کاوه',
      lastName: 'رقابت',
      licenseNumber: `PH3-RACE-${Date.now().toString(36)}`,
    });
    await request(server)
      .put('/matching/provider/operational-profile')
      .set('Authorization', `Bearer ${ph4.token}`)
      .send({
        accepting_requests: true,
        allowed_modalities: ['text_consultation'],
        allowed_country_codes: ['IR'],
      });
    const slotRes = await request(server)
      .post('/matching/provider/slots')
      .set('Authorization', `Bearer ${ph4.token}`)
      .send({
        slots: [
          {
            starts_at: new Date(Date.now() + 8 * 3600_000).toISOString(),
            ends_at: new Date(Date.now() + 9 * 3600_000).toISOString(),
            modality: 'text_consultation',
          },
        ],
      });
    expect(slotRes.status).toBe(201);
    const singleSlotId = (slotRes.body as Array<{ slot_id: string }>)[0]
      .slot_id;

    // Two concurrent patients target the exact same slot_id simultaneously
    const [race1, race2] = await Promise.all([
      request(server)
        .post('/matching/care-requests')
        .set('Authorization', `Bearer ${patient1Token}`)
        .send({
          request_mode: 'SPECIFIC_PROVIDER',
          requested_provider_type: 'pharmacist',
          target_provider_user_id: ph4.userId,
          preferred_slot_id: singleSlotId,
          physical_country_code: 'IR',
          service_modality: 'text_consultation',
          auto_evaluate: true,
        }),
      request(server)
        .post('/matching/care-requests')
        .set('Authorization', `Bearer ${patient2Token}`)
        .send({
          request_mode: 'SPECIFIC_PROVIDER',
          requested_provider_type: 'pharmacist',
          target_provider_user_id: ph4.userId,
          preferred_slot_id: singleSlotId,
          physical_country_code: 'IR',
          service_modality: 'text_consultation',
          auto_evaluate: true,
        }),
    ]);
    const winners = [race1, race2].filter(
      (r) =>
        r.status === 201 &&
        (r.body as CareRequestResponse).care_request.status ===
          'AWAITING_PROVIDER_RESPONSE' &&
        Boolean((r.body as CareRequestResponse).latest_offer),
    );
    const losers = [race1, race2].filter((r) => !winners.includes(r));
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);
    expect(
      losers[0].status === 409 ||
        (losers[0].status === 201 &&
          (losers[0].body as CareRequestResponse).care_request.status ===
            'NO_ELIGIBLE_PROVIDER'),
    ).toBe(true);

    const heldReservations = await seedDb.query<
      Array<{ reservation_id: string }>
    >(
      `SELECT reservation_id FROM care_matching.slot_reservations
       WHERE slot_id = $1::uuid AND status IN ('HELD','CONFIRMED')`,
      [singleSlotId],
    );
    expect(heldReservations).toHaveLength(1);

    // 2. Specific Selection Payment Boundary (fails closed without PSP simulation -> 0 ServiceCases)
    const winnerRes = winners[0];
    const winnerToken = winnerRes === race1 ? patient1Token : patient2Token;
    const winnerUserId = winnerRes === race1 ? patient1Id : patient2Id;
    const specificOfferId = (winnerRes.body as CareRequestResponse)
      .latest_offer!.offer_id;

    const specificRespond = await request(server)
      .post(`/matching/provider/offers/${specificOfferId}/respond`)
      .set('Authorization', `Bearer ${ph4.token}`)
      .send({ decision: 'ACCEPT' });
    expect(specificRespond.status).toBe(201);
    const specAssignId = (
      specificRespond.body as {
        assignment?: { assignment_id: string };
      }
    ).assignment!.assignment_id;

    // Ensure winner has no active quota/paid order -> startCareSession must fail closed
    await seedDb.query(
      `DELETE FROM consultation_commerce.free_trial_quotas WHERE user_id = $1::uuid`,
      [winnerUserId],
    );
    const unpaidStart = await request(server)
      .post(`/matching/assignments/${specAssignId}/start-session`)
      .set('Authorization', `Bearer ${winnerToken}`)
      .send({});
    expect(unpaidStart.status).toBe(409);
    expect(JSON.stringify(unpaidStart.body)).toContain(
      'PAYMENT_VERIFICATION_REQUIRED',
    );

    const zeroCases = await seedDb.query<Array<{ n: number }>>(
      `SELECT count(*)::int AS n FROM service_case.service_cases WHERE create_dedupe_key = $1`,
      [`care_assignment:${specAssignId}`],
    );
    expect(zeroCases[0].n).toBe(0);

    // Grant real canonical entitlement (free_trial_quotas row) -> startCareSession succeeds & is idempotent
    await seedDb.query(
      `INSERT INTO consultation_commerce.free_trial_quotas (quota_id, user_id, initial_count, remaining_count)
       VALUES ($1, $2, 1, 1)
       ON CONFLICT (user_id) DO UPDATE SET remaining_count = 1`,
      [randomUUID(), winnerUserId],
    );
    const paidStart1 = await request(server)
      .post(`/matching/assignments/${specAssignId}/start-session`)
      .set('Authorization', `Bearer ${winnerToken}`)
      .send({});
    expect(paidStart1.status).toBe(201);
    const paidCase1Id = (
      paidStart1.body as { service_case: { case_id: string } }
    ).service_case.case_id;

    // Idempotent duplicate start-session call returns exact same case_id without creating a second ServiceCase
    const paidStart2 = await request(server)
      .post(`/matching/assignments/${specAssignId}/start-session`)
      .set('Authorization', `Bearer ${winnerToken}`)
      .send({});
    expect(paidStart2.status).toBe(201);
    expect(
      (paidStart2.body as { service_case: { case_id: string } }).service_case
        .case_id,
    ).toBe(paidCase1Id);

    // 3. Patient Decline in SMART_INSTANT preserves CareRequest and forwards sequentially
    const declineReq = await request(server)
      .post('/matching/care-requests')
      .set('Authorization', `Bearer ${patient1Token}`)
      .send({
        request_mode: 'SMART_INSTANT',
        requested_provider_type: 'pharmacist',
        physical_country_code: 'IR',
        service_modality: 'text_consultation',
        auto_evaluate: true,
      });
    expect(declineReq.status).toBe(201);
    const decReqBody = declineReq.body as CareRequestResponse;
    const decOffer1Id = decReqBody.latest_offer!.offer_id;
    const [o1Row] = await seedDb.query<Array<{ provider_user_id: string }>>(
      `SELECT provider_user_id FROM care_matching.care_match_offers WHERE offer_id = $1::uuid`,
      [decOffer1Id],
    );
    const o1Token =
      o1Row.provider_user_id === pharm1Id ? pharm1Token : pharm2Token;

    await request(server)
      .post(`/matching/provider/offers/${decOffer1Id}/respond`)
      .set('Authorization', `Bearer ${o1Token}`)
      .send({ decision: 'ACCEPT' });

    const patDecline = await request(server)
      .post(`/matching/offers/${decOffer1Id}/patient-confirm`)
      .set('Authorization', `Bearer ${patient1Token}`)
      .send({ decision: 'DECLINE', reason: 'PATIENT_PREFERS_OTHER_PROVIDER' });
    expect(patDecline.status).toBe(201);
    const decAfterBody = patDecline.body as CareRequestResponse;
    expect(decAfterBody.care_request.status).not.toBe('CANCELLED');
    expect(['AWAITING_PROVIDER_RESPONSE', 'NO_ELIGIBLE_PROVIDER']).toContain(
      decAfterBody.care_request.status,
    );
  }, 60000);
});
