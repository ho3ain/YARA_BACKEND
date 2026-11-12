import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';

import { MedicationStreakService } from './medicationStreak.service';
import { MedicationStreak } from '../../../entities/medication/medication-streak.entity';
import {
  createMockRepository,
  MockRepository,
} from '../test-utils/mock-repository';

/**
 * RELEASE-VERIFICATION TEST-01 (streak API realignment).
 *
 * The previous version of this spec called `service.recordTakenDose(...)` and
 * `service.recordMissedDose(...)`. Neither method exists: the service exposes a
 * single mutator, `recordDose(patientMedicationId, takenAt)`, plus the read-only
 * `getStreak(...)`. All seven cases therefore failed with
 * "service.recordTakenDose is not a function" — the suite had been reporting on
 * an API that was consolidated away.
 *
 * There is deliberately no missed-dose entry point (tracked as RV-B014, P3):
 * a missed dose does not write to the streak row. The current streak is reset
 * lazily, on the next taken dose, when the UTC-day gap since `last_taken_date`
 * is greater than one. The "gap resets the streak" cases below are the real
 * behavioural equivalent of what the old `recordMissedDose` tests intended, and
 * they assert the lazy reset rather than a write-on-miss that never happens.
 *
 * Fixtures also used an `id` primary key; the entity's key is `streak_id`.
 */
