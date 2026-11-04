import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { PatientProfileService } from './patientProfile.service';
import { ProfileEventsService } from './profileEvents.service';
import { ProfileCompletionService } from './profileCompletion.service';

const dto = {
  first_name: 'Test',
  last_name: 'Patient',
};

describe('PatientProfileService self Patient contract', () => {
  let repository: {
    findOne: jest.Mock<Promise<Partial<Patient> | null>, [unknown]>;
    create: jest.Mock<Partial<Patient>, [Partial<Patient>]>;
    save: jest.Mock<Promise<Partial<Patient>>, [Partial<Patient>]>;
    update: jest.Mock<Promise<void>, [unknown, unknown]>;
  };
  let service: PatientProfileService;

  beforeEach(() => {
    repository = {
      findOne: jest.fn(),
      create: jest.fn((value: Partial<Patient>) => value),
      save: jest.fn((value: Partial<Patient>) => Promise.resolve(value)),
      update: jest.fn(),
    };
    service = new PatientProfileService(
      repository as unknown as Repository<Patient>,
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

  it('refuses a nameless self profile with a clear 400 (B-FIX create guard)', async () => {
    // The shared DTO made names optional for true-PATCH; CREATE keeps the
    // contract: a self profile starts with a name.
    (repository.findOne as jest.Mock).mockResolvedValue(null);

    await expect(
      service.createSelfPatient('u1', { preferred_language: 'fa' } as never),
    ).rejects.toThrow(BadRequestException);
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('passes a partial avatar-only PATCH through unchanged (B-FIX true-PATCH)', async () => {
    (repository.findOne as jest.Mock).mockResolvedValue({
      patient_id: 'p1',
      user_id: 'u1',
    } as Patient);

    await service.updatePatientMe('u1', {
      avatar_color: '#7358E8',
      avatar_icon: 'Heart',
    } as never);

    expect(repository.update).toHaveBeenCalledWith(
      { patient_id: 'p1' },
      expect.objectContaining({ avatar_color: '#7358E8', avatar_icon: 'Heart' }),
    );
  });

  it('maps a concurrent database uniqueness violation to conflict', async () => {
    (repository.findOne as jest.Mock).mockResolvedValue(null);
    (repository.save as jest.Mock).mockRejectedValue({ code: '23505' });

    await expect(service.createSelfPatient('u1', dto)).rejects.toThrow(
      ConflictException,
    );
  });
});

/**
 * The contract the Profile hub is built on.
 *
 * `GET /patient/profile/me/with-completion` is the only place the app learns
 * whether an account's profile is finished — the client deliberately does not
 * re-implement the weighting rules, so the *shape* of this answer belongs in a
 * test. A 404 is not an outage either: it is how an account that skipped
 * onboarding is reported, and the hub turns it into a «تکمیل پروفایل» entry
 * point rather than an error screen.
 */
describe('PatientProfileService completion contract', () => {
  let repository: Pick<Repository<Patient>, 'findOne'>;
  let calculate: jest.Mock;
  let service: PatientProfileService;

  beforeEach(() => {
    repository = { findOne: jest.fn() };
    calculate = jest.fn();
    service = new PatientProfileService(
      repository as Repository<Patient>,
      { emitPatientProfileUpdated: jest.fn() } as unknown as ProfileEventsService,
      { calculate } as unknown as ProfileCompletionService,
    );
  });

  it('returns the record and the score the hub renders, keyed as the client reads them', async () => {
    const patient = { patient_id: 'p1', user_id: 'u1' } as Patient;
    (repository.findOne as jest.Mock).mockResolvedValue(patient);
    calculate.mockReturnValue({
      percentage: 60,
      missingFields: ['height_cm'],
      isComplete: false,
    });

    await expect(service.getPatientProfileWithCompletion('u1')).resolves.toEqual({
      patient,
      profile_completion: {
        percentage: 60,
        missingFields: ['height_cm'],
        isComplete: false,
      },
    });
    // Scored from the record that was read — never from a second query.
    expect(calculate).toHaveBeenCalledWith(patient);
    expect(repository.findOne).toHaveBeenCalledTimes(1);
  });

  it('keeps a missing profile a coded 404, so the hub offers to complete it', async () => {
    (repository.findOne as jest.Mock).mockResolvedValue(null);

    const error = await service
      .getPatientProfileWithCompletion('u1')
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).getStatus()).toBe(404);
    expect((error as NotFoundException).getResponse()).toMatchObject({
      error_code: 'PATIENT_PROFILE_REQUIRED',
      message: 'Patient profile not found',
    });
    expect(calculate).not.toHaveBeenCalled();
  });
});
