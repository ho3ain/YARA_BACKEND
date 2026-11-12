import { BadRequestException, ForbiddenException } from '@nestjs/common';

import { AuditService } from '../../audit/services/audit.service';
import { EncryptionService } from '../../security/services/encryption.service';
import { RlsContextService } from '../../security/services/rls-context.service';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { ServiceCase } from '../entities/service-case.entity';
import {
  createInMemoryHarness,
  type InMemoryHarness,
} from '../testing/in-memory-data-source';
import { CaseAccessPolicyService } from './access-policy.service';
import { CaseWorkflowService } from './workflow.service';
import { CaseOutboxService } from './outbox.service';
import { CaseConversationService } from './conversation.service';

const patient: AuthenticatedUser = {
  sub: 'p1',
  user_id: 'p1',
  role: UserRole.PATIENT,
};
const pharmacist: AuthenticatedUser = {
  sub: 'ph1',
  user_id: 'ph1',
  role: UserRole.PHARMACIST,
};
const KEY = 'b'.repeat(64);

interface TransitionInput {
  to: string;
  manager: InMemoryHarness['manager'];
  finalAnswerMessageId?: string | null;
  referralId?: string | null;
  followUpCount?: number;
  patientReplyDueAt?: Date | null;
  finalAnswerDueAt?: Date | null;
  slaWarningAt?: Date | null;
  firstResponseAt?: Date | null;
}

function workflowStub(): {
  workflow: CaseWorkflowService;
  transitionMock: jest.Mock;
} {
  const transitionMock = jest.fn(async (input: TransitionInput) => {
    const repo = input.manager.getRepository(ServiceCase);
    const row = await repo.findOne({ where: { case_id: 'case-1' } });
    const patch: Record<string, unknown> = {
      status: input.to,
      version: Number(row?.version ?? 0) + 1,
    };
    if (input.finalAnswerMessageId !== undefined)
      patch.final_answer_message_id = input.finalAnswerMessageId;
    if (input.referralId !== undefined) patch.referral_id = input.referralId;
    if (input.followUpCount !== undefined)
      patch.follow_up_count = input.followUpCount;
    if (input.patientReplyDueAt !== undefined)
      patch.patient_reply_due_at = input.patientReplyDueAt;
    if (input.finalAnswerDueAt !== undefined)
      patch.final_answer_due_at = input.finalAnswerDueAt;
    if (input.slaWarningAt !== undefined)
      patch.sla_warning_at = input.slaWarningAt;
    if (input.firstResponseAt !== undefined)
      patch.first_response_at = input.firstResponseAt;
    await repo.update({ case_id: 'case-1' }, patch);
    return { ...(row ?? {}), ...patch } as ServiceCase;
  });
  const workflow = {
    transition: transitionMock,
  } as unknown as CaseWorkflowService;
  return { workflow, transitionMock };
}

