import { getMetadataArgsStorage } from 'typeorm';
import { MedicationAdherence } from './medication-adherence.entity';
import { MedicationIntakeLog } from './medication-intake-log.entity';

const metadata = getMetadataArgsStorage();

describe('Medication intake/adherence entity contracts', () => {
  it('keeps Intake Log as operational source with optional Plan reference', () => {
    const planColumn = metadata.columns.find(
      (item) =>
        item.target === MedicationIntakeLog &&
        item.propertyName === 'medication_plan_id',
    );
    const takenAt = metadata.columns.find(
      (item) =>
        item.target === MedicationIntakeLog && item.propertyName === 'taken_at',
    );
    const relation = metadata.relations.find(
      (item) =>
        item.target === MedicationIntakeLog &&
        item.propertyName === 'medication_plan',
    );

    expect(planColumn?.options.nullable).toBe(true);
    expect(takenAt?.options.nullable).toBe(true);
    expect(relation?.options.onDelete).toBe('SET NULL');
  });

  it('backs Adherence projection with PatientMedication and Plan relations', () => {
    const relations = metadata.relations.filter(
      (item) => item.target === MedicationAdherence,
    );
    const byProperty = Object.fromEntries(
      relations.map((relation) => [relation.propertyName, relation.options]),
    );
    const joins = metadata.joinColumns
      .filter((item) => item.target === MedicationAdherence)
      .map((item) => item.name);

    expect(byProperty.patient_medication.onDelete).toBe('CASCADE');
    expect(byProperty.medication_plan.onDelete).toBe('CASCADE');
    expect(joins).toEqual(
      expect.arrayContaining(['patient_medication_id', 'medication_plan_id']),
    );
  });

  it('keeps expected_at required on the rebuildable Adherence projection', () => {
    const expectedAt = metadata.columns.find(
      (item) =>
        item.target === MedicationAdherence &&
        item.propertyName === 'expected_at',
    );
    expect(expectedAt?.options.nullable).not.toBe(true);
  });
});
