import {
  findActiveCapturedPayment,
  isBookingParticipant,
  isFullyRefundedIntent,
  refundedAmountForIntent,
} from './booking.constants';
import { hasBookingAppointmentGrant } from './booking.service';

describe('booking identity and care-circle grant contracts', () => {
  it.each([
    ['BOOK_APPOINTMENTS'],
    ['book_appointments'],
    'BOOK_APPOINTMENTS,view_profile',
    JSON.stringify(['BOOK_APPOINTMENTS']),
    { book_appointments: true },
    { permissions: ['BOOK_APPOINTMENTS'] },
  ])('accepts an explicit booking grant in %p', (permissions) => {
    expect(hasBookingAppointmentGrant(permissions)).toBe(true);
  });

  it.each([
    [],
    ['VIEW_PROFILE'],
    ['MANAGE_CARE_TASKS'],
    ['EDIT_PROFILE'],
    'view_profile,manage_care_tasks',
    { book_appointments: false },
    { book_appointments: false, permissions: ['BOOK_APPOINTMENTS'] },
    null,
  ])('does not infer booking permission from %p', (permissions) => {
    expect(hasBookingAppointmentGrant(permissions)).toBe(false);
  });

  it('recognizes subject, booker, and payer without conflating them', () => {
    const booking = {
      patient_user_id: 'subject-user',
      created_by_user_id: 'booker-user',
      payer_user_id: 'payer-user',
    };
    expect(isBookingParticipant(booking, 'subject-user')).toBe(true);
    expect(isBookingParticipant(booking, 'booker-user')).toBe(true);
    expect(isBookingParticipant(booking, 'payer-user')).toBe(true);
    expect(isBookingParticipant(booking, 'stranger-user')).toBe(false);
  });
});

describe('captured payment recovery financial contracts', () => {
  const capture = (overrides: Record<string, unknown> = {}) => ({
    intent_id: 'capture-1',
    booking_id: 'booking-1',
    status: 'CAPTURED',
    patient_user_id: 'payer-a',
    amount_minor: 100000,
    refunded_minor: 0,
    verified_at: '2026-12-29T10:00:00.000Z',
    updated_at: '2026-12-29T10:00:00.000Z',
    created_at: '2026-12-29T09:59:00.000Z',
    ...overrides,
  });

  it('counts partial refund rows without closing the capture', () => {
    const intent = capture();
    const refunds = [
      {
        intent_id: 'capture-1',
        status: 'PARTIAL',
        amount_minor: 40000,
        completed_at: '2026-12-29T11:00:00.000Z',
      },
    ];

    expect(refundedAmountForIntent(intent, refunds)).toBe(40000);
    expect(isFullyRefundedIntent(intent, refunds)).toBe(false);
    expect(findActiveCapturedPayment([intent], 'payer-a', refunds)).toBe(intent);
  });

  it('does not double-count a cached refund counter and its ledger rows', () => {
    const intent = capture({ refunded_minor: 60000 });
    const refunds = [
      { intent_id: 'capture-1', status: 'PARTIAL', amount_minor: 40000 },
    ];

    expect(refundedAmountForIntent(intent, refunds)).toBe(60000);
  });

  it('treats an independent full refund row as closed despite a stale intent', () => {
    const intent = capture();
    const refunds = [
      {
        intent_id: 'capture-1',
        status: 'SUCCEEDED',
        amount_minor: 100000,
        completed_at: '2026-12-29T11:00:00.000Z',
      },
    ];

    expect(isFullyRefundedIntent(intent, refunds)).toBe(true);
    expect(findActiveCapturedPayment([intent], 'payer-a', refunds)).toBeNull();
  });

  it('does not let a different payer refund hide the captured payer', () => {
    const intent = capture();
    const otherRefund = capture({
      intent_id: 'capture-2',
      status: 'REFUNDED',
      patient_user_id: 'payer-b',
      refunded_minor: 100000,
      verified_at: '2026-12-29T12:00:00.000Z',
      updated_at: '2026-12-29T12:00:00.000Z',
    });

    expect(findActiveCapturedPayment([otherRefund, intent], 'payer-a')).toBe(intent);
  });

  it('supersedes an older capture after a later same-payer full refund', () => {
    const oldCapture = capture({ intent_id: 'old-capture' });
    const newerRefund = capture({
      intent_id: 'new-refund',
      status: 'REFUNDED',
      refunded_minor: 100000,
      verified_at: '2026-12-29T12:00:00.000Z',
      updated_at: '2026-12-29T12:00:00.000Z',
      created_at: '2026-12-29T11:00:00.000Z',
    });

    expect(
      findActiveCapturedPayment([newerRefund, oldCapture], 'payer-a'),
    ).toBeNull();
  });

  it('keeps a newer capture after an older refund and refund-first on a tie', () => {
    const oldRefund = capture({
      intent_id: 'old-refund',
      status: 'REFUNDED',
      refunded_minor: 100000,
      verified_at: '2026-12-29T09:00:00.000Z',
      updated_at: '2026-12-29T09:00:00.000Z',
    });
    const newCapture = capture({
      intent_id: 'new-capture',
      verified_at: '2026-12-29T10:00:00.000Z',
      updated_at: '2026-12-29T10:00:00.000Z',
    });
    expect(findActiveCapturedPayment([newCapture, oldRefund], 'payer-a')).toBe(
      newCapture,
    );

    const tiedRefund = capture({
      intent_id: 'tied-refund',
      status: 'REFUNDED',
      refunded_minor: 100000,
      verified_at: '2026-12-29T09:00:00.000Z',
      updated_at: '2026-12-29T10:00:00.000Z',
    });
    expect(findActiveCapturedPayment([tiedRefund, newCapture], 'payer-a')).toBeNull();
  });

  it('uses a direct intent link for a legacy refund without payer or timestamps', () => {
    const legacyCapture = capture({
      patient_user_id: undefined,
      verified_at: undefined,
      updated_at: undefined,
      created_at: undefined,
    });
    const legacyRefund = {
      intent_id: 'capture-1',
      status: 'SUCCEEDED',
      amount_minor: 100000,
    };

    expect(
      findActiveCapturedPayment([legacyCapture], null, [legacyRefund]),
    ).toBeNull();
  });
});
