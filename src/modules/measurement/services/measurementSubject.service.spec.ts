import { BadRequestException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { MeasurementRecipient } from '../../../entities/measurement/measurement-recipient.entity';
import { MeasurementSubjectService } from './measurementSubject.service';

describe('MeasurementSubjectService legacy recipient mapping', () => {
  it('accepts recipient explicitly mapped to the canonical Patient', async () => {
    const service = new MeasurementSubjectService({
      findOne: jest.fn().mockResolvedValue({
        id: 'recipient1',
        patient_id: 'p1',
        is_active: true,
      }),
    } as unknown as Repository<MeasurementRecipient>);

    await expect(
      service.validateLegacyRecipient('u1', 'p1', 'recipient1'),
    ).resolves.toEqual(expect.objectContaining({ patient_id: 'p1' }));
  });

  it('rejects a recipient mapped to another Patient', async () => {
    const service = new MeasurementSubjectService({
      findOne: jest.fn().mockResolvedValue({
        id: 'recipient1',
        patient_id: 'other',
        is_active: true,
      }),
    } as unknown as Repository<MeasurementRecipient>);

    await expect(
      service.validateLegacyRecipient('u1', 'p1', 'recipient1'),
    ).rejects.toThrow(BadRequestException);
  });

  it('allows only the actor own legacy self recipient when patient mapping is absent', async () => {
    const service = new MeasurementSubjectService({
      findOne: jest.fn().mockResolvedValue({
        id: 'recipient1',
        patient_id: null,
        owner_user_id: 'u1',
        is_self: true,
        is_active: true,
      }),
    } as unknown as Repository<MeasurementRecipient>);

    await expect(
      service.validateLegacyRecipient('u1', 'p1', 'recipient1'),
    ).resolves.toBeDefined();
    await expect(
      service.validateLegacyRecipient('other', 'p1', 'recipient1'),
    ).rejects.toThrow(BadRequestException);
  });
});
