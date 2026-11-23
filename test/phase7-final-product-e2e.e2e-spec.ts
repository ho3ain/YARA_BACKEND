import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { DataSource } from 'typeorm';
import { randomUUID } from 'crypto';
import { ClinicalRecordService } from '../src/modules/consultation/services/clinical-record.service';
import { CommunicationService } from '../src/modules/consultation/services/communication.service';
import { CallSessionService } from '../src/modules/consultation/services/call-session.service';
import { ContinuityService } from '../src/modules/consultation/services/continuity.service';
import { SessionLifecycleService } from '../src/modules/consultation/services/session-lifecycle.service';
import { AttachmentService } from '../src/modules/consultation/services/attachment.service';
import { CommunityService } from '../src/modules/community/services/community.service';
import { ProviderFollowService } from '../src/modules/community/services/provider-follow.service';
import { CommunityPostService } from '../src/modules/community/services/community-post.service';
import { NotificationQueryService } from '../src/modules/notification/services/notificationQuery.service';
import { NotificationStatusService } from '../src/modules/notification/services/notificationStatus.service';

describe('Phase 7 — Master Full-Stack Product Integration & Launch Readiness (Journeys 01 to 20)', () => {
  let app: INestApplication;
  let dataSource: DataSource;

  let clinicalRecordService: ClinicalRecordService;
  let communicationService: CommunicationService;
  let callSessionService: CallSessionService;
  let continuityService: ContinuityService;
  let sessionService: SessionLifecycleService;
  let attachmentService: AttachmentService;
  let communityService: CommunityService;
  let followService: ProviderFollowService;
  let postService: CommunityPostService;
  let notifQueryService: NotificationQueryService;
  let notifStatusService: NotificationStatusService;

  let testDoctorId: string;
  let testDoctor2Id: string;
  let testPatientId: string;
  let testAdminId: string;

  const PNG_MAGIC_BYTES = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  ]);

  let testServiceTypeId: string;
  let testCaseId: string;
  let testConversationId: string;
  let testRecordId: string;
  let testCallId: string;
  let testAttachmentId: string;
  let testCommunityId: string;
  let testNotificationId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();

    dataSource = app.get(DataSource);
    clinicalRecordService = app.get(ClinicalRecordService);
    communicationService = app.get(CommunicationService);
    callSessionService = app.get(CallSessionService);
    continuityService = app.get(ContinuityService);
    sessionService = app.get(SessionLifecycleService);
    attachmentService = app.get(AttachmentService);
    communityService = app.get(CommunityService);
    followService = app.get(ProviderFollowService);
    postService = app.get(CommunityPostService);
    notifQueryService = app.get(NotificationQueryService);
    notifStatusService = app.get(NotificationStatusService);

    testDoctorId = randomUUID();
    testDoctor2Id = randomUUID();
    testPatientId = randomUUID();
    testAdminId = randomUUID();

    // Seed test users & provider profiles
    const qr = dataSource.createQueryRunner();
    await qr.connect();
    await qr.startTransaction();
    try {
      await qr.query(
        `INSERT INTO auth.users (user_id, email, phone_number, role, status)
         VALUES ($1, $5, '+98912' || substr(md5(random()::text), 1, 6), 'doctor', 'active'),
                ($2, $6, '+98912' || substr(md5(random()::text), 1, 6), 'doctor', 'active'),
                ($3, $7, '+98912' || substr(md5(random()::text), 1, 6), 'patient', 'active'),
                ($4, $8, '+98912' || substr(md5(random()::text), 1, 6), 'admin', 'active')`,
        [
          testDoctorId,
          testDoctor2Id,
          testPatientId,
          testAdminId,
          `doc-${testDoctorId.slice(0, 6)}@yara.care`,
          `doc2-${testDoctor2Id.slice(0, 6)}@yara.care`,
          `pat-${testPatientId.slice(0, 6)}@yara.care`,
          `adm-${testAdminId.slice(0, 6)}@yara.care`,
        ],
      );

      await qr.query(
        `INSERT INTO user_profiles.doctors (user_id, first_name, last_name, license_number, verification_status)
         VALUES ($1, 'Doctor', 'One', 'MED-' || substr(md5(random()::text), 1, 6), 'APPROVED'),
                ($2, 'Doctor', 'Two', 'MED-' || substr(md5(random()::text), 1, 6), 'APPROVED')`,
        [testDoctorId, testDoctor2Id],
      );

      await qr.query(
        `INSERT INTO user_profiles.patients (patient_id, user_id, first_name, last_name, is_self, status)
         VALUES ($1, $1, 'Patient', 'Seven', true, 'active')`,
        [testPatientId],
      );

      // Seed service type
      const stKey = `consultation-${randomUUID().slice(0, 8)}`;
      const stRows = await qr.query(
        `INSERT INTO service_case.service_types
           (domain, key, name_fa, version, active)
         VALUES ('consultation', $1, 'مشاوره عمومی', 1, true)
         RETURNING service_type_id`,
        [stKey],
      );
      testServiceTypeId = stRows[0].service_type_id;

      await qr.commitTransaction();
    } catch (e) {
      await qr.rollbackTransaction();
      throw e;
    } finally {
      await qr.release();
    }
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  describe('Stage 1 — Patient Registration, Intake & Case Creation', () => {
    it('E2E-01: Creates a canonical ServiceCase for patient consultation', async () => {
      const qr = dataSource.createQueryRunner();
      await qr.connect();
      const rows = await qr.query(
        `INSERT INTO service_case.service_cases (
           case_number, domain, service_type_id, service_type_key, service_type_version,
           patient_user_id, owner_user_id, assigned_provider_user_id, status, requester_type
         ) VALUES (
           $1, 'consultation', $2, 'consultation', 1,
           $3, $3, $4, 'in_consultation', 'self'
         ) RETURNING case_id`,
        [`CASE-${randomUUID().slice(0, 8)}`, testServiceTypeId, testPatientId, testDoctorId],
      );
      await qr.release();
      expect(rows).toHaveLength(1);
      testCaseId = rows[0].case_id;
      expect(testCaseId).toBeDefined();
    });

    it('E2E-02: Records Care Journey continuity record', async () => {
      const journey = await continuityService.createJourney({
        patientUserId: testPatientId,
        actorUserId: testPatientId,
        serviceCaseId: testCaseId,
        journeyType: 'CONSULTATION',
        summary: { source: 'DynamicIntakeWizard', version: 1 },
      });
      expect(journey).toBeDefined();
      expect(journey.patient_user_id).toBe(testPatientId);
    });
  });

  describe('Stage 2 — Consultation Room, Live Chat & Calling', () => {
    it('E2E-03: Starts consultation session and creates conversation', async () => {
      const qr = dataSource.createQueryRunner();
      await qr.connect();
      const rows = await qr.query(
        `INSERT INTO service_case.conversations (case_id, status)
         VALUES ($1, 'ACTIVE')
         RETURNING conversation_id`,
        [testCaseId],
      );
      await qr.release();
      expect(rows).toHaveLength(1);
      testConversationId = rows[0].conversation_id;

      const session = await sessionService.startSession({
        serviceCaseId: testCaseId,
        actorUserId: testPatientId,
      });
      expect(session).toBeDefined();
    });

    it('E2E-04: Sends encrypted chat message in consultation room', async () => {
      const msg = await communicationService.sendMessage({
        conversationId: testConversationId,
        senderUserId: testPatientId,
        senderRole: 'patient',
        content: 'Hello doctor, I have a question regarding my test results.',
        dedupeKey: `msg-${randomUUID().slice(0, 8)}`,
      });
      expect(msg).toBeDefined();
      expect(msg.delivery_state).toBe('ACCEPTED');

      const list = await communicationService.listMessages({
        conversationId: testConversationId,
        requesterUserId: testPatientId,
        requesterRole: 'patient',
      });
      expect(list.messages).toBeDefined();
      expect(list.messages.length).toBeGreaterThanOrEqual(1);
    });

    it('E2E-05: Initiates Audio/Video Call with short-lived credentials and transitions through lifecycle', async () => {
      const call = await callSessionService.create({
        serviceCaseId: testCaseId,
        initiatorUserId: testPatientId,
        callType: 'VIDEO',
      });
      expect(call).toBeDefined();
      expect(call.call_type).toBe('VIDEO');
      expect(call.token).toBeDefined();
      testCallId = call.call_id as string;

      // Follow formal RTC state machine: CREATED -> PREPARING -> READY -> ACTIVE
      await callSessionService.transition({
        callId: testCallId,
        to: 'PREPARING',
        actorUserId: testPatientId,
      });

      await callSessionService.transition({
        callId: testCallId,
        to: 'READY',
        actorUserId: testPatientId,
      });

      const updated = await callSessionService.transition({
        callId: testCallId,
        to: 'ACTIVE',
        actorUserId: testPatientId,
      });
      expect(updated.status).toBe('ACTIVE');
    });

    it('E2E-06: Terminates call session cleanly (ACTIVE -> ENDED)', async () => {
      const ended = await callSessionService.transition({
        callId: testCallId,
        to: 'ENDED',
        actorUserId: testPatientId,
      });
      expect(ended.status).toBe('ENDED');
    });
  });

  describe('Stage 3 — Structured Clinical Record, Findings & Care Plans', () => {
    it('E2E-07: Doctor creates initial Clinical Record draft', async () => {
      const record = await clinicalRecordService.createDraft({
        serviceCaseId: testCaseId,
        authorUserId: testDoctorId,
        authorRole: 'doctor',
        fields: {
          reason_for_visit: 'Palpitations and fatigue after exercise',
          provider_assessment: 'Normal sinus rhythm, mild dehydration',
          recommendations: 'Oral rehydration and rest. Check electrolyte panel.',
        },
      });
      expect(record).toBeDefined();
      expect(record.status).toBe('DRAFT');
      expect(record.version).toBe(1);
      testRecordId = record.record_id as string;
    });

    it('E2E-08: Doctor attaches clinical findings to the record', async () => {
      const finding = await clinicalRecordService.createFinding({
        recordId: testRecordId,
        authorUserId: testDoctorId,
        authorRole: 'doctor',
        findingType: 'SIGN',
        description: 'Heart rate 74 bpm, BP 120/80 mmHg, SpO2 99%',
        source: 'PROVIDER_OBSERVED',
      });
      expect(finding).toBeDefined();
      expect(finding.finding_type).toBe('SIGN');

      const allFindings = await clinicalRecordService.listFindings(
        testRecordId,
        testDoctorId,
        'doctor',
      );
      expect(allFindings.length).toBeGreaterThanOrEqual(1);
    });

    it('E2E-09: Doctor creates Care Plan action items', async () => {
      const plan = await clinicalRecordService.createCarePlanItem({
        recordId: testRecordId,
        authorUserId: testDoctorId,
        authorRole: 'doctor',
        itemType: 'MONITORING',
        description: 'Track daily resting heart rate in YARA app for 7 days',
      });
      expect(plan).toBeDefined();
      expect(plan.item_type).toBe('MONITORING');

      const allPlans = await clinicalRecordService.listCarePlanItems(
        testRecordId,
        testDoctorId,
        'doctor',
      );
      expect(allPlans.length).toBeGreaterThanOrEqual(1);
    });

    it('E2E-10: Doctor finalizes the clinical record (immutable baseline)', async () => {
      const finalized = await clinicalRecordService.finalize({
        recordId: testRecordId,
        authorUserId: testDoctorId,
        authorRole: 'doctor',
      });
      expect(finalized.status).toBe('FINALIZED');
      expect(finalized.finalized_at).toBeDefined();
    });

    it('E2E-11: Doctor creates versioned amendment (AMENDED)', async () => {
      const amendedDraft = await clinicalRecordService.amend({
        recordId: testRecordId,
        authorUserId: testDoctorId,
        fields: {
          recommendations: 'Oral rehydration, rest, and follow-up in 14 days if symptoms recur.',
        },
      });
      expect(amendedDraft.version).toBe(2);
      expect(amendedDraft.status).toBe('DRAFT');

      const finalizedV2 = await clinicalRecordService.finalize({
        recordId: amendedDraft.record_id as string,
        authorUserId: testDoctorId,
        authorRole: 'doctor',
      });
      expect(finalizedV2.version).toBe(2);
      expect(finalizedV2.status).toBe('FINALIZED');
    });
  });

  describe('Stage 4 — Medical Attachments, Referrals & Follow-ups', () => {
    it('E2E-12: Uploads secure medical document and validates scan workflow', async () => {
      const att = await attachmentService.upload({
        caseId: testCaseId,
        ownerUserId: testPatientId,
        fileName: 'ecg_strip.png',
        declaredMimeType: 'image/png',
        sizeBytes: PNG_MAGIC_BYTES.length,
        fileBuffer: PNG_MAGIC_BYTES,
      });
      expect(att).toBeDefined();
      expect(att.scan_state).toBe('quarantined');
      testAttachmentId = att.attachment_id as string;

      // Scan pass
      await attachmentService.markScanned({
        attachmentId: testAttachmentId,
        scanState: 'clean',
        scannerName: 'test-scanner-service',
        actorUserId: testPatientId,
      });

      const signed = await attachmentService.generateSignedUrl({
        attachmentId: testAttachmentId,
        requesterUserId: testPatientId,
      });
      expect(signed.url).toBeDefined();
    });

    it('E2E-13: Doctor creates specialist referral to Neurology', async () => {
      const ref = await continuityService.createReferral({
        caseId: testCaseId,
        actorUserId: testDoctorId,
        targetDomain: 'NEUROLOGY',
        targetProviderUserId: testDoctor2Id,
        priority: 'routine',
        summary: 'Referral for autonomic nervous system evaluation.',
      });
      expect(ref).toBeDefined();
      expect(ref.target_domain).toBe('NEUROLOGY');
    });

    it('E2E-14: Doctor schedules structured follow-up status check', async () => {
      const fu = await continuityService.createFollowUp({
        serviceCaseId: testCaseId,
        createdBy: testDoctorId,
        followUpType: 'STATUS_CHECK',
        notes: 'Check-in on resting heart rate after 7 days.',
      });
      expect(fu).toBeDefined();
      expect(fu.follow_up_type).toBe('STATUS_CHECK');
    });

    it('E2E-15: Concludes consultation session and marks case completed', async () => {
      const endedSession = await sessionService.endSession({
        serviceCaseId: testCaseId,
        actorUserId: testPatientId,
        reason: 'CONSULTATION_SUCCESSFULLY_COMPLETED',
      });
      expect(endedSession.status).toBe('completed');
    });
  });

  describe('Stage 5 — Care Community Engagement & Provider Follow', () => {
    it('E2E-16: Patient follows doctor in Care Community', async () => {
      // Create community for doctor
      const slug = `heart-wellness-${randomUUID().slice(0, 8)}`;
      const comm = await communityService.createCommunity(
        testDoctorId,
        {
          name: 'Heart Health & Wellness Hub',
          slug,
          description: 'Official clinical community for cardiology care and wellness.',
          category: 'CARDIOLOGY',
          access_mode: 'PUBLIC' as any,
          rules: [
            { id: 'rule-1', title: 'Be respectful', description: 'Maintain clinical decorum' },
            { id: 'rule-2', title: 'No self-prescribing', description: 'Consult healthcare providers' },
          ],
        },
      );
      expect(comm).toBeDefined();
      testCommunityId = (comm.community_id as string) || '';

      // Approve community by admin so it is ACTIVE
      const qr = dataSource.createQueryRunner();
      await qr.connect();
      await qr.query(
        `UPDATE community.communities SET status = 'ACTIVE' WHERE community_id = $1`,
        [testCommunityId],
      );
      await qr.release();

      const follow = await followService.followProvider(
        testPatientId,
        testDoctorId,
      );
      expect(follow).toBeDefined();
    });

    it('E2E-17: Doctor publishes educational post in Care Community', async () => {
      const post = await postService.createPost(
        testDoctorId,
        testCommunityId,
        {
          title: 'Understanding Resting Heart Rate and Hydration',
          body: 'Proper hydration is essential for maintaining optimal cardiac output...',
          post_type: 'POST' as any,
          topics: ['cardiology', 'hydration'],
        },
      );
      expect(post).toBeDefined();
      expect(post.title).toContain('Resting Heart Rate');
    });
  });

  describe('Stage 6 — Unified Notifications & Delivery Truth', () => {
    it('E2E-18: Dispatches consultation notification to patient inbox', async () => {
      const qr = dataSource.createQueryRunner();
      await qr.connect();
      const rows = await qr.query(
        `INSERT INTO notification.notifications (
           user_id, patient_id, channel, custom_subject, custom_body, status, type, metadata
         ) VALUES (
           $1,
           $1,
           'in_app',
           'گزارش و پرونده مشاوره شما نهایی شد',
           'پزشک محترم پرونده بالینی و توصیه‌های درمانی را ثبت نمود.',
           'sent',
           'REMINDER',
           $2::jsonb
         ) RETURNING notification_id`,
        [testPatientId, JSON.stringify({ caseId: testCaseId })],
      );
      await qr.release();
      expect(rows).toHaveLength(1);
      testNotificationId = rows[0].notification_id;
    });

    it('E2E-19: Patient queries unread count and marks notification as read', async () => {
      const res = await notifQueryService.getUnreadCount(testPatientId);
      expect(res.unreadCount).toBeGreaterThanOrEqual(1);

      const updated = await notifStatusService.markAsRead(testNotificationId);
      expect(updated.status).toBe('read');
      expect(updated.read_at).toBeDefined();
    });

    it('E2E-20: Verifies complete journey history in database audit trail', async () => {
      const qr = dataSource.createQueryRunner();
      await qr.connect();
      const records = await qr.query(
        `SELECT record_id, status, version FROM clinical.clinical_records WHERE service_case_id = $1`,
        [testCaseId],
      );
      const attachments = await qr.query(
        `SELECT attachment_id, scan_state FROM service_case.attachments WHERE case_id = $1`,
        [testCaseId],
      );
      const referrals = await qr.query(
        `SELECT referral_id, target_domain FROM service_case.case_referrals WHERE case_id = $1`,
        [testCaseId],
      );
      await qr.release();

      expect(records.length).toBeGreaterThanOrEqual(1);
      expect(attachments.length).toBeGreaterThanOrEqual(1);
      expect(referrals.length).toBeGreaterThanOrEqual(1);
    });
  });
});
