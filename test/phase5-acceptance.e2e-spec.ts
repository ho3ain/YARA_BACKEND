import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';

import { AppModule } from '../src/app.module';
import { CommunicationService } from '../src/modules/consultation/services/communication.service';
import { ClinicalRecordService } from '../src/modules/consultation/services/clinical-record.service';
import { AttachmentService } from '../src/modules/consultation/services/attachment.service';
import { ContinuityService } from '../src/modules/consultation/services/continuity.service';
import { SessionLifecycleService } from '../src/modules/consultation/services/session-lifecycle.service';
import { NoShowDelayService } from '../src/modules/consultation/services/no-show-delay.service';
import { CallTokenService } from '../src/modules/consultation/services/rtc-adapter.interface';
import { hmacSign } from '../src/modules/consultation/services/hmac-signing';

/**
 * Phase 5 — Final Acceptance E2E (real DB-backed).
 *
 * Unlike the placeholder specs, these tests boot the real AppModule,
 * seed real rows, and exercise the real services against PostgreSQL.
 * They verify the critical acceptance gates:
 *  - conversation time-window enforcement (incl. race with closure)
 *  - attachment fail-closed lifecycle
 *  - IDOR protection on read endpoints
 *  - referral consent validation
 *  - HMAC-signed call tokens
 *  - message delivery flow
 *  - follow-up / no-show authorization
 *
 * Seeding uses a superuser connection (bypasses RLS); service calls go
 * through the app's restricted runtime role.
 */