function setup(status: string) {
  const harness = createInMemoryHarness();
  // Unit SQL boundary double, not PostgreSQL/authorization acceptance evidence.
  harness.queryImpl.current = (sql) =>
    Promise.resolve(
      sql.includes('provider_is_eligible') ? [{ allowed: true }] : [],
    );
  harness.add('User', {
    user_id: pharmacist.user_id,
    role: UserRole.PHARMACIST,
    status: 'active',
  });
  harness.add('ServicePolicy', {
    domain: 'pharmacist_services',
    key: 'consent',
    version: 1,
    active: true,
    config: {
      policy_version: 'test-current',
      clinical_operation_scopes: { messages: 'case_messaging' },
      approved_purposes: {
        case_messaging: {
          text_version: 'test-text',
          scopes: ['case_messaging'],
        },
      },
    },
  });
  harness.add('CaseConsent', {
    consent_id: 'consent-1',
    case_id: 'case-1',
    service_type_id: 'service-1',
    patient_user_id: patient.user_id,
    status: 'granted',
    revoked_at: null,
    granted_at: new Date(Date.now() - 1000),
    expires_at: new Date(Date.now() + 600000),
    purpose: 'case_messaging',
    scopes: ['case_messaging'],
    policy_version: 'test-current',
    approved_purpose_version: 'test-current',
    consent_text_version: 'test-text',
    approval_status: 'engineering_validated',
  });
  harness.add('ServiceCase', {
    domain: 'pharmacist_services',
    case_id: 'case-1',
    service_type_id: 'service-1',
    owner_user_id: patient.user_id,
    patient_user_id: patient.user_id,
    assigned_provider_user_id: pharmacist.user_id,
    conversation_id: 'conv-1',
    status,
    version: 0,
    follow_up_count: 0,
    final_answer_message_id: null,
    referral_id: null,
    payment_id: null,
    price_snapshot: null,
    sla_policy_id: 'sla-1',
    final_answer_due_at: new Date('2026-11-06T12:00:00Z'),
  });
  harness.add('CaseConversation', {
    conversation_id: 'conv-1',
    case_id: 'case-1',
    service_type_id: 'service-1',
    status: 'open',
    last_message_seq: 0,
    version: 0,
  });
  harness.add('ServicePolicy', {
    domain: 'pharmacist_services',
    key: 'follow_up',
    version: 1,
    active: true,
    config: { max_followups: 1 },
  });
  harness.add('ServicePolicy', {
    domain: 'pharmacist_services',
    key: 'safety',
    version: 1,
    active: true,
    config: {
      policy_version: 'test-v1',
      allowed_referral_domains: ['medical_services'],
      notice_templates: {
        scope_notice_fa: 'تست',
        emergency_notice_fa: 'تست',
        consultation_notice_fa: 'تست',
      },
    },
  });
  harness.add('SlaPolicy', {
    sla_policy_id: 'sla-1',
    service_type_id: 'type-1',
    priority: 'standard',
    version: 1,
    acceptance_due_minutes: 30,
    first_response_due_minutes: 60,
    final_answer_due_minutes: 180,
    patient_reply_due_minutes: 45,
    warning_minutes: 10,
    active: true,
  });
  const auditLog = jest.fn().mockResolvedValue(undefined);
  const outboxEnqueue = jest.fn().mockResolvedValue(undefined);
  const applyActor = jest.fn().mockResolvedValue(undefined);
  const audit = { log: auditLog } as unknown as AuditService;
  const outbox = { enqueue: outboxEnqueue } as unknown as CaseOutboxService;
  const rls = {
    applyActor,
    withService: (
      service: string,
      work: (manager: unknown) => Promise<unknown>,
    ) => {
      void service;
      return work(harness.manager);
    },
  } as unknown as RlsContextService;
  const encryption = new EncryptionService();
  const stubbed = workflowStub();
  const workflow = stubbed.workflow;
  const conversation = new CaseConversationService(
    harness.dataSource,
    encryption,
    new CaseAccessPolicyService(),
    workflow,
    audit,
    outbox,
    rls,
  );
  return {
    harness,
    conversation,
    encryption,
    workflow,
    audit,
    outbox,
    auditLog,
    outboxEnqueue,
    applyActor,
    transitionMock: stubbed.transitionMock,
  };
}

