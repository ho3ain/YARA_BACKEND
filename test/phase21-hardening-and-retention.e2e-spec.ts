import { INestApplication, ValidationPipe } from '@nestjs/common';
import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import * as bcrypt from 'bcrypt';
import sharp from 'sharp';
import request from 'supertest';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';

import { AppModule } from '../src/app.module';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter';
import { RetentionGovernanceService } from '../src/modules/intake/services/retention-governance.service';
import { ensureSuperAdminReviewer } from './helpers/verified-provider.helper';

const PASS = 'Phase21!Test-2026';
const SALT = '27'.repeat(16);

describe('Phase 2.1 Hardening: Clinical Integrity, Retention Governance, Phase 1 Matching & Guided Attachments (e2e)', () => {
  let app: INestApplication;
  let server: Server;
  let db: DataSource;
  let seedDb: DataSource;
  let ownsSeedDb = false;

  let superAdminToken = '';
  let authorAdminToken = '';
  let publisherAdminToken = '';
  let patientToken = '';
  let patientUserId = '';

  async function createUser(role: string, tag: string) {
    const userId = randomUUID();
    const email = `p21-${tag}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}@test.local`;
    const phone = `+98912${Math.floor(1000000 + Math.random() * 8999999)}`;
    const hash = await bcrypt.hash(PASS + SALT, 4);
    await seedDb.query(
      `INSERT INTO auth.users (user_id, phone_number, email, password_hash, salt, role, status, onboarding_completed, preferred_language)
       VALUES ($1, $2, $3, $4, $5, $6, 'active', true, 'fa')`,
      [userId, phone, email, hash, SALT, role],
    );
    if (role === 'patient') {
      await seedDb.query(
        `INSERT INTO user_profiles.patients (patient_id, user_id, is_self, first_name, last_name, date_of_birth, gender)
         VALUES ($1, $2, true, $3, $4, NULL, 'female')`,
        [randomUUID(), userId, `Pat-${tag}`, `User-${tag}`],
      );
    } else if (role === 'pharmacist') {
      await seedDb.query(
        `INSERT INTO user_profiles.pharmacists (pharmacist_id, user_id, first_name, last_name, license_number)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          randomUUID(),
          userId,
          `Pharm-${tag}`,
          `User-${tag}`,
          `LIC21-${tag}-${Date.now().toString(36)}`,
        ],
      );
    }
    const login = await request(server)
      .post('/auth/login')
      .send({ email, password: PASS });
    if (login.status !== 200) {
      throw new Error(`Login failed for ${role}: ${login.status}`);
    }
    return {
      userId,
      token: (login.body as { access_token: string }).access_token,
    };
  }

  async function verifyProviderWithClaims(opts: {
    userId: string;
    token: string;
    firstName: string;
    lastName: string;
    licenseNumber: string;
    extraClaims: Array<{
      dimension: string;
      value: string;
      catalog_entry_id?: string;
      needDoc?: boolean;
    }>;
  }) {
    await seedDb.query(
      `INSERT INTO auth.provider_registration_channels (user_id, provider_type, channel)
       VALUES ($1, 'pharmacist', 'panel') ON CONFLICT (user_id) DO NOTHING`,
      [opts.userId],
    );
    const initRes = await request(server)
      .post('/provider-registration/me')
      .set('Authorization', `Bearer ${opts.token}`)
      .send({});
    expect([200, 201]).toContain(initRes.status);
    const appId = (initRes.body as { application_id: string }).application_id;
    let version = (initRes.body as { version: number }).version;

    const docIds: Record<string, string> = {};
    for (const [idx, dim] of ['identity', 'credential'].entries()) {
      const buf = await sharp({
        create: {
          width: 48,
          height: 48,
          channels: 3,
          background: { r: 20 + idx * 40, g: 80, b: 140 },
        },
      })
        .png()
        .toBuffer();
      const up = await request(server)
        .post(`/provider-registration/me/documents/${dim}`)
        .set('Authorization', `Bearer ${opts.token}`)
        .set('If-Match', String(version))
        .attach('file', buf, {
          filename: `${dim}.png`,
          contentType: 'image/png',
        });
      expect(up.status).toBe(201);
      version = (up.body as { version: number }).version;
      docIds[dim] = (
        up.body as { document: { document_id: string } }
      ).document.document_id;
    }

    const draftRes = await request(server)
      .patch('/provider-registration/me')
      .set('Authorization', `Bearer ${opts.token}`)
      .send({
        expected_version: version,
        draft: {
          first_name: opts.firstName,
          last_name: opts.lastName,
          license_number: opts.licenseNumber,
          claims: [
            {
              dimension: 'identity',
              value: `${opts.firstName} ${opts.lastName}`,
              document_ids: [docIds.identity],
            },
            {
              dimension: 'credential',
              value: opts.licenseNumber,
              document_ids: [docIds.credential],
            },
            ...opts.extraClaims.map((c) => ({
              dimension: c.dimension,
              value: c.value,
              ...(c.catalog_entry_id
                ? { catalog_entry_id: c.catalog_entry_id }
                : {}),
              document_ids: c.needDoc ? [docIds.credential] : [],
            })),
          ],
        },
      });
    expect(draftRes.status).toBe(200);
    version = (draftRes.body as { version: number }).version;

    const sub = await request(server)
      .post('/provider-registration/me/submit')
      .set('Authorization', `Bearer ${opts.token}`)
      .send({ expected_version: version });
    expect(sub.status).toBe(201);
    version = (sub.body as { version: number }).version;

    const underRev = await request(server)
      .post(`/admin/provider-reviews/${appId}/decisions`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        expected_version: version,
        state: 'UNDER_REVIEW',
        reason: 'Phase 2.1 E2E review',
        evidence_source: 'Uploaded test documents',
      });
    expect(underRev.status).toBe(201);
    version = (underRev.body as { version: number }).version;

    const det = await request(server)
      .get(`/admin/provider-reviews/${appId}`)
      .set('Authorization', `Bearer ${superAdminToken}`);
    const claims = (
      det.body as {
        claims: Array<{ claim_id: string; version: number; dimension: string }>;
      }
    ).claims;
    const validFrom = new Date(Date.now() - 60_000).toISOString();

    const appDec = await request(server)
      .post(`/admin/provider-reviews/${appId}/decisions`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        expected_version: version,
        state: 'APPROVED',
        reason: 'Phase 2.1 verified claims',
        evidence_source: 'Verified documents',
        claim_decisions: claims.map((c) => {
          const isSelfDecl = [
            'practice_location',
            'declared_area',
            'experience',
            'language',
          ].includes(c.dimension);
          return {
            claim_id: c.claim_id,
            expected_version: c.version,
            status: isSelfDecl ? 'self_declared' : 'verified',
            ...(isSelfDecl ? {} : { valid_from: validFrom }),
          };
        }),
      });
    expect(appDec.status).toBe(201);

    const pubProfile = await request(server)
      .patch('/provider/public-profile/me')
      .set('Authorization', `Bearer ${opts.token}`)
      .send({
        expected_version: 0,
        published: true,
        consent_text: 'Opt-in public profile for Phase 2.1 E2E',
        headline: `${opts.firstName} ${opts.lastName}`,
        about: 'Clinical pharmacist profile',
        city: 'Tehran',
        languages: ['fa', 'en'],
        experience: [],
        reason: 'Phase 2.1 discovery test',
      });
    expect(pubProfile.status).toBe(200);

    return {
      applicationId: appId,
      verifiedClaimIds: claims
        .filter(
          (c) =>
            ![
              'practice_location',
              'declared_area',
              'experience',
              'language',
            ].includes(c.dimension),
        )
        .map((c) => c.claim_id),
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

    await seedDb.query(
      `UPDATE intake.retention_policies
       SET active = false, auto_execute_enabled = false
       WHERE policy_key LIKE 'p21_%'`,
    );
    superAdminToken = (await ensureSuperAdminReviewer(app, seedDb)).token;
    authorAdminToken = (await createUser('admin', 'author')).token;
    publisherAdminToken = (await createUser('admin', 'publisher')).token;
    const pat = await createUser('patient', 'pat');
    patientUserId = pat.userId;
    patientToken = pat.token;
  }, 90000);

  afterAll(async () => {
    try {
      if (seedDb?.isInitialized) {
        await seedDb.query(
          `UPDATE service_case.service_types SET active = false WHERE key LIKE 'p21_svc_%'`,
        );
        await seedDb.query(
          `UPDATE intake.retention_policies
           SET active = false, auto_execute_enabled = false
           WHERE policy_key LIKE 'p21_%'`,
        );
      }
    } finally {
      if (ownsSeedDb && seedDb?.isInitialized) await seedDb.destroy();
      if (app) await app.close();
    }
  });

  it('Section 1 & 5: invalidates hidden dependents cleanly without data loss, blocks submit until reconfirmed, links session attachments to draft case, and preserves data on submit', async () => {
    const stamp = Date.now().toString(36);
    const parentKey = `p21_has_allergy_${stamp}`;
    const childKey = `p21_allergy_detail_${stamp}`;

    const qParent = await request(server)
      .post('/admin/intake/questions')
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({
        question_key: parentKey,
        label_fa: 'آیا حساسیت دارویی دارید؟',
        label_en: 'Do you have medication allergies?',
        question_type: 'BOOLEAN',
      });
    expect(qParent.status).toBe(201);
    const parentId = (qParent.body as { question_id: string }).question_id;

    const qChild = await request(server)
      .post('/admin/intake/questions')
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({
        question_key: childKey,
        label_fa: 'نام داروی حساسیت‌زا را وارد کنید',
        label_en: 'Specify the allergen medication',
        question_type: 'SHORT_TEXT',
        validation_rules: { document_type: 'lab_report' },
      });
    expect(qChild.status).toBe(201);
    const childId = (qChild.body as { question_id: string }).question_id;

    // Question Bank search & filter endpoints (Section 4)
    const filteredQs = await request(server)
      .get('/admin/intake/questions')
      .query({ search: childKey, status: 'DRAFT', question_type: 'SHORT_TEXT' })
      .set('Authorization', `Bearer ${authorAdminToken}`);
    expect(filteredQs.status).toBe(200);
    expect(
      (filteredQs.body as Array<{ question_id: string }>).map(
        (q) => q.question_id,
      ),
    ).toContain(childId);

    const reviewer = await createUser('pharmacist', 'clinrev');
    await verifyProviderWithClaims({
      userId: reviewer.userId,
      token: reviewer.token,
      firstName: 'Clin',
      lastName: 'Reviewer',
      licenseNumber: `REV21-${stamp}`,
      extraClaims: [],
    });

    for (const qId of [parentId, childId]) {
      expect(
        (
          await request(server)
            .post(`/admin/intake/questions/${qId}/submit`)
            .set('Authorization', `Bearer ${authorAdminToken}`)
            .send({})
        ).status,
      ).toBe(201);
      expect(
        (
          await request(server)
            .post(`/clinical-review/intake/QUESTION/${qId}/start`)
            .set('Authorization', `Bearer ${reviewer.token}`)
            .send({})
        ).status,
      ).toBe(201);
      expect(
        (
          await request(server)
            .post(`/clinical-review/intake/QUESTION/${qId}/decide`)
            .set('Authorization', `Bearer ${reviewer.token}`)
            .send({
              decision: 'APPROVE',
              notes: 'Clinically reviewed and approved',
            })
        ).status,
      ).toBe(201);
      expect(
        (
          await request(server)
            .post(`/admin/intake/questions/${qId}/publish`)
            .set('Authorization', `Bearer ${publisherAdminToken}`)
            .send({})
        ).status,
      ).toBe(201);
    }

    const qnRes = await request(server)
      .post('/admin/intake/questionnaires')
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({
        questionnaire_key: `p21_qn_${stamp}`,
        title_fa: 'پرسشنامه ایمنی ۲.۱',
        title_en: 'Phase 2.1 Safety Form',
        service_domain: 'pharmacist_services',
        items: [
          { question_id: parentId, sort_order: 1, required: true },
          {
            question_id: childId,
            sort_order: 2,
            required: true,
            visibility_rule: { op: 'EQ', field: parentKey, value: true },
          },
        ],
      });
    expect(qnRes.status).toBe(201);
    const qnId = (qnRes.body as { questionnaire_id: string }).questionnaire_id;

    // Rule lifecycle: create -> submit -> approve -> publish -> suspend -> new-version -> archive (Section 4)
    const docRuleRes = await request(server)
      .post('/admin/intake/rules')
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({
        rule_key: `p21_doc_rule_${stamp}`,
        questionnaire_id: qnId,
        name_fa: 'الزام آزمایش در صورت حساسیت',
        name_en: 'Require lab report when allergic',
        rule_type: 'DOCUMENT_REQUIREMENT',
        condition_ast: { op: 'EQ', field: parentKey, value: true },
        effect_payload: { document_type: 'lab_report', required: true },
      });
    expect(docRuleRes.status).toBe(201);
    const docRuleId = (docRuleRes.body as { rule_id: string }).rule_id;

    const topicRes = await request(server)
      .post('/admin/intake/topics')
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({
        key: `p21_topic_${stamp}`,
        domain: 'pharmacist_services',
        name_fa: 'بررسی حساسیت دارویی ۲.۱',
        name_en: 'Allergy Check 2.1',
        service_type_keys: ['pharmacist_services/text_consultation'],
        required_provider_types: ['pharmacist'],
        linked_questionnaire_id: qnId,
        allowed_document_types: ['lab_report', 'prescription_image'],
      });
    expect(topicRes.status).toBe(201);
    const topicId = (topicRes.body as { topic_id: string }).topic_id;

    for (const [path, entityType, id] of [
      ['questionnaires', 'QUESTIONNAIRE', qnId],
      ['rules', 'RULE', docRuleId],
      ['topics', 'TOPIC', topicId],
    ] as const) {
      await request(server)
        .post(`/admin/intake/${path}/${id}/submit`)
        .set('Authorization', `Bearer ${authorAdminToken}`)
        .send({});
      await request(server)
        .post(`/clinical-review/intake/${entityType}/${id}/start`)
        .set('Authorization', `Bearer ${reviewer.token}`)
        .send({});
      await request(server)
        .post(`/clinical-review/intake/${entityType}/${id}/decide`)
        .set('Authorization', `Bearer ${reviewer.token}`)
        .send({ decision: 'APPROVE', notes: 'Approved 2.1' });
      await request(server)
        .post(`/admin/intake/${path}/${id}/publish`)
        .set('Authorization', `Bearer ${publisherAdminToken}`)
        .send({});
    }

    // Governance overview check
    const overview = await request(server)
      .get('/admin/intake/governance/overview')
      .set('Authorization', `Bearer ${publisherAdminToken}`);
    expect(overview.status).toBe(200);
    expect(
      (overview.body as { counts: { published: number } }).counts.published,
    ).toBeGreaterThanOrEqual(4);

    // Start intake session with age_band (DOB absent on patient profile)
    const start = await request(server)
      .post('/intake/wizard/start')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        requester_type: 'self',
        topic_id: topicId,
        urgency_level: 'routine',
        service_modality: 'text_consultation',
        physical_country_code: 'DE',
        age_band: '40_64',
        biological_sex_category: 'female',
      });
    expect(start.status).toBe(201);
    const sessionId = (start.body as { session_id: string }).session_id;
    expect(
      (start.body as { blind_matching_features: { age_band: string } })
        .blind_matching_features.age_band,
    ).toBe('40_64');

    // Step A: Answer both parent=true and child='Ibuprofen'
    const save1 = await request(server)
      .put(`/intake/sessions/${sessionId}/answers`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        answers: [
          { question_id: parentId, answer_status: 'ANSWERED', value: true },
          {
            question_id: childId,
            answer_status: 'ANSWERED',
            value: 'Ibuprofen',
          },
        ],
      });
    expect(save1.status).toBe(200);

    // Guided upload directly linked to questionId + sessionId before submission
    const png = await sharp({
      create: {
        width: 32,
        height: 32,
        channels: 3,
        background: { r: 100, g: 120, b: 140 },
      },
    })
      .png()
      .toBuffer();
    const upAtt = await request(server)
      .post(`/intake/sessions/${sessionId}/attachments`)
      .set('Authorization', `Bearer ${patientToken}`)
      .set('Idempotency-Key', `att-${stamp}`)
      .send({
        fileName: 'allergy-lab.png',
        declaredMimeType: 'image/png',
        contentBase64: png.toString('base64'),
        questionId: childId,
        documentType: 'lab_report',
      });
    expect(upAtt.status).toBe(201);
    const draftCaseId = (upAtt.body as { case_id: string }).case_id;
    expect(draftCaseId).toBeTruthy();

    // Client CANNOT pass 'INVALIDATED' directly (400 validation)
    const badClientStatus = await request(server)
      .put(`/intake/sessions/${sessionId}/answers`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        answers: [{ question_id: childId, answer_status: 'INVALIDATED' }],
      });
    expect(badClientStatus.status).toBe(400);

    // Step B: Change parent=false -> child becomes hidden & transitions to INVALIDATED without deleting value_encrypted!
    const save2 = await request(server)
      .put(`/intake/sessions/${sessionId}/answers`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        answers: [
          {
            question_id: parentId,
            answer_status: 'ANSWERED',
            value: false,
            change_reason: 'User toggled allergy off',
          },
        ],
      });
    expect(save2.status).toBe(200);

    const [invRow] = await seedDb.query<
      Array<{
        answer_status: string;
        value_encrypted: string | null;
        invalidated_by_question_key: string | null;
      }>
    >(
      `SELECT answer_status, value_encrypted, invalidated_by_question_key
       FROM intake.intake_answers WHERE session_id = $1 AND question_id = $2`,
      [sessionId, childId],
    );
    expect(invRow.answer_status).toBe('INVALIDATED');
    expect(invRow.value_encrypted).toBeTruthy();
    expect(invRow.invalidated_by_question_key).toBe(parentKey);

    // Revision history recorded system_derived invalidation!
    const revs = await request(server)
      .get(`/intake/sessions/${sessionId}/revisions`)
      .set('Authorization', `Bearer ${patientToken}`);
    expect(
      (
        revs.body as Array<{
          question_id: string;
          answer_status: string;
          provenance_type: string;
        }>
      ).some(
        (r) =>
          r.question_id === childId &&
          r.answer_status === 'INVALIDATED' &&
          r.provenance_type === 'system_derived',
      ),
    ).toBe(true);

    // Step C: Condition returns (parent=true) -> child reappears as INVALIDATED with prior_value, and submit BLOCKS until reconfirmed!
    const save3 = await request(server)
      .put(`/intake/sessions/${sessionId}/answers`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        answers: [
          { question_id: parentId, answer_status: 'ANSWERED', value: true },
        ],
      });
    expect(save3.status).toBe(200);
    const reloadedChild = (
      save3.body as {
        answers: Array<{
          question_id: string;
          answer_status: string;
          value: unknown;
          prior_value: unknown;
          requires_reconfirmation: boolean;
        }>;
      }
    ).answers.find((a) => a.question_id === childId);
    expect(reloadedChild?.answer_status).toBe('INVALIDATED');
    expect(reloadedChild?.value).toBeNull();
    expect(reloadedChild?.prior_value).toBe('Ibuprofen');
    expect(reloadedChild?.requires_reconfirmation).toBe(true);

    const blockedSubmit = await request(server)
      .post(`/intake/sessions/${sessionId}/submit`)
      .set('Authorization', `Bearer ${patientToken}`)
      .set('Idempotency-Key', `sub-block-${stamp}`)
      .send({ confirm_accuracy: true, consent_granted: true });
    expect(blockedSubmit.status).toBe(400);
    expect(JSON.stringify(blockedSubmit.body)).toContain(
      'INVALIDATED_ANSWERS_REQUIRE_RECONFIRMATION',
    );

    // Step D: Patient reconfirms child answer -> RECONFIRMED_AFTER_INVALIDATION revision recorded, submit succeeds reusing draftCaseId & attachment!
    await request(server)
      .put(`/intake/sessions/${sessionId}/answers`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        answers: [
          {
            question_id: childId,
            answer_status: 'ANSWERED',
            value: 'Ibuprofen',
          },
        ],
      });

    const revsAfterReconfirm = await request(server)
      .get(`/intake/sessions/${sessionId}/revisions`)
      .set('Authorization', `Bearer ${patientToken}`);
    expect(
      (
        revsAfterReconfirm.body as Array<{
          question_id: string;
          change_reason: string | null;
        }>
      ).some(
        (r) =>
          r.question_id === childId &&
          r.change_reason === 'RECONFIRMED_AFTER_INVALIDATION',
      ),
    ).toBe(true);

    const finalSubmit = await request(server)
      .post(`/intake/sessions/${sessionId}/submit`)
      .set('Authorization', `Bearer ${patientToken}`)
      .set('Idempotency-Key', `sub-ok-${stamp}`)
      .send({ confirm_accuracy: true, consent_granted: true });
    expect(finalSubmit.status).toBe(201);
    expect((finalSubmit.body as { case_id: string }).case_id).toBe(draftCaseId);

    const caseAtts = await request(server)
      .get(`/service-cases/${draftCaseId}/attachments`)
      .set('Authorization', `Bearer ${patientToken}`);
    expect(caseAtts.status).toBe(200);
    expect(
      (caseAtts.body as Array<{ question_id: string }>).some(
        (a) => a.question_id === childId,
      ),
    ).toBe(true);

    // Rule lifecycle: suspend -> new-version -> archive
    const sus = await request(server)
      .post(`/admin/intake/rules/${docRuleId}/suspend`)
      .set('Authorization', `Bearer ${publisherAdminToken}`)
      .send({ reason: 'Suspend v1 rule test' });
    expect(sus.status).toBe(201);
    const arch = await request(server)
      .post(`/admin/intake/rules/${docRuleId}/archive`)
      .set('Authorization', `Bearer ${publisherAdminToken}`)
      .send({ reason: 'Archive suspended rule' });
    expect(arch.status).toBe(201);
    const nv = await request(server)
      .post(`/admin/intake/rules/${docRuleId}/new-version`)
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({});
    expect(nv.status).toBe(201);
    expect(
      (nv.body as { version: number; governance_status: string }).version,
    ).toBe(2);
    expect((nv.body as { governance_status: string }).governance_status).toBe(
      'DRAFT',
    );
  }, 60000);

  it('Section 3: enforces real Phase 1 Specialty, Country, Service Authorization & Provider Status in matching and direct selection', async () => {
    const stamp = Date.now().toString(36);
    const svcId = randomUUID();
    const svcKey = `p21_svc_${stamp}`;
    await seedDb.query(
      `INSERT INTO service_case.service_types
         (service_type_id, domain, key, name_fa, version, active, approval_status, validation_status)
       VALUES ($1, 'pharmacist_services', $2, 'مشاوره تخصصی ۲.۱', 1, true, 'product_approved', 'validated')`,
      [svcId, svcKey],
    );

    const specRes = await request(server)
      .post('/admin/provider-catalog')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        expected_version: 0,
        kind: 'specialty',
        key: `p21_spec_${stamp}`,
        provider_type: 'pharmacist',
        label_fa: 'فارماکوتراپی ویژه',
        label_en: 'Specialized Pharmacotherapy',
        evidence_required: false,
        source_reference: 'Phase 2.1 E2E Catalog Entry',
        status: 'active',
        reason: 'Phase 2.1 specialty matching test',
      });
    expect(specRes.status).toBe(201);
    const specEntryId = (specRes.body as { entry_id: string }).entry_id;

    const reqRes = await request(server)
      .post('/admin/provider-services/requirements')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        expected_version: 0,
        service_type_id: svcId,
        provider_type: 'pharmacist',
        description: 'Requires verified identity + credential + specialty',
        required_entry_ids: [],
        consultation_mode: 'text',
        prerequisites: [],
        safety_reference: 'E2E',
        source_reference: 'Phase 2.1 E2E',
        status: 'active',
        reason: 'Service auth check',
      });
    expect(reqRes.status).toBe(201);
    const reqVersion = (reqRes.body as { version: number }).version;

    // Provider A: matching specialty + DE allowed + authorized for svcId
    const pA = await createUser('pharmacist', 'matchA');
    const verA = await verifyProviderWithClaims({
      userId: pA.userId,
      token: pA.token,
      firstName: 'Eligible',
      lastName: 'PharmA',
      licenseNumber: `MA-${stamp}`,
      extraClaims: [
        {
          dimension: 'specialty',
          value: 'Specialized Pharmacotherapy',
          catalog_entry_id: specEntryId,
          needDoc: false,
        },
        {
          dimension: 'practice_location',
          value: JSON.stringify({ allowed_countries: ['DE', 'IR'] }),
        },
      ],
    });
    const authA = await request(server)
      .post(`/admin/provider-services/authorizations/${verA.applicationId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        expected_version: 0,
        service_type_id: svcId,
        requirement_version: reqVersion,
        status: 'authorized',
        claim_ids: verA.verifiedClaimIds,
        reason: 'Authorized for specialty matching E2E',
      });
    expect(authA.status).toBe(201);

    // Provider B: missing service authorization & restricted to FR only
    const pB = await createUser('pharmacist', 'matchB');
    await verifyProviderWithClaims({
      userId: pB.userId,
      token: pB.token,
      firstName: 'Restricted',
      lastName: 'PharmB',
      licenseNumber: `MB-${stamp}`,
      extraClaims: [
        {
          dimension: 'practice_location',
          value: JSON.stringify({ allowed_countries: ['FR'] }),
        },
      ],
    });

    // Topic linked to svcKey & specialty_entry_id
    const topicRes = await request(server)
      .post('/admin/intake/topics')
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({
        key: `p21_match_topic_${stamp}`,
        domain: 'pharmacist_services',
        name_fa: 'تاپیک تطبیق تخصصی',
        name_en: 'Specialty Matching Topic',
        service_type_keys: [`pharmacist_services/${svcKey}`],
        required_provider_types: ['pharmacist'],
        specialty_entry_id: specEntryId,
        requires_clinical_intake: false,
      });
    expect(topicRes.status).toBe(201);
    const matchTopicId = (topicRes.body as { topic_id: string }).topic_id;
    await request(server)
      .post(`/admin/intake/topics/${matchTopicId}/submit`)
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({});
    await request(server)
      .post(`/clinical-review/intake/TOPIC/${matchTopicId}/start`)
      .set('Authorization', `Bearer ${pA.token}`)
      .send({});
    await request(server)
      .post(`/clinical-review/intake/TOPIC/${matchTopicId}/decide`)
      .set('Authorization', `Bearer ${pA.token}`)
      .send({ decision: 'APPROVE', notes: 'Approved' });
    await request(server)
      .post(`/admin/intake/topics/${matchTopicId}/publish`)
      .set('Authorization', `Bearer ${publisherAdminToken}`)
      .send({});

    // Discovery returns Provider A and excludes Provider B
    const disc = await request(server)
      .get('/intake/providers/compatible')
      .query({ topic_id: matchTopicId, physical_country_code: 'DE' })
      .set('Authorization', `Bearer ${patientToken}`);
    expect(disc.status).toBe(200);
    const ids = (disc.body as Array<{ user_id: string }>).map((x) => x.user_id);
    expect(ids).toContain(pA.userId);
    expect(ids).not.toContain(pB.userId);

    // Direct selection of Provider B fails with explicit Phase 1 reasons
    const badCompat = await request(server)
      .post('/intake/compatibility/check')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        requester_type: 'self',
        topic_id: matchTopicId,
        urgency_level: 'routine',
        service_modality: 'text_consultation',
        physical_country_code: 'DE',
        target_provider_user_id: pB.userId,
      });
    expect(badCompat.status).toBe(201);
    expect((badCompat.body as { compatible: boolean }).compatible).toBe(false);
    expect((badCompat.body as { reasons: string[] }).reasons).toEqual(
      expect.arrayContaining([
        'PROVIDER_NOT_AUTHORIZED_FOR_SERVICE',
        'PROVIDER_SPECIALTY_OR_QUALIFICATION_MISMATCH',
        'PROVIDER_COUNTRY_NOT_SUPPORTED',
      ]),
    );

    // Suspending Provider A immediately removes them from eligible matching
    const actRes = await request(server)
      .get(`/admin/provider-activity/${pA.userId}`)
      .set('Authorization', `Bearer ${superAdminToken}`);
    expect(actRes.status).toBe(200);
    const actVer = (actRes.body as { version: number }).version;
    const suspRes = await request(server)
      .patch(`/admin/provider-activity/${pA.userId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        expected_version: actVer,
        status: 'suspended',
        reason: 'Status check',
      });
    expect(suspRes.status).toBe(200);

    const discAfterSuspend = await request(server)
      .get('/intake/providers/compatible')
      .query({ topic_id: matchTopicId, physical_country_code: 'DE' })
      .set('Authorization', `Bearer ${patientToken}`);
    expect(
      (discAfterSuspend.body as Array<{ user_id: string }>).map(
        (x) => x.user_id,
      ),
    ).not.toContain(pA.userId);

    // Countries catalog endpoint + admin country toggle
    const countries = await request(server)
      .get('/intake/countries')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(countries.status).toBe(200);
    expect(
      (countries.body as Array<{ country_code: string }>).some(
        (c) => c.country_code === 'IR',
      ),
    ).toBe(true);
  }, 60000);

  it('Section 2: enforces immutable audit safeguards, SoD policy approval, Legal Hold blocking, Dry-Run, and real retention execution with MedicalAuditLog', async () => {
    const stamp = Date.now().toString(36);
    // 1. Immutable categories reject DELETE_ALLOWED / ANONYMIZE
    const badAuditPol = await request(server)
      .post('/admin/intake/retention/policies')
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({
        policy_key: `p21_bad_audit_${stamp}`,
        data_category: 'AUDIT_LOGS',
        title_fa: 'سیاست غیرمجاز حذف لاگ',
        title_en: 'Illegal Audit Delete',
        retention_days: 30,
        deletion_mode: 'DELETE_ALLOWED',
      });
    expect(badAuditPol.status).toBe(400);

    // 2. Create retention policy for MATCHING_INTAKE + verify SoD forbids self-approval
    const polRes = await request(server)
      .post('/admin/intake/retention/policies')
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({
        policy_key: `p21_match_ret_${stamp}`,
        data_category: 'MATCHING_INTAKE',
        title_fa: 'بی‌نام‌سازی تطبیق قدیمی',
        title_en: 'Anonymize old matching profiles',
        retention_days: 30,
        archive_after_days: 7,
        deletion_mode: 'ANONYMIZE',
        auto_execute_enabled: true,
        legal_basis_reference: 'GDPR-Art5',
      });
    expect(polRes.status).toBe(201);
    const policyId = (polRes.body as { policy_id: string }).policy_id;

    const selfApp = await request(server)
      .post(`/admin/intake/retention/policies/${policyId}/approve`)
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({ activate: true });
    expect(selfApp.status).toBe(403);

    // Seed an aged matching profile (> 45 days old)
    const oldProfileId = randomUUID();
    await seedDb.query(
      `INSERT INTO intake.matching_feature_profiles
         (profile_id, pseudonym_id, owner_user_id, requester_type, age_band, physical_country_code, preferred_language, service_modality, urgency_level, safety_screen_result, provenance_summary, compatibility_result, created_at)
       VALUES ($1, $2, $3, 'self', '40_64', 'DE', 'fa', 'text_consultation', 'routine', 'clear', '{"test":1}', '{"ok":true}', NOW() - interval '45 days')`,
      [oldProfileId, `pseudo-${stamp}`, patientUserId],
    );

    // While unapproved/inactive, scheduled sweep MUST NOT touch oldProfileId
    const retentionSvc = app.get(RetentionGovernanceService);
    await retentionSvc.scheduledSweep();
    const [untouchedBeforeApproval] = await seedDb.query<
      Array<{ redacted_at: Date | null }>
    >(
      `SELECT redacted_at FROM intake.matching_feature_profiles WHERE profile_id = $1`,
      [oldProfileId],
    );
    expect(untouchedBeforeApproval.redacted_at).toBeNull();

    // Independent admin approves & activates
    const indApp = await request(server)
      .post(`/admin/intake/retention/policies/${policyId}/approve`)
      .set('Authorization', `Bearer ${publisherAdminToken}`)
      .send({ activate: true });
    expect(indApp.status).toBe(201);

    // Place Legal Hold -> sweep MUST skip oldProfileId!
    const holdRes = await request(server)
      .post('/admin/intake/retention/legal-holds')
      .set('Authorization', `Bearer ${publisherAdminToken}`)
      .send({
        data_category: 'MATCHING_INTAKE',
        target_entity_type: 'MATCHING_PROFILE',
        target_entity_id: oldProfileId,
        reason: 'Pending clinical dispute hold',
      });
    expect(holdRes.status).toBe(201);
    const holdId = (holdRes.body as { hold_id: string }).hold_id;

    const heldSweep = await request(server)
      .post('/admin/intake/retention/execute')
      .set('Authorization', `Bearer ${publisherAdminToken}`)
      .send({ dry_run: false, data_category: 'MATCHING_INTAKE' });
    expect(heldSweep.status).toBe(201);
    expect(
      (
        heldSweep.body as {
          outcomes: Array<{ blocked_by_legal_hold_count: number }>;
        }
      ).outcomes[0].blocked_by_legal_hold_count,
    ).toBeGreaterThanOrEqual(1);

    const [stillHeld] = await seedDb.query<
      Array<{ redacted_at: Date | null; archived_at: Date | null }>
    >(
      `SELECT redacted_at, archived_at FROM intake.matching_feature_profiles WHERE profile_id = $1`,
      [oldProfileId],
    );
    expect(stillHeld.redacted_at).toBeNull();
    expect(stillHeld.archived_at).toBeNull();

    // Release hold -> dry-run reports eligible without mutating -> real execution archives & anonymizes cleanly!
    const relRes = await request(server)
      .post(`/admin/intake/retention/legal-holds/${holdId}/release`)
      .set('Authorization', `Bearer ${publisherAdminToken}`)
      .send({ release_reason: 'Dispute resolved' });
    expect(relRes.status).toBe(201);

    const drySweep = await request(server)
      .post('/admin/intake/retention/execute')
      .set('Authorization', `Bearer ${publisherAdminToken}`)
      .send({ dry_run: true, data_category: 'MATCHING_INTAKE' });
    expect(drySweep.status).toBe(201);
    expect(
      (
        drySweep.body as {
          outcomes: Array<{ eligible_for_redaction_or_deletion: number }>;
        }
      ).outcomes[0].eligible_for_redaction_or_deletion,
    ).toBeGreaterThanOrEqual(1);

    const [afterDry] = await seedDb.query<Array<{ redacted_at: Date | null }>>(
      `SELECT redacted_at FROM intake.matching_feature_profiles WHERE profile_id = $1`,
      [oldProfileId],
    );
    expect(afterDry.redacted_at).toBeNull();

    const realSweep = await request(server)
      .post('/admin/intake/retention/execute')
      .set('Authorization', `Bearer ${publisherAdminToken}`)
      .send({ dry_run: false, data_category: 'MATCHING_INTAKE' });
    expect(realSweep.status).toBe(201);

    const [afterReal] = await seedDb.query<
      Array<{
        archived_at: Date | null;
        redacted_at: Date | null;
        age_band: string | null;
      }>
    >(
      `SELECT archived_at, redacted_at, age_band FROM intake.matching_feature_profiles WHERE profile_id = $1`,
      [oldProfileId],
    );
    expect(afterReal.archived_at).toBeTruthy();
    expect(afterReal.redacted_at).toBeTruthy();
    expect(afterReal.age_band).toBeNull();

    // Retention audit events recorded in canonical MedicalAuditLog
    const eventsRes = await request(server)
      .get('/admin/intake/retention/events')
      .set('Authorization', `Bearer ${publisherAdminToken}`);
    expect(eventsRes.status).toBe(200);
    expect(
      (eventsRes.body as Array<{ action: string }>).some(
        (e) => e.action === 'retention.sweep.executed',
      ),
    ).toBe(true);
  }, 60000);

  it('Phase 2.2: seeds 9 inactive retention templates with SoD lock, validates static rule cycles/conflicts, supports DATETIME/DURATION/FILE_DOCUMENT_REFERENCE, and enforces grant-scoped clean-only attachment download', async () => {
    const stamp = Date.now().toString(36);

    // 1. Seeded retention templates exist for all 9 data categories (active=false) and reject direct approval without admin submission
    const policiesRes = await request(server)
      .get('/admin/intake/retention/policies')
      .set('Authorization', `Bearer ${authorAdminToken}`);
    expect(policiesRes.status).toBe(200);
    const policies = policiesRes.body as Array<{
      policy_id: string;
      policy_key: string;
      data_category: string;
      active: boolean;
      created_by: string | null;
    }>;
    const seededKeys = [
      'template_identity_data',
      'template_clinical_answers',
      'template_matching_intake',
      'template_clinical_documents',
      'template_medication_adherence',
      'template_consent_records',
      'template_data_access_requests',
      'template_data_sharing_grants',
      'template_audit_logs',
    ];
    for (const k of seededKeys) {
      const tpl = policies.find((p) => p.policy_key === k);
      expect(tpl).toBeDefined();
      expect(tpl?.active).toBe(false);
    }
    const seededTpl = policies.find(
      (p) => p.policy_key === 'template_data_access_requests',
    )!;
    if (!seededTpl.created_by) {
      const directApprove = await request(server)
        .post(`/admin/intake/retention/policies/${seededTpl.policy_id}/approve`)
        .set('Authorization', `Bearer ${publisherAdminToken}`)
        .send({ activate: true });
      expect(directApprove.status).toBe(409);
    }

    // 2. Setup clinical reviewer + authorized provider + service type
    const reviewer = await createUser('pharmacist', `p22rev_${stamp}`);
    const svcId = randomUUID();
    const svcKey = `p22_svc_${stamp}`;
    await seedDb.query(
      `INSERT INTO service_case.service_types
         (service_type_id, domain, key, name_fa, version, active, approval_status, validation_status)
       VALUES ($1, 'pharmacist_services', $2, 'مشاوره جامع ۲.۲', 1, true, 'product_approved', 'validated')`,
      [svcId, svcKey],
    );
    const reqRes = await request(server)
      .post('/admin/provider-services/requirements')
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        expected_version: 0,
        service_type_id: svcId,
        provider_type: 'pharmacist',
        description: 'Phase 2.2 requirement',
        required_entry_ids: [],
        consultation_mode: 'text',
        prerequisites: [],
        safety_reference: 'E2E-2.2',
        source_reference: 'E2E-2.2',
        status: 'active',
        reason: 'Phase 2.2 grant download verification',
      });
    expect(reqRes.status).toBe(201);
    const verRev = await verifyProviderWithClaims({
      userId: reviewer.userId,
      token: reviewer.token,
      firstName: 'Phase22',
      lastName: 'Reviewer',
      licenseNumber: `P22-${stamp}`,
      extraClaims: [
        {
          dimension: 'practice_location',
          value: JSON.stringify({ allowed_countries: ['DE', 'IR'] }),
        },
      ],
    });
    const authRes = await request(server)
      .post(`/admin/provider-services/authorizations/${verRev.applicationId}`)
      .set('Authorization', `Bearer ${superAdminToken}`)
      .send({
        expected_version: 0,
        service_type_id: svcId,
        requirement_version: (reqRes.body as { version: number }).version,
        status: 'authorized',
        claim_ids: verRev.verifiedClaimIds,
        reason: 'Phase 2.2 provider authorization',
      });
    expect(authRes.status).toBe(201);

    // 3. Create DATETIME, DURATION, and FILE_DOCUMENT_REFERENCE questions + Questionnaire + Rules (incl. cycle & conflict rejection)
    const dtKey = `p22_dt_${stamp}`;
    const durKey = `p22_dur_${stamp}`;
    const docKey = `p22_doc_${stamp}`;
    const qSpecs = [
      {
        question_key: dtKey,
        question_type: 'DATETIME',
        label_fa: 'زمان دقیق شروع علائم',
        label_en: 'Exact Symptom Onset Datetime',
      },
      {
        question_key: durKey,
        question_type: 'DURATION',
        label_fa: 'مدت زمان بروز علائم',
        label_en: 'Symptom Duration',
      },
      {
        question_key: docKey,
        question_type: 'FILE_DOCUMENT_REFERENCE',
        label_fa: 'مدرک یا جواب آزمایش',
        label_en: 'Lab Document Reference',
      },
    ];
    const qIds: Record<string, string> = {};
    for (const spec of qSpecs) {
      const qRes = await request(server)
        .post('/admin/intake/questions')
        .set('Authorization', `Bearer ${authorAdminToken}`)
        .send({
          ...spec,
          clinical_category: 'symptoms',
          sensitivity_level: 'standard',
        });
      expect(qRes.status).toBe(201);
      const qId = (qRes.body as { question_id: string }).question_id;
      qIds[spec.question_key] = qId;
      await request(server)
        .post(`/admin/intake/questions/${qId}/submit`)
        .set('Authorization', `Bearer ${authorAdminToken}`)
        .send({});
      await request(server)
        .post(`/clinical-review/intake/QUESTION/${qId}/start`)
        .set('Authorization', `Bearer ${reviewer.token}`)
        .send({});
      await request(server)
        .post(`/clinical-review/intake/QUESTION/${qId}/decide`)
        .set('Authorization', `Bearer ${reviewer.token}`)
        .send({ decision: 'APPROVE', notes: 'Approved 2.2 type' });
      await request(server)
        .post(`/admin/intake/questions/${qId}/publish`)
        .set('Authorization', `Bearer ${publisherAdminToken}`)
        .send({});
    }

    const qnRes = await request(server)
      .post('/admin/intake/questionnaires')
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({
        questionnaire_key: `p22_qn_${stamp}`,
        title_fa: 'فرم ۲.۲',
        title_en: 'Phase 2.2 Form',
        service_domain: 'pharmacist_services',
        items: [
          { question_id: qIds[dtKey], sort_order: 1, required: true },
          { question_id: qIds[durKey], sort_order: 2, required: true },
          { question_id: qIds[docKey], sort_order: 3, required: true },
        ],
      });
    expect(qnRes.status).toBe(201);
    const qnId = (qnRes.body as { questionnaire_id: string }).questionnaire_id;

    // Static circular dependency check: A -> B and B -> A fails!
    const ruleAB = await request(server)
      .post('/admin/intake/rules')
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({
        rule_key: `p22_ab_${stamp}`,
        questionnaire_id: qnId,
        name_fa: 'قاعده اول',
        name_en: 'Rule A->B',
        rule_type: 'VISIBILITY',
        priority: 10,
        condition_ast: { op: 'IS_ANSWERED', field: dtKey },
        effect_payload: { target_question_id: qIds[durKey], visible: true },
      });
    expect(ruleAB.status).toBe(201);

    const cyclePreview = await request(server)
      .post('/admin/intake/rules/preview')
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({
        questionnaire_id: qnId,
        rule_key: `p22_ba_${stamp}`,
        rule_type: 'VISIBILITY',
        condition_ast: { op: 'IS_ANSWERED', field: durKey },
        effect_payload: { target_question_id: qIds[dtKey], visible: true },
      });
    expect(cyclePreview.status).toBe(201);
    expect((cyclePreview.body as { valid: boolean }).valid).toBe(false);
    expect(
      (cyclePreview.body as { circular_dependencies: string[] })
        .circular_dependencies.length,
    ).toBeGreaterThan(0);

    const cycleCreate = await request(server)
      .post('/admin/intake/rules')
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({
        rule_key: `p22_ba_${stamp}`,
        questionnaire_id: qnId,
        name_fa: 'قاعده چرخه‌ای',
        name_en: 'Cyclic Rule',
        rule_type: 'VISIBILITY',
        priority: 20,
        condition_ast: { op: 'IS_ANSWERED', field: durKey },
        effect_payload: { target_question_id: qIds[dtKey], visible: true },
      });
    expect(cycleCreate.status).toBe(400);

    // Contradictory effect on identical condition + target fails!
    const conflictCreate = await request(server)
      .post('/admin/intake/rules')
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({
        rule_key: `p22_conflict_${stamp}`,
        questionnaire_id: qnId,
        name_fa: 'قاعده متناقض',
        name_en: 'Conflicting Rule',
        rule_type: 'VISIBILITY',
        priority: 20,
        condition_ast: { op: 'IS_ANSWERED', field: dtKey },
        effect_payload: { target_question_id: qIds[durKey], visible: false },
      });
    expect(conflictCreate.status).toBe(400);

    // Publish questionnaire & topic, run intake with DATETIME/DURATION/FILE_DOCUMENT_REFERENCE & grant-scoped attachment download
    const topicRes = await request(server)
      .post('/admin/intake/topics')
      .set('Authorization', `Bearer ${authorAdminToken}`)
      .send({
        key: `p22_topic_${stamp}`,
        domain: 'pharmacist_services',
        name_fa: 'تاپیک ۲.۲',
        name_en: 'Phase 2.2 Topic',
        service_type_keys: [`pharmacist_services/${svcKey}`],
        required_provider_types: ['pharmacist'],
        linked_questionnaire_id: qnId,
        requires_clinical_intake: true,
      });
    expect(topicRes.status).toBe(201);
    const topicId = (topicRes.body as { topic_id: string }).topic_id;

    for (const [path, entityType, id] of [
      ['questionnaires', 'QUESTIONNAIRE', qnId],
      ['rules', 'RULE', (ruleAB.body as { rule_id: string }).rule_id],
      ['topics', 'TOPIC', topicId],
    ] as const) {
      await request(server)
        .post(`/admin/intake/${path}/${id}/submit`)
        .set('Authorization', `Bearer ${authorAdminToken}`)
        .send({});
      await request(server)
        .post(`/clinical-review/intake/${entityType}/${id}/start`)
        .set('Authorization', `Bearer ${reviewer.token}`)
        .send({});
      await request(server)
        .post(`/clinical-review/intake/${entityType}/${id}/decide`)
        .set('Authorization', `Bearer ${reviewer.token}`)
        .send({ decision: 'APPROVE', notes: 'Approved 2.2' });
      await request(server)
        .post(`/admin/intake/${path}/${id}/publish`)
        .set('Authorization', `Bearer ${publisherAdminToken}`)
        .send({});
    }

    const startRes = await request(server)
      .post('/intake/wizard/start')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        requester_type: 'self',
        topic_id: topicId,
        urgency_level: 'routine',
        service_modality: 'text_consultation',
        physical_country_code: 'DE',
        age_band: '25_39',
        biological_sex_category: 'female',
      });
    expect(startRes.status).toBe(201);
    const sessionId = (startRes.body as { session_id: string }).session_id;

    // Invalid DATETIME fails validation
    const badDt = await request(server)
      .put(`/intake/sessions/${sessionId}/answers`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        answers: [
          {
            question_id: qIds[dtKey],
            answer_status: 'ANSWERED',
            value: 'not-a-datetime',
          },
        ],
      });
    expect(badDt.status).toBe(400);

    // Upload real PNG attachment linked to FILE_DOCUMENT_REFERENCE question
    const png = await sharp({
      create: {
        width: 24,
        height: 24,
        channels: 3,
        background: { r: 20, g: 160, b: 120 },
      },
    })
      .png()
      .toBuffer();
    const attUp = await request(server)
      .post(`/intake/sessions/${sessionId}/attachments`)
      .set('Authorization', `Bearer ${patientToken}`)
      .set('Idempotency-Key', `p22att-${stamp}`)
      .send({
        fileName: 'p22-lab.png',
        declaredMimeType: 'image/png',
        contentBase64: png.toString('base64'),
        questionId: qIds[docKey],
        documentType: 'lab_report',
      });
    expect(attUp.status).toBe(201);
    const attachmentId = (attUp.body as { attachment_id: string })
      .attachment_id;

    // Save valid DATETIME, DURATION, and FILE_DOCUMENT_REFERENCE answers and submit session
    const goodSave = await request(server)
      .put(`/intake/sessions/${sessionId}/answers`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        answers: [
          {
            question_id: qIds[dtKey],
            answer_status: 'ANSWERED',
            value: '2026-11-08T10:30:00Z',
          },
          {
            question_id: qIds[durKey],
            answer_status: 'ANSWERED',
            value: '3 days',
          },
          {
            question_id: qIds[docKey],
            answer_status: 'ANSWERED',
            value: { attachment_id: attachmentId, document_type: 'lab_report' },
          },
        ],
      });
    expect(goodSave.status).toBe(200);

    const submitRes = await request(server)
      .post(`/intake/sessions/${sessionId}/submit`)
      .set('Authorization', `Bearer ${patientToken}`)
      .set('Idempotency-Key', `p22sub-${stamp}`)
      .send({
        confirm_accuracy: true,
        consent_granted: true,
        service_type_key: svcKey,
      });
    expect(submitRes.status).toBe(201);
    const caseId = (submitRes.body as { case_id: string }).case_id;

    await seedDb.query(
      `UPDATE service_case.service_cases
       SET assigned_provider_user_id = $1, status = 'accepted', service_type_id = $2, service_type_key = $3
       WHERE case_id = $4`,
      [reviewer.userId, svcId, svcKey, caseId],
    );

    // Without DataSharingGrant, provider CANNOT download attachment (403 + EXPORT_DENIED log)
    const noGrantUrl = await request(server)
      .get(
        `/service-cases/${caseId}/data-sharing/shared/attachments/${attachmentId}/signed-url`,
      )
      .set('Authorization', `Bearer ${reviewer.token}`);
    expect(noGrantUrl.status).toBe(403);

    // Provider requests ATTACHMENTS grant -> Patient approves
    const reqGrant = await request(server)
      .post(`/service-cases/${caseId}/data-sharing/requests`)
      .set('Authorization', `Bearer ${reviewer.token}`)
      .send({
        requested_data_types: ['ATTACHMENTS'],
        purpose_code: 'CONSULTATION_ASSESSMENT',
        purpose_description: 'Review uploaded lab report image',
        requested_duration_hours: 12,
      });
    expect(reqGrant.status).toBe(201);
    const requestId = (reqGrant.body as { request_id: string }).request_id;

    const appGrant = await request(server)
      .post(
        `/service-cases/${caseId}/data-sharing/requests/${requestId}/decide`,
      )
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        decision: 'APPROVE',
        approved_data_types: ['ATTACHMENTS'],
        approved_duration_hours: 12,
      });
    expect(appGrant.status).toBe(201);
    const grantId = (appGrant.body as { grant: { grant_id: string } }).grant
      .grant_id;

    // Grant active, BUT attachment scan_state is pending_scan -> FAIL-CLOSED 403!
    const unscannedUrl = await request(server)
      .get(
        `/service-cases/${caseId}/data-sharing/shared/attachments/${attachmentId}/signed-url`,
      )
      .set('Authorization', `Bearer ${reviewer.token}`);
    expect(unscannedUrl.status).toBe(403);

    // Mark attachment scan_state = 'clean' -> signed-url + encrypted byte download succeed with 200 & DATA_DOWNLOADED audit!
    await seedDb.query(
      `UPDATE service_case.attachments SET scan_state = 'clean' WHERE attachment_id = $1`,
      [attachmentId],
    );
    await seedDb.query(
      `UPDATE service_case.attachment_scan_jobs SET status = 'clean' WHERE attachment_id = $1`,
      [attachmentId],
    );
    const cleanUrlRes = await request(server)
      .get(
        `/service-cases/${caseId}/data-sharing/shared/attachments/${attachmentId}/signed-url`,
      )
      .set('Authorization', `Bearer ${reviewer.token}`);
    expect(cleanUrlRes.status).toBe(200);
    const signedPath = (cleanUrlRes.body as { url: string }).url;
    expect(signedPath).toContain(
      `/service-cases/${caseId}/data-sharing/shared/attachments/${attachmentId}/content`,
    );

    const downloadRes = await request(server)
      .get(signedPath)
      .set('Authorization', `Bearer ${reviewer.token}`);
    expect(downloadRes.status).toBe(200);
    expect(downloadRes.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.compare(downloadRes.body as Buffer, png)).toBe(0);

    // Revoking grant immediately re-blocks download + records DATA_DOWNLOADED & EXPORT_DENIED audit entries
    const revRes = await request(server)
      .post(`/data-sharing/grants/${grantId}/revoke`)
      .set('Authorization', `Bearer ${patientToken}`)
      .send({ reason: 'Consultation review complete' });
    expect(revRes.status).toBe(201);

    const afterRevoke = await request(server)
      .get(signedPath)
      .set('Authorization', `Bearer ${reviewer.token}`);
    expect(afterRevoke.status).toBe(403);

    const logs = await seedDb.query<
      Array<{ action: string; decision: string }>
    >(
      `SELECT action, decision FROM data_sharing.data_access_logs WHERE case_id = $1`,
      [caseId],
    );
    expect(
      logs.some(
        (l) => l.action === 'DATA_DOWNLOADED' && l.decision === 'ALLOW',
      ),
    ).toBe(true);
    expect(
      logs.some((l) => l.action === 'EXPORT_DENIED' && l.decision === 'DENY'),
    ).toBe(true);
  }, 90000);
});
