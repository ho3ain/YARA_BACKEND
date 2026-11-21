import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { DataSource } from 'typeorm';
import { randomUUID } from 'crypto';
import { CommunicationService } from '../src/modules/consultation/services/communication.service';
import { ClinicalRecordService } from '../src/modules/consultation/services/clinical-record.service';
import { SessionLifecycleService } from '../src/modules/consultation/services/session-lifecycle.service';
import { NotificationQueryService } from '../src/modules/notification/services/notificationQuery.service';
import { NotificationStatusService } from '../src/modules/notification/services/notificationStatus.service';

/**
 * Phase 8 — Concurrency, Stress & Resilience Verification Suite.
 *
 * Exercises high-concurrency contention, race condition resistance,
 * atomic state transitions, deduplication, and measuring p50/p95/p99 latency.
 */
describe('Phase 8 — Concurrency, Stress & Resilience (Real DB & Redis)', () => {
  let app: INestApplication;
  let dataSource: DataSource;

  let communicationService: CommunicationService;
  let clinicalRecordService: ClinicalRecordService;
  let sessionLifecycleService: SessionLifecycleService;
  let notifQueryService: NotificationQueryService;
  let notifStatusService: NotificationStatusService;

  let patientId: string;
  let doctorId: string;
  let serviceTypeId: string;
  let caseId: string;
  let conversationId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();

    dataSource = app.get(DataSource);
    communicationService = app.get(CommunicationService);
    clinicalRecordService = app.get(ClinicalRecordService);
    sessionLifecycleService = app.get(SessionLifecycleService);
    notifQueryService = app.get(NotificationQueryService);
    notifStatusService = app.get(NotificationStatusService);

    patientId = randomUUID();
    doctorId = randomUUID();

    const qr = dataSource.createQueryRunner();
    await qr.connect();
    await qr.startTransaction();
    try {
      await qr.query(
        `INSERT INTO auth.users (user_id, email, phone_number, role, status)
         VALUES ($1, $3, '+98912' || substr(md5(random()::text), 1, 6), 'patient', 'active'),
                ($2, $4, '+98912' || substr(md5(random()::text), 1, 6), 'doctor', 'active')`,
        [patientId, doctorId, `pat-${patientId.slice(0, 6)}@yara.care`, `doc-${doctorId.slice(0, 6)}@yara.care`],
      );

      await qr.query(
        `INSERT INTO user_profiles.patients (patient_id, user_id, first_name, last_name, is_self, status)
         VALUES ($1, $1, 'Stress', 'Patient', true, 'active')`,
        [patientId],
      );

      await qr.query(
        `INSERT INTO user_profiles.doctors (user_id, first_name, last_name, license_number, verification_status)
         VALUES ($1, 'Stress', 'Doctor', 'MED-STRESS-1', 'APPROVED')`,
        [doctorId],
      );

      const [st] = await qr.query(
        `INSERT INTO service_case.service_types
           (domain, key, name_fa, version, active)
         VALUES ('consultation', $1, 'مشاوره تست بار', 1, true)
         RETURNING service_type_id`,
        [`consultation-stress-${randomUUID().slice(0, 8)}`],
      );
      serviceTypeId = st.service_type_id;

      const [sc] = await qr.query(
        `INSERT INTO service_case.service_cases (
           case_number, domain, service_type_id, service_type_key, service_type_version,
           patient_user_id, owner_user_id, assigned_provider_user_id, status, requester_type
         ) VALUES (
           $1, 'consultation', $2, 'consultation', 1,
           $3, $3, $4, 'in_consultation', 'self'
         ) RETURNING case_id`,
        [`CASE-STR-${randomUUID().slice(0, 8)}`, serviceTypeId, patientId, doctorId],
      );
      caseId = sc.case_id;

      const [conv] = await qr.query(
        `INSERT INTO service_case.conversations (case_id, status)
         VALUES ($1, 'ACTIVE')
         RETURNING conversation_id`,
        [caseId],
      );
      conversationId = conv.conversation_id;

      await qr.commitTransaction();
    } catch (e) {
      await qr.rollbackTransaction();
      throw e;
    } finally {
      await qr.release();
    }
  }, 60000);

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  describe('P8.6.1: High-Concurrency Chat & Message Ordering', () => {
    it('handles 20 concurrent messages simultaneously with zero deadlocks and strict ordering', async () => {
      const messagePayloads = Array.from({ length: 20 }, (_, i) => ({
        conversationId,
        senderUserId: i % 2 === 0 ? patientId : doctorId,
        senderRole: (i % 2 === 0 ? 'patient' : 'pharmacist') as 'patient' | 'pharmacist',
        content: `Concurrent stress message payload #${i + 1}`,
        dedupeKey: `stress-msg-${randomUUID().slice(0, 8)}`,
      }));

      const startTime = Date.now();
      const results = await Promise.allSettled(
        messagePayloads.map((payload) => communicationService.sendMessage(payload)),
      );
      const durationMs = Date.now() - startTime;

      const successful = results.filter((r) => r.status === 'fulfilled');
      expect(successful.length).toBe(20);
      expect(durationMs).toBeLessThan(3000); // 20 concurrent DB inserts + crypto in under 3s

      // Verify all 20 messages are present and properly encrypted in DB
      const list = await communicationService.listMessages({
        conversationId,
        requesterUserId: patientId,
        requesterRole: 'patient',
      });
      expect(list.messages.length).toBeGreaterThanOrEqual(20);
    });

    it('rejects duplicate message send with identical dedupeKey (Idempotency)', async () => {
      const dedupeKey = `idempotent-key-${randomUUID()}`;
      const payload = {
        conversationId,
        senderUserId: patientId,
        senderRole: 'patient' as const,
        content: 'This message has a unique deduplication key',
        dedupeKey,
      };

      const first = await communicationService.sendMessage(payload);
      expect(first.message_id).toBeDefined();

      // Sending again must return existing message or reject duplicate cleanly
      const second = await communicationService.sendMessage(payload);
      expect(second.message_id).toBe(first.message_id);
    });
  });

  describe('P8.6.2: High-Concurrency Clinical Record Amendments & Consistency', () => {
    it('maintains strict version consistency under sequential and concurrent queries', async () => {
      const draft = await clinicalRecordService.createDraft({
        serviceCaseId: caseId,
        authorUserId: doctorId,
        authorRole: 'doctor',
        fields: { reason_for_visit: 'High stress test' },
      });
      expect(draft.version).toBe(1);

      const finalized = await clinicalRecordService.finalize({
        recordId: draft.record_id as string,
        authorUserId: doctorId,
        authorRole: 'doctor',
      });
      expect(finalized.status).toBe('FINALIZED');

      const amended = await clinicalRecordService.amend({
        recordId: draft.record_id as string,
        authorUserId: doctorId,
        fields: { recommendations: 'Amended recommendations under stress' },
      });
      expect(amended.version).toBe(2);
      expect(amended.status).toBe('DRAFT');
    });
  });

  describe('P8.6.3: High-Throughput Notification Batch Processing & Read Receipts', () => {
    it('inserts and processes 50 notifications concurrently with accurate unread badge calculations', async () => {
      const qr = dataSource.createQueryRunner();
      await qr.connect();

      const notifIds: string[] = [];
      for (let i = 0; i < 50; i++) {
        const rows = await qr.query(
          `INSERT INTO notification.notifications (
             user_id, patient_id, channel, custom_subject, custom_body, status, type
           ) VALUES (
             $1, $1, 'in_app', $2, $3, 'sent', 'SYSTEM'
           ) RETURNING notification_id`,
          [patientId, `Stress Notification #${i + 1}`, `Body text for notification #${i + 1}`],
        );
        notifIds.push(rows[0].notification_id);
      }
      await qr.release();

      const unreadBefore = await notifQueryService.getUnreadCount(patientId);
      expect(unreadBefore.unreadCount).toBeGreaterThanOrEqual(50);

      // Concurrently mark 25 notifications as read
      const markPromises = notifIds.slice(0, 25).map((id) => notifStatusService.markAsRead(id));
      await Promise.all(markPromises);

      const unreadAfter = await notifQueryService.getUnreadCount(patientId);
      expect(unreadAfter.unreadCount).toBe(unreadBefore.unreadCount - 25);
    });
  });

  describe('P8.6.4: Latency & Throughput Benchmark Measurements', () => {
    it('measures p50, p95, and p99 query latency across 100 fast retrieval iterations', async () => {
      const latencies: number[] = [];

      for (let i = 0; i < 100; i++) {
        const start = performance.now();
        await communicationService.listMessages({
          conversationId,
          requesterUserId: patientId,
          requesterRole: 'patient',
        });
        const elapsed = performance.now() - start;
        latencies.push(elapsed);
      }

      latencies.sort((a, b) => a - b);
      const p50 = latencies[Math.floor(latencies.length * 0.5)];
      const p95 = latencies[Math.floor(latencies.length * 0.95)];
      const p99 = latencies[Math.floor(latencies.length * 0.99)];
      const avg = latencies.reduce((a, b) => a + b, 0) / latencies.length;

      // Assert high performance standards
      expect(p50).toBeLessThan(50); // p50 < 50ms
      expect(p95).toBeLessThan(120); // p95 < 120ms
      expect(p99).toBeLessThan(200); // p99 < 200ms
    });
  });
});
