import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';

import { ROLES_KEY } from '../auth/decorators/roles.decorator';
import { BookingController } from './booking.controller';

describe('BookingController waitlist claim contract', () => {
  const waitlistId = '11111111-1111-4111-8111-111111111111';
  const slotId = '44444444-4444-4444-8444-444444444444';

  it('registers a patient-only POST route and forwards the authenticated owner', async () => {
    const bookings = {
      claimWaitlistSlot: jest.fn().mockResolvedValue({ booking_id: 'booking-1' }),
    };
    const controller = new BookingController(
      bookings as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );

    await controller.claimWaitlistSlot(
      { user_id: 'patient-1' } as any,
      waitlistId,
      { slot_id: slotId, idempotency_key: 'body-key' },
      'header-key',
    );

    expect(bookings.claimWaitlistSlot).toHaveBeenCalledWith({
      waitlistId,
      patientUserId: 'patient-1',
      slotId,
      idempotencyKey: 'header-key',
    });
    const handler = BookingController.prototype.claimWaitlistSlot;
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(
      'waitlist/:waitlistId/claim',
    );
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual(['patient']);
  });
});
