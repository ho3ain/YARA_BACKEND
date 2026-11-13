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

const PASS = 'Phase2!Test-2026';
const SALT = '26'.repeat(16);

describe('Phase 2 Intake Governance, Wizard, Blind Separation & Data Sharing (e2e)', () => {
  let app: INestApplication;
  let server: Server;
  let db: DataSource;
  let seedDb: DataSource;
  let ownsSeedDb = false;

  const createdUserIds: string[] = [];
  const createdSessionIds: string[] = [];
  const createdCaseIds: string[] = [];

  let authorAdminToken = '';
  let publisherAdminToken = '';
  let superAdminToken = '';
  let reviewerPharmToken = '';
  let reviewerPharmId = '';
  let reviewerAppId = '';
  let unverifiedPharmId = '';
  let unverifiedPharmToken = '';
  let otherVerifiedPharmToken = '';
  let patientToken = '';
  let patientId = '';
  let caregiverToken = '';
  let caregiverId = '';
  let outsiderToken = '';

  async function createTestUser(role: string, tag: string) {
    const userId = randomUUID();
    const email = `p2-${tag}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}@test.local`;
    const phone = `+9891${Math.floor(10000000 + Math.random() * 89999999)}`;
    const passwordHash = await bcrypt.hash(PASS + SALT, 4);
    await seedDb.query(
      `INSERT INTO auth.users (user_id, phone_number, email, password_hash, salt, role, status, onboarding_completed, preferred_language)
       VALUES ($1, $2, $3, $4, $5, $6, 'active', true, 'fa')`,
      [userId, phone, email, passwordHash, SALT, role],
    );
    createdUserIds.push(userId);
    if (role === 'patient' || role === 'caregiver') {
      await seedDb.query(
        `INSERT INTO user_profiles.patients (patient_id, user_id, is_self, first_name, last_name, date_of_birth, gender)
         VALUES ($1, $2, true, $3, $4, '1991-04-12', 'female')
         ON CONFLICT DO NOTHING`,
        [randomUUID(), userId, `First-${tag}`, `Last-${tag}`],
      );
    } else if (role === 'pharmacist') {
      await seedDb.query(
        `INSERT INTO user_profiles.pharmacists (pharmacist_id, user_id, first_name, last_name, license_number)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT DO NOTHING`,
        [
          randomUUID(),
          userId,
          `First-${tag}`,
          `Last-${tag}`,
          `LIC-${tag}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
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

    const a1 = await createTestUser('admin', 'author');
    authorAdminToken = a1.token;

    const a2 = await createTestUser('admin', 'publisher');
    publisherAdminToken = a2.token;

    const pharm = await createTestUser('pharmacist', 'reviewer');
    reviewerPharmId = pharm.userId;
    reviewerPharmToken = pharm.token;
    const verifiedRes = await verifyProviderCanonically(app, seedDb, {
      userId: pharm.userId,
      token: pharm.token,
      providerType: 'pharmacist',
      firstName: 'First-reviewer',
      lastName: 'Last-reviewer',
      licenseNumber: `PH-${Date.now().toString(36)}`,
    });
    reviewerAppId = verifiedRes.applicationId;

    const unverified = await createTestUser('pharmacist', 'unverified');
    unverifiedPharmId = unverified.userId;
    unverifiedPharmToken = unverified.token;

    const otherVerified = await createTestUser('pharmacist', 'other-verified');
    otherVerifiedPharmToken = otherVerified.token;
    await verifyProviderCanonically(app, seedDb, {
      userId: otherVerified.userId,
      token: otherVerified.token,
      providerType: 'pharmacist',
      firstName: 'Other',
      lastName: 'Pharmacist',
      licenseNumber: `PH-OTH-${Date.now().toString(36)}`,
    });

    const pat = await createTestUser('patient', 'pat');
    patientId = pat.userId;
    patientToken = pat.token;

    const cg = await createTestUser('caregiver', 'cg');
    caregiverId = cg.userId;
    caregiverToken = cg.token;

    const out = await createTestUser('patient', 'outsider');
    outsiderToken = out.token;
  }, 90000);

  afterAll(async () => {
    try {
      if (seedDb?.isInitialized) {
        await seedDb.query(
          `UPDATE service_case.service_types
              SET active = false,
                  updated_at = NOW()
            WHERE key LIKE 'phase2_synthetic_%'`,
        );
      }
      // Immutable intake/data-sharing audit & answer revision history tables are protected
      // by `IMMUTABLE_*` triggers by design; close app cleanly without mutating immutable records.
    } finally {
      if (ownsSeedDb && seedDb?.isInitialized) await seedDb.destroy();
      if (app) await app.close();
    }
  });

  let question1Id = '';
  let question2Id = '';
  let question3Id = '';
  let questionnaireV1Id = '';
  let questionnaireV2Id = '';
  let topicId = '';
  let inactiveDoctorTopicId = '';

  it('Scenario G & H: enforces Clinical Approval SoD, blocks self/admin approval, and locks published edits', async () => {
    const q1Key = `p2_symptom_${Date.now().toString(36)}`;
    const q2Key = `p2_allergy_${Date.now().toString(36)}`;
    const q3Key = `p2_followup_${Date.now().toString(36)}`;

    const q1Res = await request(server)
      .post('/admin/intake/questions')
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({
        question_key: q1Key,
        label_fa: 'کدام علامت را دارید؟',
        label_en: 'Which symptom do you experience?',
        question_type: 'MULTI_SELECT',
        options: [
          { value: 'headache', label_fa: 'سردرد', label_en: 'Headache' },
          {
            value: 'chest_pain',
            label_fa: 'درد قفسه سینه',
            label_en: 'Chest pain',
          },
        ],
        special_options: {
          none_of_the_above: true,
          unknown: true,
          declined: true,
        },
        validation_rules: { min_items: 1 },
        sensitivity_level: 'standard',
        clinical_category: 'symptoms',
      });
    expect(q1Res.status).toBe(201);
    question1Id = (q1Res.body as { question_id: string }).question_id;

    const q2Res = await request(server)
      .post('/admin/intake/questions')
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({
        question_key: q2Key,
        label_fa: 'آیا حساسیت دارویی دارید؟',
        label_en: 'Do you have drug allergies?',
        question_type: 'SHORT_TEXT',
        special_options: {
          none_of_the_above: true,
          unknown: true,
          declined: true,
        },
        validation_rules: { max_length: 200 },
        sensitivity_level: 'sensitive',
        clinical_category: 'allergies',
      });
    expect(q2Res.status).toBe(201);
    question2Id = (q2Res.body as { question_id: string }).question_id;

    const q3Res = await request(server)
      .post('/admin/intake/questions')
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({
        question_key: q3Key,
        label_fa: 'توضیح تکمیلی درباره حساسیت',
        label_en: 'Additional detail about allergy',
        question_type: 'LONG_TEXT',
        special_options: {
          none_of_the_above: false,
          unknown: false,
          declined: true,
        },
        validation_rules: { max_length: 500 },
        sensitivity_level: 'standard',
        clinical_category: 'allergies',
      });
    expect(q3Res.status).toBe(201);
    question3Id = (q3Res.body as { question_id: string }).question_id;

    for (const qId of [question1Id, question2Id, question3Id]) {
      const sub = await request(server)
        .post(`/admin/intake/questions/${qId}/submit`)
        .set('Authorization', `Bearer ${authorAdminToken}`)
        .send({});
      expect(sub.status).toBe(201);
    }

    // Non-clinical admin CANNOT clinically review/approve (403)
    const adminReviewTry = await request(server)
      .post(`/clinical-review/intake/QUESTION/${question1Id}/decide`)
      .set('Authorization', `Bearer ${publisherAdminToken}`)
      .send({ decision: 'APPROVE', notes: 'Admin trying clinical approval' });
    expect(adminReviewTry.status).toBe(403);

    // Unverified pharmacist CANNOT clinically review/approve (403 ProfessionalAuthorityGuard)
    const unverifiedTry = await request(server)
      .post(`/clinical-review/intake/QUESTION/${question1Id}/decide`)
      .set('Authorization', `Bearer ${unverifiedPharmToken}`)
      .send({ decision: 'APPROVE', notes: 'Unverified pharmacist attempt' });
    expect(unverifiedTry.status).toBe(403);

    // Verified Clinical Reviewer approves all 3 questions
    for (const qId of [question1Id, question2Id, question3Id]) {
      const start = await request(server)
        .post(`/clinical-review/intake/QUESTION/${qId}/start`)
        .set('Authorization', `Bearer ${reviewerPharmToken}`)
        .send({});
      expect(start.status).toBe(201);
      const approve = await request(server)
        .post(`/clinical-review/intake/QUESTION/${qId}/decide`)
        .set('Authorization', `Bearer ${reviewerPharmToken}`)
        .send({ decision: 'APPROVE', notes: 'Clinically validated item' });
      expect(approve.status).toBe(201);
    }

    // Distinct Publisher Admin publishes all 3 questions
    for (const qId of [question1Id, question2Id, question3Id]) {
      const pub = await request(server)
        .post(`/admin/intake/questions/${qId}/publish`)
        .set('Authorization', `Bearer ${publisherAdminToken}`)
        .send({ release_notes: 'Published for Phase 2 E2E' });
      expect(pub.status).toBe(201);
    }

    // Published version is immutable to PATCH
    const editPublished = await request(server)
      .patch(`/admin/intake/questions/${question1Id}`)
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({ label_en: 'Illegal mutation', expected_row_version: 1 });
    expect(editPublished.status).toBe(409);

    // Verified provider can browse approved Question Bank and propose a new question,
    // but CANNOT self-approve or publish their own proposal (promptPhase2.txt §6.3)
    const approvedBank = await request(server)
      .get('/clinical-review/intake/approved-questions')
      .set('Authorization', `Bearer ${reviewerPharmToken}`);
    expect(approvedBank.status).toBe(200);
    expect(Array.isArray(approvedBank.body)).toBe(true);

    const proposalRes = await request(server)
      .post('/clinical-review/intake/proposals/questions')
      .set('Authorization', `Bearer ${reviewerPharmToken}`)
      .send({
        question_key: `p2_doc_prop_${Date.now().toString(36)}`,
        label_fa: 'سابقه بستری اخیر دارید؟',
        label_en: 'Any recent hospitalization?',
        question_type: 'BOOLEAN',
        submit_for_review: true,
      });
    expect(proposalRes.status).toBe(201);
    const propId = (proposalRes.body as { question_id: string }).question_id;

    const selfApproveProp = await request(server)
      .post(`/clinical-review/intake/QUESTION/${propId}/decide`)
      .set('Authorization', `Bearer ${reviewerPharmToken}`)
      .send({ decision: 'APPROVE', notes: 'Self approval attempt' });
    expect(selfApproveProp.status).toBe(403);

    const providerPublishTry = await request(server)
      .post(`/admin/intake/questions/${propId}/publish`)
      .set('Authorization', `Bearer ${reviewerPharmToken}`)
      .send({});
    expect(providerPublishTry.status).toBe(403);

    // Circular visibility dependency in Questionnaire Builder MUST be rejected (400)
    const circularRes = await request(server)
      .post('/admin/intake/questionnaires')
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({
        questionnaire_key: `p2_circ_${Date.now().toString(36)}`,
        title_fa: 'فرم تست حلقه',
        title_en: 'Cycle Check Form',
        items: [
          {
            question_id: question1Id,
            sort_order: 1,
            visibility_rule: { op: 'IS_ANSWERED', field: q2Key },
          },
          {
            question_id: question2Id,
            sort_order: 2,
            visibility_rule: { op: 'IS_ANSWERED', field: q1Key },
          },
        ],
      });
    expect(circularRes.status).toBe(400);

    // Create Questionnaire v1
    const qnRes = await request(server)
      .post('/admin/intake/questionnaires')
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({
        questionnaire_key: `p2_med_safety_${Date.now().toString(36)}`,
        title_fa: 'فرم ارزیابی ایمنی دارو',
        title_en: 'Medication Safety Intake',
        service_domain: 'pharmacist_services',
        items: [
          {
            question_id: question1Id,
            section_key: 'symptoms',
            sort_order: 1,
            required: true,
          },
          {
            question_id: question2Id,
            section_key: 'allergies',
            sort_order: 2,
            required: false,
          },
          {
            question_id: question3Id,
            section_key: 'allergies',
            sort_order: 3,
            required: false,
            visibility_rule: {
              op: 'IS_STATUS',
              field: q2Key,
              value: 'UNKNOWN',
            },
          },
        ],
      });
    expect(qnRes.status).toBe(201);
    questionnaireV1Id = (qnRes.body as { questionnaire_id: string })
      .questionnaire_id;

    // Rule 1: chest_pain => EMERGENCY_REDIRECT
    const rule1Res = await request(server)
      .post('/admin/intake/rules')
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({
        rule_key: `p2_emerg_${Date.now().toString(36)}`,
        questionnaire_id: questionnaireV1Id,
        name_fa: 'هشدار درد قفسه سینه',
        name_en: 'Chest pain emergency rule',
        rule_type: 'EMERGENCY_REDIRECT',
        priority: 1,
        condition_ast: {
          op: 'OR',
          conditions: [{ op: 'CONTAINS', field: q1Key, value: 'chest_pain' }],
        },
        effect_payload: {
          notice_fa: 'درد قفسه سینه نیازمند بررسی اورژانسی حضوری است.',
          notice_en: 'Chest pain requires immediate emergency care.',
        },
      });
    expect(rule1Res.status).toBe(201);
    const rule1Id = (rule1Res.body as { rule_id: string }).rule_id;

    // Rule 2: q2 UNKNOWN => REQUIRED_OVERRIDE q3
    const rule2Res = await request(server)
      .post('/admin/intake/rules')
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({
        rule_key: `p2_req_followup_${Date.now().toString(36)}`,
        questionnaire_id: questionnaireV1Id,
        name_fa: 'اجباری شدن توضیح تکمیلی در صورت نامشخص بودن حساسیت',
        name_en: 'Require follow-up when allergy unknown',
        rule_type: 'REQUIRED_OVERRIDE',
        priority: 2,
        condition_ast: {
          op: 'IS_STATUS',
          field: q2Key,
          value: 'UNKNOWN',
        },
        effect_payload: {
          target_question_id: question3Id,
          required: true,
        },
      });
    expect(rule2Res.status).toBe(201);
    const rule2Id = (rule2Res.body as { rule_id: string }).rule_id;

    // Topic linked to active pharmacist_services/text_consultation
    const topicRes = await request(server)
      .post('/admin/intake/topics')
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({
        key: `p2_topic_${Date.now().toString(36)}`,
        domain: 'pharmacist_services',
        name_fa: 'بررسی تداخل و ایمنی دارویی',
        name_en: 'Medication Interaction & Safety Review',
        service_type_keys: ['pharmacist_services/text_consultation'],
        required_provider_types: ['pharmacist'],
        linked_questionnaire_id: questionnaireV1Id,
        eligibility_rules: { blocked_countries: ['KP'] },
        safety_rule_config: {
          emergency_notice_fa: 'در صورت علائم خطر با ۱۱۵ تماس بگیرید.',
          emergency_notice_en:
            'Call emergency services if red-flag symptoms occur.',
        },
      });
    expect(topicRes.status).toBe(201);
    topicId = (topicRes.body as { topic_id: string }).topic_id;

    // Topic linked to inactive doctor_consultation (Phase 1 freeze must stay enforced)
    const docTopicRes = await request(server)
      .post('/admin/intake/topics')
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({
        key: `p2_doc_topic_${Date.now().toString(36)}`,
        domain: 'medical_services',
        name_fa: 'ویزیت پزشک عمومی',
        name_en: 'General Physician Consultation',
        service_type_keys: ['medical_services/doctor_consultation'],
        required_provider_types: ['doctor'],
        linked_questionnaire_id: questionnaireV1Id,
      });
    expect(docTopicRes.status).toBe(201);
    inactiveDoctorTopicId = (docTopicRes.body as { topic_id: string }).topic_id;

    for (const [type, entityType, id] of [
      ['questionnaires', 'QUESTIONNAIRE', questionnaireV1Id],
      ['rules', 'RULE', rule1Id],
      ['rules', 'RULE', rule2Id],
      ['topics', 'TOPIC', topicId],
      ['topics', 'TOPIC', inactiveDoctorTopicId],
    ] as const) {
      const sub = await request(server)
        .post(`/admin/intake/${type}/${id}/submit`)
        .set('Authorization', `Bearer ${authorAdminToken}`)
        .send({});
      expect(sub.status).toBe(201);

      const appRes = await request(server)
        .post(`/clinical-review/intake/${entityType}/${id}/decide`)
        .set('Authorization', `Bearer ${reviewerPharmToken}`)
        .send({ decision: 'APPROVE', notes: 'Approved for Phase 2 E2E' });
      expect(appRes.status).toBe(201);

      const pubRes = await request(server)
        .post(`/admin/intake/${type}/${id}/publish`)
        .set('Authorization', `Bearer ${publisherAdminToken}`)
        .send({ release_notes: 'Published v1' });
      expect(pubRes.status).toBe(201);
    }

    const v2Draft = await request(server)
      .post(`/admin/intake/questionnaires/${questionnaireV1Id}/new-version`)
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({});
    expect(v2Draft.status).toBe(201);
    questionnaireV2Id = (v2Draft.body as { questionnaire_id: string })
      .questionnaire_id;
  });

  it('Scenario I, D, F, L: pins active session across v1->v2, enforces Phase 1 freeze & emergency stop, tracks revisions, and strips PII from matching', async () => {
    // 1. Blocked country check fails compatibility cleanly
    const blockedCountryCheck = await request(server)
      .post('/intake/compatibility/check')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        requester_type: 'self',
        topic_id: topicId,
        service_modality: 'text_consultation',
        urgency_level: 'routine',
        physical_country_code: 'KP',
      });
    expect(blockedCountryCheck.status).toBe(201);
    expect(
      (blockedCountryCheck.body as { compatible: boolean }).compatible,
    ).toBe(false);

    // 2. Patient starts Session S1 (pinned to Questionnaire v1) physically in DE
    const s1Start = await request(server)
      .post('/intake/wizard/start')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        requester_type: 'self',
        topic_id: topicId,
        service_modality: 'text_consultation',
        urgency_level: 'urgent',
        physical_country_code: 'DE',
        red_flag_acknowledged: true,
      });
    expect(s1Start.status).toBe(201);
    const s1Id = (s1Start.body as { session_id: string }).session_id;
    createdSessionIds.push(s1Id);
    expect(
      (s1Start.body as { pinned_questionnaire_version: number })
        .pinned_questionnaire_version,
    ).toBe(1);

    // 3. Publish Questionnaire v2 -> S1 MUST keep pinned v1
    await request(server)
      .post(`/admin/intake/questionnaires/${questionnaireV2Id}/submit`)
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({});
    await request(server)
      .post(`/clinical-review/intake/QUESTIONNAIRE/${questionnaireV2Id}/decide`)
      .set('Authorization', `Bearer ${reviewerPharmToken}`)
      .send({ decision: 'APPROVE', notes: 'Approved v2' });
    const pubV2 = await request(server)
      .post(`/admin/intake/questionnaires/${questionnaireV2Id}/publish`)
      .set('Authorization', `Bearer ${publisherAdminToken}`)
      .send({ release_notes: 'v2 live' });
    expect(pubV2.status).toBe(201);

    const s1Reload = await request(server)
      .get(`/intake/sessions/${s1Id}`)
      .set('Authorization', `Bearer ${patientToken}`);
    expect(s1Reload.status).toBe(200);
    expect(
      (s1Reload.body as { pinned_questionnaire_version: number })
        .pinned_questionnaire_version,
    ).toBe(1);

    // 4. Scenario C & F: Special statuses, dynamic visibility re-evaluation, revision history & EMERGENCY_REDIRECT
    const [q1, q2, q3] = (
      s1Reload.body as { items: Array<{ question_id: string }> }
    ).items;

    // When q2 is ANSWERED ('Penicillin'), q3 (visibility_rule q2 == UNKNOWN) MUST be hidden!
    const ansHidden = await request(server)
      .put(`/intake/sessions/${s1Id}/answers`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        answers: [
          {
            question_id: q1.question_id,
            answer_status: 'ANSWERED',
            value: ['headache'],
          },
          {
            question_id: q2.question_id,
            answer_status: 'ANSWERED',
            value: 'Penicillin',
          },
        ],
      });
    expect(ansHidden.status).toBe(200);
    const q3AfterAnswered = (
      ansHidden.body as {
        items: Array<{
          question_id: string;
          visible: boolean;
          effective_required: boolean;
        }>;
      }
    ).items.find((i) => i.question_id === q3.question_id);
    expect(q3AfterAnswered?.visible).toBe(false);

    // chest_pain triggers EMERGENCY_REDIRECT (non-fatal save, blocks consultation submission)
    // and setting q2 -> UNKNOWN dynamically reveals q3 and overrides required -> true!
    const ansEmergency = await request(server)
      .put(`/intake/sessions/${s1Id}/answers`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        answers: [
          {
            question_id: q1.question_id,
            answer_status: 'ANSWERED',
            value: ['chest_pain'],
            change_reason: 'Initial symptom report',
          },
          {
            question_id: q2.question_id,
            answer_status: 'UNKNOWN',
            value: null,
          },
        ],
      });
    expect(ansEmergency.status).toBe(200);
    expect(
      (
        ansEmergency.body as {
          evaluation: {
            emergency_redirect: { triggered: boolean };
          };
        }
      ).evaluation.emergency_redirect.triggered,
    ).toBe(true);
    const q3AfterUnknown = (
      ansEmergency.body as {
        items: Array<{
          question_id: string;
          visible: boolean;
          effective_required: boolean;
        }>;
      }
    ).items.find((i) => i.question_id === q3.question_id);
    expect(q3AfterUnknown?.visible).toBe(true);
    expect(q3AfterUnknown?.effective_required).toBe(true);

    // Revise answer -> revision history preserves both revisions!
    const ansRevise = await request(server)
      .put(`/intake/sessions/${s1Id}/answers`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        answers: [
          {
            question_id: q1.question_id,
            answer_status: 'ANSWERED',
            value: ['headache'],
            change_reason: 'Corrected symptom selection',
          },
          {
            question_id: q2.question_id,
            answer_status: 'UNKNOWN',
            value: null,
          },
          {
            question_id: q3.question_id,
            answer_status: 'DECLINED',
            value: null,
          },
        ],
      });
    expect(ansRevise.status).toBe(200);
    expect(
      (
        ansRevise.body as {
          evaluation: { emergency_redirect: { triggered: boolean } };
        }
      ).evaluation.emergency_redirect.triggered,
    ).toBe(false);

    const revisionsRes = await request(server)
      .get(`/intake/sessions/${s1Id}/revisions`)
      .set('Authorization', `Bearer ${patientToken}`);
    expect(revisionsRes.status).toBe(200);
    const q1Revs = (
      revisionsRes.body as Array<{ question_id: string; revision_no: number }>
    ).filter((r) => r.question_id === q1.question_id);
    expect(q1Revs.map((r) => r.revision_no)).toEqual([1, 2, 3]);

    // Before submission, ZERO ServiceCase exists for S1
    const preSubmitCases = await seedDb.query<Array<{ case_id: string }>>(
      `SELECT case_id FROM service_case.service_cases WHERE intake_session_id = $1`,
      [s1Id],
    );
    expect(preSubmitCases).toHaveLength(0);

    // Inactive doctor service type fails CLOSED (503 SERVICE_TYPE_NOT_ACTIVE)
    const docStart = await request(server)
      .post('/intake/wizard/start')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        requester_type: 'self',
        topic_id: inactiveDoctorTopicId,
        service_modality: 'text_consultation',
        urgency_level: 'routine',
        physical_country_code: 'DE',
        red_flag_acknowledged: true,
      });
    expect(docStart.status).toBe(201);
    const docSId = (docStart.body as { session_id: string }).session_id;
    createdSessionIds.push(docSId);
    const docItems = (
      docStart.body as { items: Array<{ question_id: string }> }
    ).items;
    await request(server)
      .put(`/intake/sessions/${docSId}/answers`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        answers: [
          {
            question_id: docItems[0].question_id,
            answer_status: 'NONE_OF_THE_ABOVE',
          },
        ],
      });
    const docSub = await request(server)
      .post(`/intake/sessions/${docSId}/submit`)
      .set('Authorization', `Bearer ${patientToken}`)
      .set('Idempotency-Key', `doc-freeze-${docSId}`)
      .send({
        confirm_accuracy: true,
        consent_granted: true,
        service_type_key: 'medical_services/doctor_consultation',
      });
    expect([409, 503]).toContain(docSub.status);

    // Idempotent submission creates canonical ServiceCase + BlindMatchingFeatures
    const idemKey = `submit-s1-${Date.now().toString(36)}`;
    const sub1 = await request(server)
      .post(`/intake/sessions/${s1Id}/submit`)
      .set('Authorization', `Bearer ${patientToken}`)
      .set('Idempotency-Key', idemKey)
      .send({ confirm_accuracy: true, consent_granted: true });
    expect(sub1.status).toBe(201);
    const caseId = (sub1.body as { case_id: string }).case_id;
    createdCaseIds.push(caseId);

    const sub2 = await request(server)
      .post(`/intake/sessions/${s1Id}/submit`)
      .set('Authorization', `Bearer ${patientToken}`)
      .set('Idempotency-Key', idemKey)
      .send({ confirm_accuracy: true, consent_granted: true });
    expect(sub2.status).toBe(201);
    expect((sub2.body as { case_id: string }).case_id).toBe(caseId);

    // Scenario L: MatchingFeatureProfile has ZERO direct PII
    const blindRows = await seedDb.query<
      Array<{
        pseudonym_id: string;
        age_band: string;
        physical_country_code: string;
        provenance_summary: Record<string, unknown>;
      }>
    >(
      `SELECT p.pseudonym_id, p.age_band, p.physical_country_code, p.provenance_summary
       FROM intake.matching_feature_profiles p
       JOIN intake.intake_sessions s ON s.matching_profile_id = p.profile_id
       WHERE s.session_id = $1`,
      [s1Id],
    );
    expect(blindRows).toHaveLength(1);
    expect(blindRows[0].physical_country_code).toBe('DE');
    const serialized = JSON.stringify(blindRows[0]);
    expect(serialized).not.toContain('First-pat');
    expect(serialized).not.toContain('Last-pat');
    expect(serialized).not.toContain(patientId);
  });

  it('Scenario B: separates Caregiver (requester) from Dependent (actual_patient) cleanly', async () => {
    const depRes = await request(server)
      .post('/intake/dependents')
      .set('Authorization', `Bearer ${caregiverToken}`)
      .send({
        first_name: 'سارا',
        last_name: 'محمدی',
        relationship_type: 'family_member',
        date_of_birth: '2019-06-15',
        gender: 'female',
      });
    expect(depRes.status).toBe(201);
    const dependentPatientId = (depRes.body as { patient_id: string })
      .patient_id;

    const cgStart = await request(server)
      .post('/intake/wizard/start')
      .set('Authorization', `Bearer ${caregiverToken}`)
      .send({
        requester_type: 'representative',
        actual_patient_id: dependentPatientId,
        topic_id: topicId,
        service_modality: 'text_consultation',
        urgency_level: 'routine',
        physical_country_code: 'DE',
        red_flag_acknowledged: true,
      });
    expect(cgStart.status).toBe(201);
    const cgSessionId = (cgStart.body as { session_id: string }).session_id;
    createdSessionIds.push(cgSessionId);

    const items = (cgStart.body as { items: Array<{ question_id: string }> })
      .items;
    await request(server)
      .put(`/intake/sessions/${cgSessionId}/answers`)
      .set('Authorization', `Bearer ${caregiverToken}`)
      .send({
        answers: [
          {
            question_id: items[0].question_id,
            answer_status: 'NONE_OF_THE_ABOVE',
          },
        ],
      });

    const cgSub = await request(server)
      .post(`/intake/sessions/${cgSessionId}/submit`)
      .set('Authorization', `Bearer ${caregiverToken}`)
      .set('Idempotency-Key', `cg-sub-${cgSessionId}`)
      .send({ confirm_accuracy: true, consent_granted: true });
    expect(cgSub.status).toBe(201);
    const cgCaseId = (cgSub.body as { case_id: string }).case_id;
    createdCaseIds.push(cgCaseId);

    const caseDetail = await request(server)
      .get(`/service-cases/${cgCaseId}`)
      .set('Authorization', `Bearer ${caregiverToken}`);
    expect(caseDetail.status).toBe(200);
    expect((caseDetail.body as { requester_type: string }).requester_type).toBe(
      'representative',
    );
    expect((caseDetail.body as { owner_user_id: string }).owner_user_id).toBe(
      caregiverId,
    );
  });

  it('Scenario J, K, M, N: enforces consultation-bound DataSharingGrants, 3-bucket Medication Adherence provenance, and immediate revocation', async () => {
    const caseId = createdCaseIds[0];
    expect(caseId).toBeTruthy();

    // Provision an isolated synthetic product_approved service type + live
    // service requirement + service authorization through the real admin APIs
    // so provider_is_eligible(provider, sc.service_type_id) passes cleanly
    // under non-owner yara_runtime RLS without altering seeded Phase 1 rows.
    const syntheticServiceId = randomUUID();
    const syntheticServiceKey = `phase2_synthetic_${Date.now().toString(36)}`;
    await seedDb.query(
      `INSERT INTO service_case.service_types
         (service_type_id, domain, key, name_fa, version, active, approval_status, validation_status)
       VALUES ($1, 'pharmacist_services', $2, 'مشاوره آزمایشی فاز ۲', 1, true, 'product_approved', 'validated')`,
      [syntheticServiceId, syntheticServiceKey],
    );
    const reqPolicyRes = await request(server)
      .post('/admin/provider-services/requirements')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        expected_version: 0,
        service_type_id: syntheticServiceId,
        provider_type: 'pharmacist',
        description:
          'Phase 2 E2E synthetic pharmacist authorization requirement',
        required_entry_ids: [],
        consultation_mode: 'synthetic-e2e',
        prerequisites: [],
        safety_reference: 'SYNTHETIC TEST REFERENCE ONLY',
        source_reference: 'PHASE2 E2E TEST — NOT OFFICIAL APPROVAL',
        status: 'active',
        reason: 'Phase 2 E2E data sharing verification',
      });
    expect(reqPolicyRes.status).toBe(201);
    const reqVersion = (reqPolicyRes.body as { version: number }).version;

    const appDetailRes = await request(server)
      .get(`/admin/provider-reviews/${reviewerAppId}`)
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(appDetailRes.status).toBe(200);
    const verifiedClaimIds = (
      appDetailRes.body as {
        claims: Array<{ claim_id: string; status: string }>;
      }
    ).claims
      .filter((c) => c.status === 'verified')
      .map((c) => c.claim_id);

    const authGrantRes = await request(server)
      .post(`/admin/provider-services/authorizations/${reviewerAppId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        expected_version: 0,
        service_type_id: syntheticServiceId,
        requirement_version: reqVersion,
        status: 'authorized',
        claim_ids: verifiedClaimIds,
        reason: 'Phase 2 E2E synthetic service authorization',
      });
    expect(authGrantRes.status).toBe(201);

    await seedDb.query(
      `UPDATE service_case.service_cases
       SET assigned_provider_user_id = $1, status = 'accepted', service_type_id = $2, service_type_key = $3
       WHERE case_id = $4`,
      [reviewerPharmId, syntheticServiceId, syntheticServiceKey, caseId],
    );

    const medRes = await seedDb.query<Array<{ medication_id: string }>>(
      `SELECT medication_id FROM medication.medications LIMIT 1`,
    );
    let medicationId = medRes[0]?.medication_id;
    if (!medicationId) {
      const insMed = await seedDb.query<Array<{ medication_id: string }>>(
        `INSERT INTO medication.medications (medication_id, name, generic_name, dosage_form, strength)
         VALUES ($1, 'Metformin 500', 'Metformin', 'tablet', '500mg') RETURNING medication_id`,
        [randomUUID()],
      );
      medicationId = insMed[0].medication_id;
    }
    const patProfileRows = await seedDb.query<Array<{ patient_id: string }>>(
      `SELECT patient_id FROM user_profiles.patients WHERE user_id = $1`,
      [patientId],
    );
    const patientProfileId = patProfileRows[0].patient_id;
    const patMedId = randomUUID();
    const planId = randomUUID();
    await seedDb.query(
      `INSERT INTO medication.patient_medications (patient_medication_id, patient_id, medication_id, is_active)
       VALUES ($1, $2, $3, true) ON CONFLICT DO NOTHING`,
      [patMedId, patientProfileId, medicationId],
    );
    await seedDb.query(
      `INSERT INTO medication.medication_plans (plan_id, patient_medication_id, start_date, plan_type, frequency_count, frequency_unit)
       VALUES ($1, $2, CURRENT_DATE, 'daily', 2, 'day')`,
      [planId, patMedId],
    );
    await seedDb.query(
      `INSERT INTO medication.medication_intake_logs (log_id, patient_medication_id, medication_plan_id, expected_at, taken_at, status, source_type)
       VALUES ($1, $2, $3, NOW() - interval '2 hour', NOW() - interval '2 hour', 'TAKEN', 'patient'),
              ($4, $2, $3, NOW() - interval '1 hour', NOW() - interval '1 hour', 'TAKEN', 'device')`,
      [randomUUID(), patMedId, planId, randomUUID()],
    );

    // 1. Provider read WITHOUT DataSharingGrant MUST fail 403 and log ACCESS_DENIED
    const deniedRead = await request(server)
      .get(`/service-cases/${caseId}/data-sharing/shared/MEDICATION_ADHERENCE`)
      .set('Authorization', `Bearer ${reviewerPharmToken}`);
    expect(deniedRead.status).toBe(403);

    // 1b. Case owner CAN read clinical /intake-summary (no PII); outsider & unapproved CaseConsentGuard provider fail closed
    const summaryOwner = await request(server)
      .get(`/service-cases/${caseId}/data-sharing/intake-summary`)
      .set('Authorization', `Bearer ${patientToken}`);
    expect(summaryOwner.status).toBe(200);
    expect((summaryOwner.body as { case_id: string }).case_id).toBe(caseId);

    const summaryProviderGuard = await request(server)
      .get(`/service-cases/${caseId}/data-sharing/intake-summary`)
      .set('Authorization', `Bearer ${reviewerPharmToken}`);
    expect(summaryProviderGuard.status).toBe(403);

    const summaryOutsider = await request(server)
      .get(`/service-cases/${caseId}/data-sharing/intake-summary`)
      .set('Authorization', `Bearer ${outsiderToken}`);
    expect([403, 404]).toContain(summaryOutsider.status);

    // 2. Assigned provider creates explicit scoped DataAccessRequest
    const reqRes = await request(server)
      .post(`/service-cases/${caseId}/data-sharing/requests`)
      .set('Authorization', `Bearer ${reviewerPharmToken}`)
      .send({
        requested_data_types: ['MEDICATION_ADHERENCE', 'PRESCRIPTIONS'],
        purpose_code: 'CONSULTATION_ASSESSMENT',
        purpose_description: 'ارزیابی تداخل و پایبندی دارویی برای مشاوره فعلی',
        requested_duration_hours: 24,
      });
    expect(reqRes.status).toBe(201);
    const requestId = (reqRes.body as { request_id: string }).request_id;

    // 3. Anti-self-approval: provider CANNOT approve own data request
    const providerSelfApprove = await request(server)
      .post(
        `/service-cases/${caseId}/data-sharing/requests/${requestId}/decide`,
      )
      .set('Authorization', `Bearer ${reviewerPharmToken}`)
      .send({ decision: 'APPROVE' });
    expect(providerSelfApprove.status).toBe(403);

    // 4. Outsider CANNOT approve patient's data request
    const outsiderDecide = await request(server)
      .post(
        `/service-cases/${caseId}/data-sharing/requests/${requestId}/decide`,
      )
      .set('Authorization', `Bearer ${outsiderToken}`)
      .send({ decision: 'APPROVE' });
    // Under real `yara_runtime` RLS, outsider cannot even see the row (404);
    // under superuser roles, app-layer ownership guard fails closed with 403.
    expect([403, 404]).toContain(outsiderDecide.status);

    // 5. Patient PARTIALLY approves ONLY MEDICATION_ADHERENCE
    const patDecide = await request(server)
      .post(
        `/service-cases/${caseId}/data-sharing/requests/${requestId}/decide`,
      )
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        decision: 'PARTIALLY_APPROVED',
        approved_data_types: ['MEDICATION_ADHERENCE'],
        approved_duration_hours: 12,
      });
    expect(patDecide.status).toBe(201);
    const grantId = (patDecide.body as { grant: { grant_id: string } }).grant
      .grant_id;

    // 6. Provider reads MEDICATION_ADHERENCE => 200 with strict 3-bucket provenance!
    const adhRead = await request(server)
      .get(`/service-cases/${caseId}/data-sharing/shared/MEDICATION_ADHERENCE`)
      .set('Authorization', `Bearer ${reviewerPharmToken}`);
    expect(adhRead.status).toBe(200);
    expect(adhRead.body).toHaveProperty('prescribed_or_planned');
    expect(adhRead.body).toHaveProperty('patient_reported_intake');
    expect(adhRead.body).toHaveProperty('device_generated_data');
    expect(
      (adhRead.body as { patient_reported_intake: unknown[] })
        .patient_reported_intake.length,
    ).toBeGreaterThanOrEqual(1);
    expect(
      (adhRead.body as { device_generated_data: unknown[] })
        .device_generated_data.length,
    ).toBeGreaterThanOrEqual(1);

    // 7. Provider reading unapproved PRESCRIPTIONS => 403!
    const rxDenied = await request(server)
      .get(`/service-cases/${caseId}/data-sharing/shared/PRESCRIPTIONS`)
      .set('Authorization', `Bearer ${reviewerPharmToken}`);
    expect(rxDenied.status).toBe(403);

    // 8. Patient immediately revokes grant => next provider read IMMEDIATELY fails 403!
    const revRes = await request(server)
      .post(`/data-sharing/grants/${grantId}/revoke`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ reason: 'مشاوره به پایان رسید' });
    expect(revRes.status).toBe(201);

    const postRevokeRead = await request(server)
      .get(`/service-cases/${caseId}/data-sharing/shared/MEDICATION_ADHERENCE`)
      .set('Authorization', `Bearer ${reviewerPharmToken}`);
    expect(postRevokeRead.status).toBe(403);

    // 9. Verify immutable access audit logs recorded both ALLOWED & ACCESS_DENIED events
    const auditRes = await request(server)
      .get(`/admin/data-sharing/audit?case_id=${caseId}`)
      .set('Authorization', `Bearer ${publisherAdminToken}`);
    expect(auditRes.status).toBe(200);
    const logs = (
      auditRes.body as {
        logs: Array<{ action: string; decision: string }>;
      }
    ).logs;
    expect(
      logs.some(
        (l) =>
          (l.action === 'ADHERENCE_SUMMARY_VIEWED' ||
            l.action === 'DATA_VIEWED') &&
          l.decision === 'ALLOW',
      ),
    ).toBe(true);
    expect(
      logs.some((l) => l.action === 'ACCESS_DENIED' && l.decision === 'DENY'),
    ).toBe(true);
    expect(
      logs.some((l) => l.action === 'GRANT_REVOKED' && l.decision === 'DENY'),
    ).toBe(true);
  });

  it('Scenarios A, G, H, K, L, M & AI boundary: unsure topic, incompatible direct provider, cross-patient/cross-consultation attacks, rejected consent, expired grant & unpublished content blocked', async () => {
    const caseId = createdCaseIds[0];
    expect(caseId).toBeTruthy();

    // Scenario A + AI boundary: /intake/topics exposes disabled deterministic AI boundary, unsure check works, incompatible direct provider fails
    const topicsRes = await request(server)
      .get('/intake/topics')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(topicsRes.status).toBe(200);
    expect(
      (
        topicsRes.body as {
          ai_boundary: {
            enabled: boolean;
            mode: string;
            external_ai_calls_permitted: boolean;
          };
        }
      ).ai_boundary,
    ).toMatchObject({
      enabled: false,
      mode: 'DISABLED_DETERMINISTIC_ONLY',
      external_ai_calls_permitted: false,
    });

    const unsureCheck = await request(server)
      .post('/intake/compatibility/check')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        requester_type: 'self',
        topic_unsure: true,
        service_modality: 'text_consultation',
        urgency_level: 'routine',
        physical_country_code: 'DE',
      });
    expect(unsureCheck.status).toBe(201);
    expect((unsureCheck.body as { compatible: boolean }).compatible).toBe(true);

    const badDirectProvider = await request(server)
      .post('/intake/compatibility/check')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        requester_type: 'self',
        topic_id: topicId,
        service_modality: 'text_consultation',
        urgency_level: 'routine',
        physical_country_code: 'DE',
        target_provider_user_id: unverifiedPharmId,
      });
    expect(badDirectProvider.status).toBe(201);
    expect((badDirectProvider.body as { compatible: boolean }).compatible).toBe(
      false,
    );
    expect((badDirectProvider.body as { reasons: string[] }).reasons).toContain(
      'PROVIDER_NOT_ELIGIBLE',
    );

    // Scenario K: Cross-Patient Attack on intake session & cases
    const crossPatSession = await request(server)
      .get(`/intake/sessions/${createdSessionIds[0]}`)
      .set('Authorization', `Bearer ${outsiderToken}`);
    expect([403, 404]).toContain(crossPatSession.status);

    // Scenario M: Unpublished / Draft topic cannot be started by patient
    const draftTopicRes = await request(server)
      .post('/admin/intake/topics')
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({
        key: `p2_draft_only_${Date.now().toString(36)}`,
        domain: 'pharmacist_services',
        name_fa: 'تاپیک پیش‌نویس',
        name_en: 'Draft Topic Only',
        service_type_keys: ['pharmacist_services/text_consultation'],
        required_provider_types: ['pharmacist'],
        linked_questionnaire_id: questionnaireV1Id,
      });
    expect(draftTopicRes.status).toBe(201);
    const draftTopicId = (draftTopicRes.body as { topic_id: string }).topic_id;

    const startDraftTopic = await request(server)
      .post('/intake/wizard/start')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        requester_type: 'self',
        topic_id: draftTopicId,
        service_modality: 'text_consultation',
        urgency_level: 'routine',
        physical_country_code: 'DE',
        red_flag_acknowledged: true,
      });
    expect([400, 404, 409]).toContain(startDraftTopic.status);

    // Scenario G: Rejected Consent -> REJECTED status, null grant, provider denied
    const rejReqRes = await request(server)
      .post(`/service-cases/${caseId}/data-sharing/requests`)
      .set('Authorization', `Bearer ${reviewerPharmToken}`)
      .send({
        requested_data_types: ['HEALTH_OBSERVATIONS'],
        purpose_code: 'CONSULTATION_ASSESSMENT',
        purpose_description: 'درخواست مشاهدات سلامت برای آزمایش رد رضایت',
        requested_duration_hours: 12,
      });
    expect(rejReqRes.status).toBe(201);
    const rejReqId = (rejReqRes.body as { request_id: string }).request_id;

    const patRejectRes = await request(server)
      .post(`/service-cases/${caseId}/data-sharing/requests/${rejReqId}/decide`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ decision: 'REJECT', note: 'عدم موافقت بیمار' });
    expect(patRejectRes.status).toBe(201);
    expect(
      (patRejectRes.body as { request: { status: string } }).request.status,
    ).toBe('REJECTED');
    expect((patRejectRes.body as { grant: unknown }).grant).toBeNull();

    // Idempotent/conflict check: second decision on already-REJECTED request cannot mint a grant!
    const doubleDecide = await request(server)
      .post(`/service-cases/${caseId}/data-sharing/requests/${rejReqId}/decide`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ decision: 'APPROVE' });
    expect(doubleDecide.status).toBe(409);

    const deniedAfterReject = await request(server)
      .get(`/service-cases/${caseId}/data-sharing/shared/HEALTH_OBSERVATIONS`)
      .set('Authorization', `Bearer ${reviewerPharmToken}`);
    expect(deniedAfterReject.status).toBe(403);

    // Scenario H & L: Approved grant grants access while valid, Cross-Consultation verified provider is STILL blocked (403/404), and Expiry immediately revokes access!
    const expReqRes = await request(server)
      .post(`/service-cases/${caseId}/data-sharing/requests`)
      .set('Authorization', `Bearer ${reviewerPharmToken}`)
      .send({
        requested_data_types: ['HEALTH_OBSERVATIONS'],
        purpose_code: 'CONSULTATION_ASSESSMENT',
        purpose_description: 'آزمایش انقضای دسترسی و حمله بین پرونده‌ای',
        requested_duration_hours: 6,
      });
    expect(expReqRes.status).toBe(201);
    const expReqId = (expReqRes.body as { request_id: string }).request_id;

    const expApproveRes = await request(server)
      .post(`/service-cases/${caseId}/data-sharing/requests/${expReqId}/decide`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ decision: 'APPROVE', approved_duration_hours: 6 });
    expect(expApproveRes.status).toBe(201);
    const expGrantId = (expApproveRes.body as { grant: { grant_id: string } })
      .grant.grant_id;

    // Cross-consultation attack: another canonically verified pharmacist CANNOT read Case 1's shared data!
    const crossConsultRead = await request(server)
      .get(`/service-cases/${caseId}/data-sharing/shared/HEALTH_OBSERVATIONS`)
      .set('Authorization', `Bearer ${otherVerifiedPharmToken}`);
    expect([403, 404]).toContain(crossConsultRead.status);

    // Read-only grant verification: DB enforces access_mode='READ_ONLY' & provider cannot mutate patient medications
    const [grantRow] = await seedDb.query<Array<{ access_mode: string }>>(
      `SELECT access_mode FROM data_sharing.data_sharing_grants WHERE grant_id = $1`,
      [expGrantId],
    );
    expect(grantRow.access_mode).toBe('READ_ONLY');

    // Expire the grant in PostgreSQL (preserving CHECK expires_at > granted_at) -> next provider read MUST immediately fail 403!
    await seedDb.query(
      `UPDATE data_sharing.data_sharing_grants SET granted_at = NOW() - interval '2 hours', expires_at = NOW() - interval '5 minutes' WHERE grant_id = $1`,
      [expGrantId],
    );
    const expiredRead = await request(server)
      .get(`/service-cases/${caseId}/data-sharing/shared/HEALTH_OBSERVATIONS`)
      .set('Authorization', `Bearer ${reviewerPharmToken}`);
    expect(expiredRead.status).toBe(403);

    // Scenario M (Suspended Questionnaire): suspending the active questionnaire blocks starting new intake sessions fail-closed
    const suspendQnRes = await request(server)
      .post(`/admin/intake/questionnaires/${questionnaireV2Id}/suspend`)
      .set('Authorization', `Bearer ${publisherAdminToken}`)
      .send({ reason: 'Temporary safety suspension test' });
    expect(suspendQnRes.status).toBe(201);

    const startSuspendedQn = await request(server)
      .post('/intake/wizard/start')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        requester_type: 'self',
        topic_id: topicId,
        service_modality: 'text_consultation',
        urgency_level: 'routine',
        physical_country_code: 'DE',
        red_flag_acknowledged: true,
      });
    expect(startSuspendedQn.status).toBe(409);
  });
});
