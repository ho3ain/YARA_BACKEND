import { ConflictException } from '@nestjs/common';

import {
  assertBookingRefundTransition,
  assertBookingTransition,
  assertPaymentIntentTransition,
  assertPayoutTransition,
  applyBps,
  assertMinorUnits,
  isEffectivePolicy,
} from './booking.constants';

describe('Phase 4 — booking state machines', () => {
  describe('booking lifecycle', () => {
    it('allows HELD -> CONFIRMED by system', () => {
      expect(() =>
        assertBookingTransition('HELD', 'CONFIRMED', 'system'),
      ).not.toThrow();
    });

    it('allows HELD -> EXPIRED by system', () => {
      expect(() =>
        assertBookingTransition('HELD', 'EXPIRED', 'system'),
      ).not.toThrow();
    });

    it('allows CONFIRMED -> CANCELLED by patient', () => {
      expect(() =>
        assertBookingTransition('CONFIRMED', 'CANCELLED', 'patient'),
      ).not.toThrow();
    });

    it('allows CONFIRMED -> RESCHEDULED by patient', () => {
      expect(() =>
        assertBookingTransition('CONFIRMED', 'RESCHEDULED', 'patient'),
      ).not.toThrow();
    });

    it('allows CONFIRMED -> IN_PROGRESS by system', () => {
      expect(() =>
        assertBookingTransition('CONFIRMED', 'IN_PROGRESS', 'system'),
      ).not.toThrow();
    });

    it('allows IN_PROGRESS -> COMPLETED by system', () => {
      expect(() =>
        assertBookingTransition('IN_PROGRESS', 'COMPLETED', 'system'),
      ).not.toThrow();
    });

    it('rejects COMPLETED -> CANCELLED (terminal)', () => {
      expect(() =>
        assertBookingTransition('COMPLETED', 'CANCELLED', 'patient'),
      ).toThrow(ConflictException);
    });

    it('allows EXPIRED -> CONFIRMED only for system payment recovery', () => {
      expect(() =>
        assertBookingTransition('EXPIRED', 'CONFIRMED', 'system'),
      ).not.toThrow();
      expect(() =>
        assertBookingTransition('EXPIRED', 'CONFIRMED', 'patient'),
      ).toThrow(ConflictException);
    });

    it('rejects CANCELLED -> CONFIRMED (terminal)', () => {
      expect(() =>
        assertBookingTransition('CANCELLED', 'CONFIRMED', 'system'),
      ).toThrow(ConflictException);
    });

    it('allows patient confirming a booking (post-payment manual confirm)', () => {
      expect(() =>
        assertBookingTransition('HELD', 'CONFIRMED', 'patient'),
      ).not.toThrow();
    });

    it('allows HELD -> PENDING_CONFIRMATION by patient and system', () => {
      expect(() =>
        assertBookingTransition('HELD', 'PENDING_CONFIRMATION', 'patient'),
      ).not.toThrow();
      expect(() =>
        assertBookingTransition('HELD', 'PENDING_CONFIRMATION', 'system'),
      ).not.toThrow();
    });

    it('allows PENDING_CONFIRMATION -> CONFIRMED by provider and admin', () => {
      expect(() =>
        assertBookingTransition('PENDING_CONFIRMATION', 'CONFIRMED', 'provider'),
      ).not.toThrow();
      expect(() =>
        assertBookingTransition('PENDING_CONFIRMATION', 'CONFIRMED', 'admin'),
      ).not.toThrow();
    });

    it('allows PENDING_CONFIRMATION -> REJECTED by provider and admin', () => {
      expect(() =>
        assertBookingTransition('PENDING_CONFIRMATION', 'REJECTED', 'provider'),
      ).not.toThrow();
      expect(() =>
        assertBookingTransition('PENDING_CONFIRMATION', 'REJECTED', 'admin'),
      ).not.toThrow();
    });

    it('allows CONFIRMED -> NO_SHOW by provider and admin', () => {
      expect(() =>
        assertBookingTransition('CONFIRMED', 'NO_SHOW', 'provider'),
      ).not.toThrow();
      expect(() =>
        assertBookingTransition('CONFIRMED', 'NO_SHOW', 'admin'),
      ).not.toThrow();
    });

    it('allows CONFIRMED -> COMPLETED by provider and admin', () => {
      expect(() =>
        assertBookingTransition('CONFIRMED', 'COMPLETED', 'provider'),
      ).not.toThrow();
      expect(() =>
        assertBookingTransition('CONFIRMED', 'COMPLETED', 'admin'),
      ).not.toThrow();
    });

    it('rejects provider starting a booking (system-only)', () => {
      expect(() =>
        assertBookingTransition('CONFIRMED', 'IN_PROGRESS', 'provider'),
      ).toThrow(ConflictException);
    });
  });

  describe('payment intent lifecycle', () => {
    it('allows CREATED -> PENDING by system', () => {
      expect(() =>
        assertPaymentIntentTransition('CREATED', 'PENDING', 'system'),
      ).not.toThrow();
    });

    it('allows PENDING -> CAPTURED by system', () => {
      expect(() =>
        assertPaymentIntentTransition('PENDING', 'CAPTURED', 'system'),
      ).not.toThrow();
    });

    it('allows PENDING -> RECONCILIATION_REQUIRED by system', () => {
      expect(() =>
        assertPaymentIntentTransition(
          'PENDING',
          'RECONCILIATION_REQUIRED',
          'system',
        ),
      ).not.toThrow();
    });

    it('allows CAPTURED -> PARTIALLY_REFUNDED by admin', () => {
      expect(() =>
        assertPaymentIntentTransition(
          'CAPTURED',
          'PARTIALLY_REFUNDED',
          'admin',
        ),
      ).not.toThrow();
    });

    it('allows PARTIALLY_REFUNDED -> REFUNDED by admin', () => {
      expect(() =>
        assertPaymentIntentTransition(
          'PARTIALLY_REFUNDED',
          'REFUNDED',
          'admin',
        ),
      ).not.toThrow();
    });

    it('rejects patient capturing a payment (system-only)', () => {
      expect(() =>
        assertPaymentIntentTransition('PENDING', 'CAPTURED', 'patient'),
      ).toThrow(ConflictException);
    });

    it('rejects REFUNDED -> CAPTURED (terminal)', () => {
      expect(() =>
        assertPaymentIntentTransition('REFUNDED', 'CAPTURED', 'system'),
      ).toThrow(ConflictException);
    });
  });

  describe('refund lifecycle', () => {
    it('allows REQUESTED -> PENDING by system', () => {
      expect(() =>
        assertBookingRefundTransition('REQUESTED', 'PENDING', 'system'),
      ).not.toThrow();
    });

    it('allows PENDING -> SUCCEEDED by system', () => {
      expect(() =>
        assertBookingRefundTransition('PENDING', 'SUCCEEDED', 'system'),
      ).not.toThrow();
    });

    it('allows FAILED -> PENDING retry by admin', () => {
      expect(() =>
        assertBookingRefundTransition('FAILED', 'PENDING', 'admin'),
      ).not.toThrow();
    });

    it('rejects SUCCEEDED -> PENDING (terminal)', () => {
      expect(() =>
        assertBookingRefundTransition('SUCCEEDED', 'PENDING', 'admin'),
      ).toThrow(ConflictException);
    });
  });

  describe('payout lifecycle', () => {
    it('allows PENDING -> ELIGIBLE by system', () => {
      expect(() =>
        assertPayoutTransition('PENDING', 'ELIGIBLE', 'system'),
      ).not.toThrow();
    });

    it('allows ELIGIBLE -> PROCESSING by admin', () => {
      expect(() =>
        assertPayoutTransition('ELIGIBLE', 'PROCESSING', 'admin'),
      ).not.toThrow();
    });

    it('allows PROCESSING -> PAID by admin', () => {
      expect(() =>
        assertPayoutTransition('PROCESSING', 'PAID', 'admin'),
      ).not.toThrow();
    });

    it('allows PAID -> REVERSED by admin', () => {
      expect(() =>
        assertPayoutTransition('PAID', 'REVERSED', 'admin'),
      ).not.toThrow();
    });

    it('rejects system processing a payout (admin-only)', () => {
      expect(() =>
        assertPayoutTransition('ELIGIBLE', 'PROCESSING', 'system'),
      ).toThrow(ConflictException);
    });

    it('rejects PENDING -> PAID (must go through ELIGIBLE/PROCESSING)', () => {
      expect(() => assertPayoutTransition('PENDING', 'PAID', 'admin')).toThrow(
        ConflictException,
      );
    });
  });
});

