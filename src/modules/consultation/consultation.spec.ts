import {
  assertCallSessionTransition,
  assertClinicalRecordTransition,
  assertClinicalScope,
  assertConversationTransition,
  assertFollowUpTransition,
  assertMessageDeliveryTransition,
  assertReferralTransition,
} from './consultation.constants';

describe('Phase 5 — consultation state machines', () => {
  describe('conversation lifecycle', () => {
    it('allows CREATED -> ACTIVE', () => {
      expect(() =>
        assertConversationTransition('CREATED', 'ACTIVE'),
      ).not.toThrow();
    });

    it('allows ACTIVE -> CLOSED', () => {
      expect(() =>
        assertConversationTransition('ACTIVE', 'CLOSED'),
      ).not.toThrow();
    });

    it('allows CLOSED -> ARCHIVED', () => {
      expect(() =>
        assertConversationTransition('CLOSED', 'ARCHIVED'),
      ).not.toThrow();
    });

    it('rejects CLOSED -> ACTIVE (cannot reopen)', () => {
      expect(() => assertConversationTransition('CLOSED', 'ACTIVE')).toThrow(
        'INVALID_CONVERSATION_TRANSITION',
      );
    });

    it('rejects ARCHIVED -> ACTIVE (terminal)', () => {
      expect(() => assertConversationTransition('ARCHIVED', 'ACTIVE')).toThrow(
        'INVALID_CONVERSATION_TRANSITION',
      );
    });
  });

  describe('message delivery lifecycle', () => {
    it('allows ACCEPTED -> SENT', () => {
      expect(() =>
        assertMessageDeliveryTransition('ACCEPTED', 'SENT'),
      ).not.toThrow();
    });

    it('allows SENT -> DELIVERED', () => {
      expect(() =>
        assertMessageDeliveryTransition('SENT', 'DELIVERED'),
      ).not.toThrow();
    });

    it('allows DELIVERED -> READ', () => {
      expect(() =>
        assertMessageDeliveryTransition('DELIVERED', 'READ'),
      ).not.toThrow();
    });

    it('rejects READ -> DELIVERED (terminal)', () => {
      expect(() =>
        assertMessageDeliveryTransition('READ', 'DELIVERED'),
      ).toThrow('INVALID_MESSAGE_DELIVERY_TRANSITION');
    });

    it('rejects ACCEPTED -> READ (must go through SENT/DELIVERED)', () => {
      expect(() => assertMessageDeliveryTransition('ACCEPTED', 'READ')).toThrow(
        'INVALID_MESSAGE_DELIVERY_TRANSITION',
      );
    });
  });

  describe('call session lifecycle', () => {
    it('allows CREATED -> PREPARING', () => {
      expect(() =>
        assertCallSessionTransition('CREATED', 'PREPARING'),
      ).not.toThrow();
    });

    it('allows PREPARING -> READY', () => {
      expect(() =>
        assertCallSessionTransition('PREPARING', 'READY'),
      ).not.toThrow();
    });

    it('allows READY -> ACTIVE', () => {
      expect(() =>
        assertCallSessionTransition('READY', 'ACTIVE'),
      ).not.toThrow();
    });

    it('allows ACTIVE -> INTERRUPTED', () => {
      expect(() =>
        assertCallSessionTransition('ACTIVE', 'INTERRUPTED'),
      ).not.toThrow();
    });

    it('allows INTERRUPTED -> ACTIVE (recovery)', () => {
      expect(() =>
        assertCallSessionTransition('INTERRUPTED', 'ACTIVE'),
      ).not.toThrow();
    });

    it('allows ACTIVE -> ENDED', () => {
      expect(() =>
        assertCallSessionTransition('ACTIVE', 'ENDED'),
      ).not.toThrow();
    });

    it('rejects ENDED -> ACTIVE (terminal)', () => {
      expect(() => assertCallSessionTransition('ENDED', 'ACTIVE')).toThrow(
        'INVALID_CALL_TRANSITION',
      );
    });

    it('rejects CREATED -> ACTIVE (must go through PREPARING/READY)', () => {
      expect(() => assertCallSessionTransition('CREATED', 'ACTIVE')).toThrow(
        'INVALID_CALL_TRANSITION',
      );
    });
  });

  describe('clinical record lifecycle', () => {
    it('allows DRAFT -> FINALIZED', () => {
      expect(() =>
        assertClinicalRecordTransition('DRAFT', 'FINALIZED'),
      ).not.toThrow();
    });

    it('allows FINALIZED -> AMENDED', () => {
      expect(() =>
        assertClinicalRecordTransition('FINALIZED', 'AMENDED'),
      ).not.toThrow();
    });

    it('allows FINALIZED -> SUPERSEDED', () => {
      expect(() =>
        assertClinicalRecordTransition('FINALIZED', 'SUPERSEDED'),
      ).not.toThrow();
    });

    it('rejects FINALIZED -> DRAFT (cannot revert)', () => {
      expect(() =>
        assertClinicalRecordTransition('FINALIZED', 'DRAFT'),
      ).toThrow('INVALID_CLINICAL_RECORD_TRANSITION');
    });

    it('rejects SUPERSEDED -> FINALIZED (terminal)', () => {
      expect(() =>
        assertClinicalRecordTransition('SUPERSEDED', 'FINALIZED'),
      ).toThrow('INVALID_CLINICAL_RECORD_TRANSITION');
    });
  });

  describe('referral lifecycle', () => {
    it('allows DRAFT -> PENDING_CONSENT', () => {
      expect(() =>
        assertReferralTransition('DRAFT', 'PENDING_CONSENT'),
      ).not.toThrow();
    });

    it('allows PENDING_CONSENT -> READY_FOR_TRANSFER', () => {
      expect(() =>
        assertReferralTransition('PENDING_CONSENT', 'READY_FOR_TRANSFER'),
      ).not.toThrow();
    });

    it('allows READY_FOR_TRANSFER -> SENT', () => {
      expect(() =>
        assertReferralTransition('READY_FOR_TRANSFER', 'SENT'),
      ).not.toThrow();
    });

    it('allows SENT -> ACCEPTED', () => {
      expect(() => assertReferralTransition('SENT', 'ACCEPTED')).not.toThrow();
    });

    it('allows ACCEPTED -> COMPLETED', () => {
      expect(() =>
        assertReferralTransition('ACCEPTED', 'COMPLETED'),
      ).not.toThrow();
    });

    it('rejects DRAFT -> SENT (must go through consent)', () => {
      expect(() => assertReferralTransition('DRAFT', 'SENT')).toThrow(
        'INVALID_REFERRAL_TRANSITION',
      );
    });

    it('rejects COMPLETED -> SENT (terminal)', () => {
      expect(() => assertReferralTransition('COMPLETED', 'SENT')).toThrow(
        'INVALID_REFERRAL_TRANSITION',
      );
    });
  });

  describe('follow-up lifecycle', () => {
    it('allows SCHEDULED -> PENDING', () => {
      expect(() =>
        assertFollowUpTransition('SCHEDULED', 'PENDING'),
      ).not.toThrow();
    });

    it('allows PENDING -> COMPLETED', () => {
      expect(() =>
        assertFollowUpTransition('PENDING', 'COMPLETED'),
      ).not.toThrow();
    });

    it('rejects COMPLETED -> PENDING (terminal)', () => {
      expect(() => assertFollowUpTransition('COMPLETED', 'PENDING')).toThrow(
        'INVALID_FOLLOW_UP_TRANSITION',
      );
    });
  });

  describe('clinical scope validation', () => {
    it('allows doctor to set provider_assessment', () => {
      expect(() =>
        assertClinicalScope('doctor', { provider_assessment: 'test' }),
      ).not.toThrow();
    });

    it('allows doctor to set prescription_reference_id', () => {
      expect(() =>
        assertClinicalScope('doctor', {
          prescription_reference_id: '00000000-0000-0000-0000-000000000000',
        }),
      ).not.toThrow();
    });

    it('rejects pharmacist setting provider_assessment', () => {
      expect(() =>
        assertClinicalScope('pharmacist', { provider_assessment: 'test' }),
      ).toThrow('CLINICAL_SCOPE_VIOLATION');
    });

    it('rejects pharmacist setting prescription_reference_id', () => {
      expect(() =>
        assertClinicalScope('pharmacist', {
          prescription_reference_id: '00000000-0000-0000-0000-000000000000',
        }),
      ).toThrow('CLINICAL_SCOPE_VIOLATION');
    });

    it('allows pharmacist to set recommendations', () => {
      expect(() =>
        assertClinicalScope('pharmacist', { recommendations: 'test' }),
      ).not.toThrow();
    });

    it('allows both to set reason_for_visit', () => {
      expect(() =>
        assertClinicalScope('doctor', { reason_for_visit: 'test' }),
      ).not.toThrow();
      expect(() =>
        assertClinicalScope('pharmacist', { reason_for_visit: 'test' }),
      ).not.toThrow();
    });
  });
});
