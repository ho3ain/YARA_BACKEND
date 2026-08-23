import { ConflictException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { PatientProfileService } from './patientProfile.service';
import { ProfileEventsService } from './profileEvents.service';

const dto = {
  first_name: 'Test',
  last_name: 'Patient',
};

describe('PatientProfileService self Patient contract', () => {
  let repository: Pick<
    Repository<Patient>,
    'findOne' | 'create' | 'save' | 'update'
  >;
  let service: PatientProfileService;

  beforeEach(() => {
    repository = {
      findOne: jest.fn(),
      create: jest.fn((value) => value),
      save: jest.fn((value) => Promise.resolve(value)),
      update: jest.fn(),
    };
    service = new PatientProfileService(
      repository as Repository<Patient>,
      {
        emitPatientProfileUpdated: jest.fn(),
      } as unknown as ProfileEventsService,
      { calculate: jest.fn() },
    );
  });

  it('uses user_id as the self Patient source of truth', async () => {
    const patient = {
      patient_id: 'p1',
      user_id: 'u1',
      is_self: false,
    } as Patient;
    (repository.findOne as jest.Mock).mockResolvedValue(patient);

    await expect(service.getPatientMe('u1')).resolves.toBe(patient);
    expect(repository.findOne).toHaveBeenCalledWith({
      where: { user_id: 'u1' },
    });
  });

  it('creates a backward-compatible self profile linked by user_id', async () => {
    (repository.findOne as jest.Mock).mockResolvedValue(null);

    await service.createSelfPatient('u1', dto);
    expect(repository.create).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: 'u1', is_self: true }),
    );
  });

  it('rejects duplicate self Patient creation deterministically', async () => {
    (repository.findOne as jest.Mock).mockResolvedValue({ patient_id: 'p1' });

    await expect(service.createSelfPatient('u1', dto)).rejects.toThrow(
      ConflictException,
    );
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('maps a concurrent database uniqueness violation to conflict', async () => {
    (repository.findOne as jest.Mock).mockResolvedValue(null);
    (repository.save as jest.Mock).mockRejectedValue({ code: '23505' });

    await expect(service.createSelfPatient('u1', dto)).rejects.toThrow(
      ConflictException,
    );
  });
});