describe('Phase 4 — money helpers', () => {
  it('applyBps computes integer minor units with floor', () => {
    expect(applyBps(100000, 1000)).toBe(10000);
    expect(applyBps(999, 3333)).toBe(332);
    expect(applyBps(0, 5000)).toBe(0);
  });

  it('applyBps rejects out-of-range bps', () => {
    expect(() => applyBps(1000, 10001)).toThrow(ConflictException);
    expect(() => applyBps(1000, -1)).toThrow(ConflictException);
  });

  it('assertMinorUnits rejects floats and negatives', () => {
    expect(() => assertMinorUnits(10.5, 'x')).toThrow(ConflictException);
    expect(() => assertMinorUnits(-1, 'x')).toThrow(ConflictException);
    expect(assertMinorUnits(100, 'x')).toBe(100);
  });
});

describe('Phase 4 — policy effectiveness', () => {
  const base = {
    active: true,
    validation_status: 'validated',
    approval_status: 'product_approved',
    effective_from: null as Date | null,
  };

  it('treats a fully approved active policy as effective', () => {
    expect(isEffectivePolicy(base)).toBe(true);
  });

  it('treats an inactive policy as not effective', () => {
    expect(isEffectivePolicy({ ...base, active: false })).toBe(false);
  });

  it('treats an unvalidated policy as not effective', () => {
    expect(isEffectivePolicy({ ...base, validation_status: 'pending' })).toBe(
      false,
    );
  });

  it('treats an unapproved policy as not effective', () => {
    expect(
      isEffectivePolicy({
        ...base,
        approval_status: 'awaiting_product_approval',
      }),
    ).toBe(false);
  });

  it('treats a future-dated policy as not effective', () => {
    expect(
      isEffectivePolicy({
        ...base,
        effective_from: new Date(Date.now() + 86_400_000),
      }),
    ).toBe(false);
  });
});
