import { BadRequestException, ValidationPipe } from '@nestjs/common';

import {
  CreateBookingHoldDto,
  NewPatientDetailsDto,
} from './dto/booking.dto';

const validDetails = {
  full_name: 'بیمار تحت مراقبت',
  guardian_relationship: 'فرزند',
  legal_representation_acknowledged: true,
};

function holdWith(details: unknown) {
  return {
    provider_user_id: 'provider-1',
    slot_id: 'slot-1',
    service_type_key: 'in_person_visit',
    subject_mode: 'new',
    new_patient_details: details,
  };
}

describe('CreateBookingHoldDto new-patient contract', () => {
  const pipe = new ValidationPipe({
    whitelist: true,
    transform: true,
    forbidNonWhitelisted: false,
  });

  it('transforms and whitelists the nested acknowledgment payload', async () => {
    const result = (await pipe.transform(holdWith({
      ...validDetails,
      national_id: '0012345678',
      injected: 'must-not-survive',
    }), {
      type: 'body',
      metatype: CreateBookingHoldDto,
    })) as CreateBookingHoldDto;

    expect(result.new_patient_details).toBeInstanceOf(NewPatientDetailsDto);
    expect(result.new_patient_details).toEqual({
      ...validDetails,
      national_id: '0012345678',
    });
    expect(result.new_patient_details).not.toHaveProperty('injected');
  });

  it('requires an explicit service instead of applying a catalog default', async () => {
    const payload: Record<string, unknown> = holdWith(validDetails);
    delete payload.service_type_key;
    await expect(
      pipe.transform(payload, {
        type: 'body',
        metatype: CreateBookingHoldDto,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a string instead of a real boolean acknowledgment', async () => {
    await expect(
      pipe.transform(holdWith({
        ...validDetails,
        legal_representation_acknowledged: 'true',
      }), {
        type: 'body',
        metatype: CreateBookingHoldDto,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects missing required dependent details', async () => {
    await expect(
      pipe.transform(holdWith({
        guardian_relationship: 'فرزند',
        legal_representation_acknowledged: true,
      }), {
        type: 'body',
        metatype: CreateBookingHoldDto,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects unknown subject modes', async () => {
    await expect(
      pipe.transform({
        provider_user_id: 'provider-1',
        slot_id: 'slot-1',
        service_type_key: 'in_person_visit',
        subject_mode: 'someone-else',
      }, {
        type: 'body',
        metatype: CreateBookingHoldDto,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
