import { MedicationIntakeStatus } from '../../medication/utils/medicationIntakeStatus.enum';
import {
  ADHERENCE_LATE_THRESHOLD_MINUTES,
  classifyTakenAdherence,
  projectIntakeStatus,
} from './medication-adherence.contract';
import { AdherenceStatus } from '../enums/adherence-status.enum';

const expectedAt = new Date('2026-08-23T08:00:00Z');
const base = {
  patientMedicationId: 'pm1',
  medicationPlanId: 'plan1',
  expectedAt,
};

describe('canonical adherence status contract', () => {
  it('preserves the established 30-minute Taken/Late threshold', () => {
    expect(ADHERENCE_LATE_THRESHOLD_MINUTES).toBe(30);
    expect(
      classifyTakenAdherence(expectedAt, new Date('2026-08-23T08:30:00Z')),
    ).toBe(AdherenceStatus.TAKEN);
    expect(
      classifyTakenAdherence(expectedAt, new Date('2026-08-23T08:31:00Z')),
    ).toBe(AdherenceStatus.LATE);
  });

  it.each([
    [
      MedicationIntakeStatus.TAKEN,
      '2026-08-23T08:10:00Z',
      AdherenceStatus.TAKEN,
    ],
    [
      MedicationIntakeStatus.TAKEN,
      '2026-08-23T09:00:00Z',
      AdherenceStatus.LATE,
    ],
    [MedicationIntakeStatus.MISSED, null, AdherenceStatus.MISSED],
    [MedicationIntakeStatus.SKIPPED, null, AdherenceStatus.SKIPPED],
  ] as const)('projects %s to %s', (intakeStatus, takenAt, expected) => {
    expect(
      projectIntakeStatus({
        ...base,
        intakeStatus,
        takenAt: takenAt ? new Date(takenAt) : null,
      }),
    ).toBe(expected);
  });

  it('uses PENDING only when no operational action exists', () => {
    expect(projectIntakeStatus(base)).toBe(AdherenceStatus.PENDING);
  });
});