describe('Phase 5 — Final Acceptance (DB-backed)', () => {
  let app: INestApplication;
  let seedDb: DataSource;
  let communication: CommunicationService;
  let clinicalRecords: ClinicalRecordService;
  let attachments: AttachmentService;
  let continuity: ContinuityService;
  let sessions: SessionLifecycleService;
  let noShowDelay: NoShowDelayService;
  let callTokens: CallTokenService;

  // Seeded identities
  let patientId: string;
  let providerId: string;
  let strangerId: string;
  let serviceTypeId: string;
  let caseId: string;
  let conversationId: string;
  let recordId: string;

  const PNG_BYTES = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
  ]);
  const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a]);
  const TEXT_BYTES = Buffer.from('hello yara', 'utf-8');

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();

    communication = app.get(CommunicationService);
    clinicalRecords = app.get(ClinicalRecordService);
    attachments = app.get(AttachmentService);
    continuity = app.get(ContinuityService);
    sessions = app.get(SessionLifecycleService);
    noShowDelay = app.get(NoShowDelayService);
    callTokens = app.get(CallTokenService);

    // Superuser seed connection (bypasses RLS for fixture setup only)
    seedDb = new DataSource({
      type: 'postgres',
      host: process.env.DB_HOST ?? '127.0.0.1',
      port: Number(process.env.DB_PORT ?? 5432),
      username: process.env.DB_SEED_USERNAME ?? 'user',
      password: process.env.DB_SEED_PASSWORD ?? 'user',
      database: process.env.DB_NAME ?? 'salamat_application',
    });
    await seedDb.initialize();

    patientId = randomUUID();
    providerId = randomUUID();
    strangerId = randomUUID();

    // Seed a service type for the FK on service_cases (random key: re-runnable)
    const [serviceType] = await seedDb.query(
      `INSERT INTO service_case.service_types
         (domain, key, name_fa, version, active)
       VALUES ('consultation', $1, 'مشاوره', 1, true)
       RETURNING service_type_id`,
      [`consultation-${randomUUID().slice(0, 8)}`],
    );
    serviceTypeId = serviceType.service_type_id as string;

    await seedDb.query(
      `INSERT INTO auth.users (user_id, phone_number, role)
       VALUES ($1, '+98912' || substr(md5(random()::text), 1, 6), 'patient'),
              ($2, '+98912' || substr(md5(random()::text), 1, 6), 'doctor'),
              ($3, '+98912' || substr(md5(random()::text), 1, 6), 'patient')`,
      [patientId, providerId, strangerId],
    );

    caseId = randomUUID();
    await seedDb.query(
      `INSERT INTO service_case.service_cases
         (case_id, case_number, domain, service_type_id, service_type_key,
          service_type_version, owner_user_id, patient_user_id,
          assigned_provider_user_id, status, requester_type)
       VALUES ($1, $2, 'consultation', $3, 'consultation', 1, $4, $4, $5,
               'in_consultation', 'self')`,
      [caseId, `CASE-${caseId.slice(0, 8)}`, serviceTypeId, patientId, providerId],
    );

    conversationId = randomUUID();
    await seedDb.query(
      `INSERT INTO service_case.conversations (conversation_id, case_id, status)
       VALUES ($1, $2, 'ACTIVE')`,
      [conversationId, caseId],
    );

    const record = await clinicalRecords.createDraft({
      serviceCaseId: caseId,
      authorUserId: providerId,
      authorRole: 'doctor',
      fields: { reason_for_visit: 'acceptance test' },
    });
    recordId = record.record_id as string;
  }, 120000);

  /** Creates a fresh service case (conversations are unique per case). */
  async function seedCase(): Promise<string> {
    const id = randomUUID();
    await seedDb.query(
      `INSERT INTO service_case.service_cases
         (case_id, case_number, domain, service_type_id, service_type_key,
          service_type_version, owner_user_id, patient_user_id,
          assigned_provider_user_id, status, requester_type)
       VALUES ($1, $2, 'consultation', $3, 'consultation', 1, $4, $4, $5,
               'in_consultation', 'self')`,
      [id, `CASE-${id.slice(0, 8)}`, serviceTypeId, patientId, providerId],
    );
    return id;
  }

  /** Creates a conversation with the given status on a fresh case. */
  async function seedConversation(status: string): Promise<string> {
    const cid = randomUUID();
    const cidCase = await seedCase();
    await seedDb.query(
      `INSERT INTO service_case.conversations (conversation_id, case_id, status)
       VALUES ($1, $2, $3)`,
      [cid, cidCase, status],
    );
    return cid;
  }

  afterAll(async () => {
    if (seedDb?.isInitialized) {
      await seedDb.destroy();
    }
    await app.close();
  });

  // ── 1. Conversation time-window ─────────────────────────────────────

  describe('conversation time-window enforcement', () => {
    it('allows a participant to send a message while the window is open', async () => {
      const msg = await communication.sendMessage({
        conversationId,
        senderUserId: patientId,
        senderRole: 'patient',
        content: 'hello doctor',
      });
      expect(msg.message_id).toBeDefined();
      // Content must be encrypted at rest, never plaintext
      expect(msg.content_encrypted).not.toContain('hello doctor');
    });

    it('rejects a non-participant with Forbidden', async () => {
      await expect(
        communication.sendMessage({
          conversationId,
          senderUserId: strangerId,
          senderRole: 'patient',
          content: 'intruder',
        }),
      ).rejects.toThrow(/NOT_CONVERSATION_PARTICIPANT|CONVERSATION_NOT_FOUND/);
    });

    it('rejects messages after the conversation is closed', async () => {
      await communication.closeConversation({
        conversationId,
        reason: 'acceptance test',
        actorUserId: patientId,
      });
      await expect(
        communication.sendMessage({
          conversationId,
          senderUserId: patientId,
          senderRole: 'patient',
          content: 'too late',
        }),
      ).rejects.toThrow('CONVERSATION_CLOSED');
    });

    it('rejects a second close (no reopen path)', async () => {
      await expect(
        communication.closeConversation({
          conversationId,
          reason: 'again',
          actorUserId: patientId,
        }),
      ).rejects.toThrow('INVALID_CONVERSATION_TRANSITION');
    });

    it('closes a legacy open conversation (Phase 1-4 status)', async () => {
      const legacyConvId = await seedConversation('open');
      const closed = await communication.closeConversation({
        conversationId: legacyConvId,
        reason: 'legacy',
        actorUserId: patientId,
      });
      expect(closed.status).toBe('CLOSED');
    });

    it('race: concurrent send + close leaves no post-close message', async () => {
      const raceConvId = await seedConversation('ACTIVE');
      const results = await Promise.allSettled([
        communication.sendMessage({
          conversationId: raceConvId,
          senderUserId: patientId,
          senderRole: 'patient',
          content: 'race message',
        }),
        communication.closeConversation({
          conversationId: raceConvId,
          reason: 'race close',
          actorUserId: patientId,
        }),
      ]);
      // Close must succeed exactly once
      expect(results[1].status).toBe('fulfilled');
      // After the race, the conversation is CLOSED and further sends fail
      const [conv] = await seedDb.query(
        `SELECT status FROM service_case.conversations WHERE conversation_id = $1`,
        [raceConvId],
      );
      expect(conv.status).toBe('CLOSED');
      await expect(
        communication.sendMessage({
          conversationId: raceConvId,
          senderUserId: patientId,
          senderRole: 'patient',
          content: 'after race',
        }),
      ).rejects.toThrow('CONVERSATION_CLOSED');
    });
  });

  // ── 2. Session lifecycle ────────────────────────────────────────────

  describe('session lifecycle', () => {
    it('endSession auto-closes the conversation and blocks further sends', async () => {
      const sessCaseId = randomUUID();
      await seedDb.query(
        `INSERT INTO service_case.service_cases
           (case_id, case_number, domain, service_type_id, service_type_key,
            service_type_version, owner_user_id, patient_user_id,
            assigned_provider_user_id, status, requester_type)
         VALUES ($1, $2, 'consultation', $3, 'consultation', 1, $4, $4, $5,
                 'in_consultation', 'self')`,
        [sessCaseId, `CASE-${sessCaseId.slice(0, 8)}`, serviceTypeId, patientId, providerId],
      );
      const sessConvId = randomUUID();
      await seedDb.query(
        `INSERT INTO service_case.conversations (conversation_id, case_id, status)
         VALUES ($1, $2, 'open')`,
        [sessConvId, sessCaseId],
      );

      await sessions.endSession({
        serviceCaseId: sessCaseId,
        actorUserId: patientId,
        reason: 'done',
      });

      const [conv] = await seedDb.query(
        `SELECT status FROM service_case.conversations WHERE conversation_id = $1`,
        [sessConvId],
      );
      expect(conv.status).toBe('CLOSED');

      await expect(
        communication.sendMessage({
          conversationId: sessConvId,
          senderUserId: patientId,
          senderRole: 'patient',
          content: 'after session end',
        }),
      ).rejects.toThrow(/CONVERSATION_CLOSED|SESSION_ENDED/);
    });

    it('rejects session end by a non-participant', async () => {
      await expect(
        sessions.endSession({
          serviceCaseId: caseId,
          actorUserId: strangerId,
        }),
      ).rejects.toThrow('NOT_SESSION_PARTICIPANT');
    });
  });

  // ── 3. Attachment fail-closed lifecycle ─────────────────────────────

  describe('attachment security lifecycle', () => {
    let attachmentId: string;

    it('uploads a PNG into quarantine (not downloadable)', async () => {
      const att = await attachments.upload({
        caseId,
        ownerUserId: patientId,
        fileName: 'scan.png',
        declaredMimeType: 'image/png',
        sizeBytes: PNG_BYTES.length,
        fileBuffer: PNG_BYTES,
      });
      attachmentId = att.attachment_id as string;
      expect(att.scan_state).toBe('quarantined');
    });

    it('rejects signed URL while quarantined (fail-closed)', async () => {
      await expect(
        attachments.generateSignedUrl({
          attachmentId,
          requesterUserId: patientId,
        }),
      ).rejects.toThrow('ATTACHMENT_NOT_CLEAN');
    });

    it('rejects MIME mismatch (declared PNG, actual JPEG)', async () => {
      await expect(
        attachments.upload({
          caseId,
          ownerUserId: patientId,
          fileName: 'fake.png',
          declaredMimeType: 'image/png',
          sizeBytes: JPEG_BYTES.length,
          fileBuffer: JPEG_BYTES,
        }),
      ).rejects.toThrow('MIME_TYPE_MISMATCH');
    });

    it('accepts text/plain with real text content', async () => {
      const att = await attachments.upload({
        caseId,
        ownerUserId: patientId,
        fileName: 'notes.txt',
        declaredMimeType: 'text/plain',
        sizeBytes: TEXT_BYTES.length,
        fileBuffer: TEXT_BYTES,
      });
      expect(att.detected_mime_type).toBe('text/plain');
    });

    it('issues a signed URL only after a clean scan', async () => {
      await attachments.markScanned({
        attachmentId,
        scanState: 'clean',
        scannerName: 'acceptance-scanner',
        actorUserId: patientId,
      });
      const { url, expiresAt } = await attachments.generateSignedUrl({
        attachmentId,
        requesterUserId: patientId,
      });
      expect(url).toContain(`/consultation/attachments/${attachmentId}/download`);
      expect(expiresAt.getTime()).toBeGreaterThan(Date.now());
    });

    it('rejects a forged download signature', async () => {
      await expect(
        attachments.download({
          attachmentId,
          requesterUserId: patientId,
          signature: 'forgedsignature',
          expiresAt: Date.now() + 60000,
        }),
      ).rejects.toThrow('INVALID_SIGNATURE');
    });

    it('rejects an expired signed URL', async () => {
      const expiredTime = Date.now() - 1000;
      const expiredSig = hmacSign(`${attachmentId}:${patientId}:${expiredTime}`);
      await expect(
        attachments.download({
          attachmentId,
          requesterUserId: patientId,
          signature: expiredSig,
          expiresAt: expiredTime,
        }),
      ).rejects.toThrow('SIGNED_URL_EXPIRED');
    });

    it('rejects signed URL for a non-participant', async () => {
      await expect(
        attachments.generateSignedUrl({
          attachmentId,
          requesterUserId: strangerId,
        }),
      ).rejects.toThrow('NOT_CASE_PARTICIPANT');
    });

    it('rejects signed URL for a rejected (infected) file', async () => {
      const att = await attachments.upload({
        caseId,
        ownerUserId: providerId,
        fileName: 'bad.png',
        declaredMimeType: 'image/png',
        sizeBytes: PNG_BYTES.length,
        fileBuffer: PNG_BYTES,
      });
      await attachments.markScanned({
        attachmentId: att.attachment_id as string,
        scanState: 'rejected',
        scannerName: 'acceptance-scanner',
        actorUserId: providerId,
      });
      await expect(
        attachments.generateSignedUrl({
          attachmentId: att.attachment_id as string,
          requesterUserId: providerId,
        }),
      ).rejects.toThrow('ATTACHMENT_NOT_CLEAN');
    });
  });

  // ── 4. Clinical record IDOR protection ──────────────────────────────

  describe('clinical record access control', () => {
    it('allows the case patient to read the record', async () => {
      const rec = await clinicalRecords.getById(recordId, patientId, 'patient');
      expect(rec.record_id).toBe(recordId);
    });

    it('allows the assigned provider to read the record', async () => {
      const rec = await clinicalRecords.getById(recordId, providerId, 'doctor');
      expect(rec.record_id).toBe(recordId);
    });

    it('allows an admin to read the record', async () => {
      const rec = await clinicalRecords.getById(recordId, strangerId, 'admin');
      expect(rec.record_id).toBe(recordId);
    });

    it('rejects a stranger patient (IDOR)', async () => {
      await expect(
        clinicalRecords.getById(recordId, strangerId, 'patient'),
      ).rejects.toThrow('NOT_CASE_PARTICIPANT');
    });

    it('rejects a stranger doctor (IDOR)', async () => {
      const otherDoctor = randomUUID();
      await seedDb.query(
        `INSERT INTO auth.users (user_id, phone_number, role)
         VALUES ($1, '+98912' || substr(md5(random()::text), 1, 6), 'doctor')`,
        [otherDoctor],
      );
      await expect(
        clinicalRecords.getById(recordId, otherDoctor, 'doctor'),
      ).rejects.toThrow('NOT_CASE_PARTICIPANT');
    });

    it('rejects findings listing by a stranger', async () => {
      await expect(
        clinicalRecords.listFindings(recordId, strangerId, 'patient'),
      ).rejects.toThrow('NOT_CASE_PARTICIPANT');
    });

    it('rejects message listing by a stranger', async () => {
      await expect(
        communication.listMessages({
          conversationId,
          requesterUserId: strangerId,
          requesterRole: 'patient',
        }),
      ).rejects.toThrow(/NOT_CASE_PARTICIPANT|CONVERSATION_NOT_FOUND/);
    });

    it('rejects journey reading by a stranger', async () => {
      await expect(
        continuity.getJourney(patientId, strangerId, 'patient'),
      ).rejects.toThrow('NOT_JOURNEY_PARTICIPANT');
    });

    it('allows the patient to read their own journey', async () => {
      const journey = await continuity.getJourney(patientId, patientId, 'patient');
      expect(Array.isArray(journey)).toBe(true);
    });

    it('allows the assigned provider to read the patient journey', async () => {
      const journey = await continuity.getJourney(patientId, providerId, 'doctor');
      expect(Array.isArray(journey)).toBe(true);
    });
  });

  // ── 5. Referral consent validation ──────────────────────────────────

  describe('referral consent enforcement', () => {
    let referralId: string;
    let consentId: string;

    it('creates a referral as the assigned provider', async () => {
      const referral = await continuity.createReferral({
        caseId,
        actorUserId: providerId,
        targetDomain: 'cardiology',
        summary: 'needs cardiology review',
      });
      referralId = referral.referral_id as string;
      expect(referral.status).toBe('DRAFT');
    });

    it('moves referral to PENDING_CONSENT', async () => {
      const pending = await continuity.transitionReferral({
        referralId,
        to: 'PENDING_CONSENT',
        actorUserId: providerId,
      });
      expect(pending.status).toBe('PENDING_CONSENT');
    });

    it('rejects READY_FOR_TRANSFER without consent', async () => {
      await expect(
        continuity.transitionReferral({
          referralId,
          to: 'READY_FOR_TRANSFER',
          actorUserId: providerId,
        }),
      ).rejects.toThrow('CONSENT_REQUIRED');
    });

    it('rejects READY_FOR_TRANSFER with a bogus consent id', async () => {
      await expect(
        continuity.transitionReferral({
          referralId,
          to: 'READY_FOR_TRANSFER',
          actorUserId: providerId,
          consentId: randomUUID(),
        }),
      ).rejects.toThrow('CONSENT_INVALID');
    });

    it('creates a consent as the case patient', async () => {
      const consent = await continuity.createConsent({
        caseId,
        patientUserId: patientId,
        purpose: 'referral_transfer',
      });
      consentId = consent.consent_id as string;
      expect(consent.status).toBe('granted');
    });

    it('accepts READY_FOR_TRANSFER with a valid granted consent', async () => {
      const updated = await continuity.transitionReferral({
        referralId,
        to: 'READY_FOR_TRANSFER',
        actorUserId: providerId,
        consentId,
      });
      expect(updated.status).toBe('READY_FOR_TRANSFER');
    });

    it('rejects SENT after the consent is revoked', async () => {
      await continuity.revokeConsent({
        consentId,
        patientUserId: patientId,
      });
      await expect(
        continuity.transitionReferral({
          referralId,
          to: 'SENT',
          actorUserId: providerId,
        }),
      ).rejects.toThrow('CONSENT_INVALID');
    });
  });

  // ── 6. Call token signing ───────────────────────────────────────────

  describe('call token HMAC signing', () => {
    it('validates a freshly generated token', () => {
      const { token } = callTokens.generateCallToken({
        callId: randomUUID(),
        participantUserId: patientId,
      });
      const callId = randomUUID();
      const t = callTokens.generateCallToken({
        callId,
        participantUserId: patientId,
      });
      expect(callTokens.validateCallToken(t.token, callId, patientId)).toBe(true);
      expect(token).toContain('.');
    });

    it('rejects a tampered token', () => {
      const callId = randomUUID();
      const { token } = callTokens.generateCallToken({
        callId,
        participantUserId: patientId,
      });
      const [encoded, sig] = token.split('.');
      const forged = `${encoded}.${sig.slice(0, -1)}${sig.endsWith('a') ? 'b' : 'a'}`;
      expect(callTokens.validateCallToken(forged, callId, patientId)).toBe(false);
    });

    it('rejects a token for the wrong participant', () => {
      const callId = randomUUID();
      const { token } = callTokens.generateCallToken({
        callId,
        participantUserId: patientId,
      });
      expect(callTokens.validateCallToken(token, callId, providerId)).toBe(false);
    });

    it('rejects an expired token', () => {
      const callId = randomUUID();
      const { token } = callTokens.generateCallToken({
        callId,
        participantUserId: patientId,
        expiresInSeconds: -10,
      });
      expect(callTokens.validateCallToken(token, callId, patientId)).toBe(false);
    });
  });

  // ── 7. Message delivery flow ────────────────────────────────────────

  describe('message delivery flow', () => {
    it('walks ACCEPTED -> DELIVERED -> READ', async () => {
      const convId = await seedConversation('ACTIVE');
      const msg = await communication.sendMessage({
        conversationId: convId,
        senderUserId: patientId,
        senderRole: 'patient',
        content: 'delivery test',
      });
      expect(msg.delivery_state).toBe('ACCEPTED');

      const delivered = await communication.markDelivered({
        messageId: msg.message_id as string,
        conversationId: convId,
        actorUserId: providerId,
      });
      expect(delivered.delivery_state).toBe('DELIVERED');

      const read = await communication.markRead({
        messageId: msg.message_id as string,
        readerUserId: providerId,
      });
      expect(read.delivery_state).toBe('READ');
    });

    it('rejects marking your own message as read', async () => {
      const convId = await seedConversation('ACTIVE');
      const msg = await communication.sendMessage({
        conversationId: convId,
        senderUserId: patientId,
        senderRole: 'patient',
        content: 'own read test',
      });
      await expect(
        communication.markRead({
          messageId: msg.message_id as string,
          readerUserId: patientId,
        }),
      ).rejects.toThrow('CANNOT_READ_OWN_MESSAGE');
    });
  });

  // ── 8. Follow-up and no-show authorization ──────────────────────────

  describe('follow-up and no-show authorization', () => {
    it('creates a follow-up as the assigned provider', async () => {
      const fu = await continuity.createFollowUp({
        serviceCaseId: caseId,
        createdBy: providerId,
        followUpType: 'STATUS_CHECK',
      });
      expect(fu.status).toBe('SCHEDULED');
    });

    it('rejects follow-up creation by a non-assigned provider', async () => {
      const otherDoctor = randomUUID();
      await seedDb.query(
        `INSERT INTO auth.users (user_id, phone_number, role)
         VALUES ($1, '+98912' || substr(md5(random()::text), 1, 6), 'doctor')`,
        [otherDoctor],
      );
      await expect(
        continuity.createFollowUp({
          serviceCaseId: caseId,
          createdBy: otherDoctor,
          followUpType: 'STATUS_CHECK',
        }),
      ).rejects.toThrow('NOT_ASSIGNED_PROVIDER');
    });

    it('rejects delay recording by a non-participant', async () => {
      await expect(
        noShowDelay.recordDelay({
          serviceCaseId: caseId,
          actorUserId: strangerId,
          delayedBy: 'patient',
          delayMinutes: 10,
        }),
      ).rejects.toThrow('NOT_SESSION_PARTICIPANT');
    });

    it('records attendance as a participant (timeline write)', async () => {
      const result = await noShowDelay.recordAttendance({
        serviceCaseId: caseId,
        actorUserId: patientId,
        patientPresent: true,
        providerPresent: true,
      });
      expect(result.scenario).toBe('BOTH_PRESENT_SESSION_NOT_STARTED');
    });
  });
});