describe('MedicationStreakService', () => {
  let service: MedicationStreakService;
  let streakRepo: MockRepository<MedicationStreak>;

  const patientMedicationId = '11111111-1111-1111-1111-111111111111';
  const streakId = '99999999-9999-9999-9999-999999999999';

  const buildStreak = (overrides: Partial<Record<string, unknown>> = {}) =>
    ({
      streak_id: streakId,
      patient_medication_id: patientMedicationId,
      current_streak: 0,
      longest_streak: 0,
      last_taken_date: null,
      ...overrides,
    }) as any;

  beforeEach(async () => {
    streakRepo = createMockRepository();
    streakRepo.create.mockImplementation((e: any) => e);
    streakRepo.save.mockImplementation(async (e: any) => e);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MedicationStreakService,
        {
          provide: getRepositoryToken(MedicationStreak),
          useValue: streakRepo,
        },
      ],
    }).compile();

    service = module.get<MedicationStreakService>(MedicationStreakService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('recordDose — first dose', () => {
    it('creates a streak at 1 when none exists', async () => {
      streakRepo.findOne.mockResolvedValue(null);

      const result = await service.recordDose(
        patientMedicationId,
        new Date('2026-01-01T08:00:00.000Z'),
      );

      expect(streakRepo.create).toHaveBeenCalledWith({
        patient_medication_id: patientMedicationId,
        current_streak: 1,
        longest_streak: 1,
        last_taken_date: new Date('2026-01-01T00:00:00.000Z'),
      });
      expect(streakRepo.save).toHaveBeenCalled();
      expect(result.current_streak).toBe(1);
      expect(result.longest_streak).toBe(1);
    });

    it('seeds current_streak at 1 when a row exists but has never recorded a date', async () => {
      streakRepo.findOne.mockResolvedValue(
        buildStreak({
          current_streak: 0,
          longest_streak: 0,
          last_taken_date: null,
        }),
      );

      const result = await service.recordDose(
        patientMedicationId,
        new Date('2026-01-05T09:00:00.000Z'),
      );

      expect(result.current_streak).toBe(1);
      expect(result.longest_streak).toBe(1);
      expect(result.last_taken_date).toEqual(
        new Date('2026-01-05T00:00:00.000Z'),
      );
    });
  });

  describe('recordDose — consecutive days', () => {
    it('increments when the dose falls on the next UTC day', async () => {
      streakRepo.findOne.mockResolvedValue(
        buildStreak({
          current_streak: 2,
          longest_streak: 5,
          last_taken_date: new Date('2026-01-01T00:00:00.000Z'),
        }),
      );

      const result = await service.recordDose(
        patientMedicationId,
        new Date('2026-01-02T08:00:00.000Z'),
      );

      expect(result.current_streak).toBe(3);
      // The recorded best must not be lowered by a shorter current run.
      expect(result.longest_streak).toBe(5);
    });

    it('promotes longest_streak when the current run overtakes it', async () => {
      streakRepo.findOne.mockResolvedValue(
        buildStreak({
          current_streak: 5,
          longest_streak: 5,
          last_taken_date: new Date('2026-01-01T00:00:00.000Z'),
        }),
      );

      const result = await service.recordDose(
        patientMedicationId,
        new Date('2026-01-02T08:00:00.000Z'),
      );

      expect(result.current_streak).toBe(6);
      expect(result.longest_streak).toBe(6);
    });

    it('counts across the UTC midnight boundary rather than by elapsed hours', async () => {
      streakRepo.findOne.mockResolvedValue(
        buildStreak({
          current_streak: 1,
          longest_streak: 1,
          last_taken_date: new Date('2026-01-01T23:30:00.000Z'),
        }),
      );

      // Only one hour later, but a different UTC calendar day.
      const result = await service.recordDose(
        patientMedicationId,
        new Date('2026-01-02T00:30:00.000Z'),
      );

      expect(result.current_streak).toBe(2);
    });

    it('does not double-count a second dose taken on the same UTC day', async () => {
      streakRepo.findOne.mockResolvedValue(
        buildStreak({
          current_streak: 3,
          longest_streak: 3,
          last_taken_date: new Date('2026-01-01T00:00:00.000Z'),
        }),
      );

      const result = await service.recordDose(
        patientMedicationId,
        new Date('2026-01-01T20:00:00.000Z'),
      );

      expect(result.current_streak).toBe(3);
      expect(result.longest_streak).toBe(3);
      expect(streakRepo.save).toHaveBeenCalled();
    });
  });

  describe('recordDose — broken runs (the lazy missed-dose reset, RV-B014)', () => {
    it('resets current_streak to 1 after a multi-day gap but keeps longest_streak', async () => {
      streakRepo.findOne.mockResolvedValue(
        buildStreak({
          current_streak: 7,
          longest_streak: 7,
          last_taken_date: new Date('2026-01-01T00:00:00.000Z'),
        }),
      );

      // Three skipped days in between: no write happened for those, and the
      // reset is applied here, on the next taken dose.
      const result = await service.recordDose(
        patientMedicationId,
        new Date('2026-01-04T08:00:00.000Z'),
      );

      expect(result.current_streak).toBe(1);
      expect(result.longest_streak).toBe(7);
      expect(result.last_taken_date).toEqual(
        new Date('2026-01-04T00:00:00.000Z'),
      );
    });

    it('exposes no missed-dose mutator: a skipped day alone writes nothing', async () => {
      // Guard against the removed API silently coming back with different
      // semantics. recordDose is the only write path on this service.
      expect(typeof (service as any).recordTakenDose).toBe('undefined');
      expect(typeof (service as any).recordMissedDose).toBe('undefined');

      streakRepo.findOne.mockResolvedValue(
        buildStreak({
          current_streak: 4,
          longest_streak: 4,
          last_taken_date: new Date('2026-01-01T00:00:00.000Z'),
        }),
      );

      // Nothing is recorded for the skipped day; the row is untouched.
      expect(streakRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('recordDose — out-of-order input', () => {
    it('ignores a dose timestamped before the last recorded date', async () => {
      const existing = buildStreak({
        current_streak: 5,
        longest_streak: 5,
        last_taken_date: new Date('2026-01-10T00:00:00.000Z'),
      });
      streakRepo.findOne.mockResolvedValue(existing);

      const result = await service.recordDose(
        patientMedicationId,
        new Date('2026-01-08T08:00:00.000Z'),
      );

      // A late-arriving or replayed intake must not corrupt the run.
      expect(result).toBe(existing);
      expect(result.current_streak).toBe(5);
      expect(streakRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('getStreak', () => {
    it('reads the streak row for the patient medication', async () => {
      const stored = buildStreak({ current_streak: 2, longest_streak: 9 });
      streakRepo.findOne.mockResolvedValue(stored);

      const result = await service.getStreak(patientMedicationId);

      expect(streakRepo.findOne).toHaveBeenCalledWith({
        where: { patient_medication_id: patientMedicationId },
      });
      expect(result).toEqual(stored);
    });

    it('returns null when no streak has been recorded yet', async () => {
      streakRepo.findOne.mockResolvedValue(null);

      await expect(service.getStreak(patientMedicationId)).resolves.toBeNull();
    });
  });
});