describe('Conversation / messaging / follow-up / final answer / referral', () => {
  let previousKey: string | undefined;
  beforeAll(() => {
    previousKey = process.env.MEDICAL_DATA_KEY;
    process.env.MEDICAL_DATA_KEY = KEY;
  });
  afterAll(() => {
    if (previousKey === undefined) delete process.env.MEDICAL_DATA_KEY;
    else process.env.MEDICAL_DATA_KEY = previousKey;
  });

  it('encrypts content, derives sender role from identity and orders messages deterministically', async () => {
    const { harness, conversation, encryption } = setup('in_consultation');
    await conversation.sendText('case-1', patient, 'سؤال بیمار', 'msg-1');
    await conversation.sendText('case-1', pharmacist, 'پاسخ داروساز', 'msg-2');
    const rows = harness.repository('CaseMessage');
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.conversation_seq)).toEqual([1, 2]);
    expect(rows[0].sender_role).toBe('patient');
    expect(rows[1].sender_role).toBe('pharmacist');
    expect(rows[0].content_encrypted).not.toContain('سؤال بیمار');
    expect(encryption.decrypt(rows[0].content_encrypted as string)).toBe(
      'سؤال بیمار',
    );
  });

  it('withdrawal denies provider message read and write without producing a message', async () => {
    const { harness, conversation } = setup('in_consultation');
    harness.repository('CaseConsent')[0].revoked_at = new Date();
    await expect(
      conversation.sendText('case-1', pharmacist, 'must not send'),
    ).rejects.toThrow('CURRENT_CASE_SCOPED_CONSENT_REQUIRED');
    await expect(
      conversation.listMessages('case-1', pharmacist, 1, 20),
    ).rejects.toThrow('CURRENT_CASE_SCOPED_CONSENT_REQUIRED');
    expect(harness.repository('CaseMessage')).toHaveLength(0);
  });

  it('deduplicates a resent message with the same Idempotency-Key', async () => {
    const { harness, conversation } = setup('in_consultation');
    const first = await conversation.sendText(
      'case-1',
      patient,
      'یک پیام',
      'dedupe-1',
    );
    const replay = await conversation.sendText(
      'case-1',
      patient,
      'یک پیام',
      'dedupe-1',
    );
    expect(replay.message_id).toBe(first.message_id);
    expect(harness.repository('CaseMessage')).toHaveLength(1);
    expect(harness.repository('CaseConversation')[0].last_message_seq).toBe(1);
  });

  it('blocks messages outside an open consultation status', async () => {
    const { conversation } = setup('draft');
    await expect(
      conversation.sendText('case-1', patient, 'question'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('limits follow-ups by policy, records the patient reply and resumes the pharmacist clock', async () => {
    const { conversation, harness, transitionMock, outboxEnqueue } =
      setup('in_consultation');
    await conversation.requestAdditionalInformation(
      'case-1',
      pharmacist,
      'لطفاً نام دارو را بفرستید',
    );
    expect(harness.repository('ServiceCase')[0].status).toBe(
      'awaiting_patient',
    );
    expect(harness.repository('ServiceCase')[0].follow_up_count).toBe(1);
    expect(outboxEnqueue).toHaveBeenCalledWith(
      harness.manager,
      expect.objectContaining({
        eventType: 'additional_information.requested',
      }),
    );
    await conversation.patientReply('case-1', patient, 'نام دارو: تست');
    expect(harness.repository('ServiceCase')[0].status).toBe('in_consultation');
    await expect(
      conversation.requestAdditionalInformation(
        'case-1',
        pharmacist,
        'سؤال دوم',
      ),
    ).rejects.toThrow('FOLLOW_UP_LIMIT_REACHED');
    expect(transitionMock).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'in_consultation', actorKind: 'patient' }),
    );
  });

  it('requires a valid final answer before completion', async () => {
    const { conversation } = setup('accepted');
    await expect(
      conversation.submitFinalAnswer('case-1', pharmacist, '   '),
    ).rejects.toBeInstanceOf(BadRequestException);
    const answer = await conversation.submitFinalAnswer(
      'case-1',
      pharmacist,
      'پاسخ نهایی',
    );
    expect(answer.message_type).toBe('final_answer');
    const { conversation: completeConversation } = setup('answered');
    await expect(
      completeConversation.complete('case-1', patient),
    ).rejects.toThrow('FINAL_ANSWER_OR_REFERRAL_REQUIRED');
  });

  it('records a policy-approved referral without copying health data', async () => {
    const { conversation, harness, transitionMock } = setup('in_consultation');
    await expect(
      conversation.refer('case-1', pharmacist, 'unapproved_domain', 'دلیل'),
    ).rejects.toBeInstanceOf(BadRequestException);
    const referral = await conversation.refer(
      'case-1',
      pharmacist,
      'medical_services',
      'نیاز به پزشک',
    );
    expect(referral.target_domain).toBe('medical_services');
    expect(JSON.stringify(referral.permitted_data)).not.toContain('سلامت');
    expect(harness.repository('CaseReferral')).toHaveLength(1);
    expect(transitionMock).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'referred', actorKind: 'provider' }),
    );
  });

  it('paginates and decrypts the transcript only for an authorized participant', async () => {
    const { conversation } = setup('in_consultation');
    await conversation.sendText('case-1', patient, 'اول');
    await conversation.sendText('case-1', pharmacist, 'دوم');
    const page = await conversation.listMessages('case-1', patient, 1, 1);
    expect(page.total).toBe(2);
    expect(page.items).toHaveLength(1);
    expect(page.items[0].content).toBe('اول');
    await expect(
      conversation.listMessages(
        'case-1',
        {
          ...patient,
          user_id: 'other-patient',
          sub: 'other-patient',
        },
        1,
        10,
      ),
    ).rejects.toThrow('CROSS_PATIENT_ACCESS_DENIED');
  });

  it('rejects a normal message on a completed case', async () => {
    const { conversation } = setup('completed');
    await expect(
      conversation.sendText('case-1', patient, 'بعد از تکمیل'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
