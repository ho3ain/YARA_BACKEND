import { BadRequestException } from '@nestjs/common';

import { BookingController } from './booking.controller';

const actor = { user_id: 'actor-user' } as any;
const details = {
  full_name: 'بیمار تحت مراقبت',
  guardian_relationship: 'فرزند',
  legal_representation_acknowledged: true,
};

function makeController() {
  const bookings = { createHold: jest.fn().mockResolvedValue({ booking_id: 'bk-1' }) };
  const payments = {
    listPaymentDetailsForBooking: jest.fn().mockResolvedValue({ intents: [], refunds: [] }),
  };
  const policies = {
    createScheduleDiscountRule: jest.fn().mockResolvedValue({ rule_id: 'rule-1' }),
    listScheduleDiscountRules: jest.fn().mockResolvedValue({ items: [], total: 0 }),
  };
  const controller = new BookingController(
    bookings as any,
    payments as any,
    {} as any,
    {} as any,
    policies as any,
  );
  return { controller, bookings, payments, policies };
}

describe('BookingController payment history authorization', () => {
  it('passes the authenticated actor and role to server-side payer scoping', async () => {
    const { controller, payments } = makeController();
    const user = { user_id: 'payer-user', role: 'caregiver' } as any;

    await expect(controller.paymentForBooking(user, 'booking-1')).resolves.toEqual({
      intents: [],
      refunds: [],
    });
    expect(payments.listPaymentDetailsForBooking).toHaveBeenCalledWith({
      bookingId: 'booking-1',
      actorUserId: 'payer-user',
      actorRole: 'caregiver',
    });
  });
});

describe('BookingController hold subject mapping', () => {
  beforeEach(() => jest.clearAllMocks());

  it('keeps self bookings bound to the authenticated actor and ignores new-patient data', async () => {
    const { controller, bookings } = makeController();
    await controller.createHold(actor, {
      provider_user_id: 'provider-1',
      slot_id: 'slot-1',
      service_type_key: 'in_person_visit',
      subject_mode: 'self',
      patient_user_id: 'another-user',
      new_patient_details: details,
      idempotency_key: 'idem-self-1',
    });

    expect(bookings.createHold).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: 'actor-user',
        patientUserId: 'actor-user',
        subjectMode: 'self',
        newPatientDetails: undefined,
      }),
    );
  });

  it('maps a circle subject and its connection without leaking new-patient data', async () => {
    const { controller, bookings } = makeController();
    await controller.createHold(actor, {
      provider_user_id: 'provider-1',
      slot_id: 'slot-1',
      service_type_key: 'in_person_visit',
      subject_mode: 'circle',
      patient_user_id: 'circle-patient',
      care_circle_connection_id: 'connection-1',
      new_patient_details: details,
      idempotency_key: 'idem-circle-1',
    });

    expect(bookings.createHold).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: 'actor-user',
        patientUserId: 'circle-patient',
        careCircleConnectionId: 'connection-1',
        subjectMode: 'circle',
        newPatientDetails: undefined,
      }),
    );
  });

  it('requires an explicit circle patient instead of silently booking the actor', async () => {
    const { controller, bookings } = makeController();
    await expect(
      controller.createHold(actor, {
        provider_user_id: 'provider-1',
        slot_id: 'slot-1',
        service_type_key: 'in_person_visit',
        subject_mode: 'circle',
        idempotency_key: 'idem-circle-missing',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(bookings.createHold).not.toHaveBeenCalled();
  });

  it('requires the exact care-circle connection for a circle subject', async () => {
    const { controller, bookings } = makeController();
    await expect(
      controller.createHold(actor, {
        provider_user_id: 'provider-1',
        slot_id: 'slot-1',
        service_type_key: 'in_person_visit',
        subject_mode: 'circle',
        patient_user_id: 'circle-patient-user',
        idempotency_key: 'idem-circle-no-connection',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(bookings.createHold).not.toHaveBeenCalled();
  });

  it('passes explicit new-patient details only for the new subject mode', async () => {
    const { controller, bookings } = makeController();
    await controller.createHold(actor, {
      provider_user_id: 'provider-1',
      slot_id: 'slot-1',
      service_type_key: 'in_person_visit',
      subject_mode: 'new',
      patient_user_id: 'ignored-other-user',
      new_patient_details: details,
      idempotency_key: 'idem-new-1',
    });

    expect(bookings.createHold).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: 'actor-user',
        patientUserId: 'actor-user',
        subjectMode: 'new',
        newPatientDetails: details,
      }),
    );
  });
});

describe('BookingController discount provider authorization', () => {
  const dto = {
    provider_user_id: 'provider-1',
    rule_name: 'Morning discount',
    discount_type: 'PERCENTAGE',
    value_bps: 1000,
  } as any;

  it('rejects a doctor creating a rule for another provider', async () => {
    const { controller, policies } = makeController();
    const user = { user_id: 'doctor-1', role: 'doctor' } as any;
    await expect(
      controller.createScheduleDiscountRule(user, {
        ...dto,
        provider_user_id: 'provider-2',
      }),
    ).rejects.toMatchObject({ message: 'PROVIDER_NOT_OWNED' });
    expect(policies.createScheduleDiscountRule).not.toHaveBeenCalled();
  });

  it('passes the authenticated role for owner-scoped discount writes', async () => {
    const { controller, policies } = makeController();
    const user = { user_id: 'provider-1', role: 'doctor' } as any;
    await controller.createScheduleDiscountRule(user, dto);
    expect(policies.createScheduleDiscountRule).toHaveBeenCalledWith(
      expect.objectContaining({
        providerUserId: 'provider-1',
        actorUserId: 'provider-1',
        actorRole: 'doctor',
      }),
    );
  });

  it('does not let a provider list another provider discount scope', async () => {
    const { controller, policies } = makeController();
    const user = { user_id: 'provider-1', role: 'doctor' } as any;
    await expect(
      controller.listScheduleDiscountRules(user, 'provider-2'),
    ).rejects.toMatchObject({ message: 'PROVIDER_NOT_OWNED' });
    expect(policies.listScheduleDiscountRules).not.toHaveBeenCalled();
  });
});
