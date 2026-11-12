import { getMetadataArgsStorage } from 'typeorm';
import { DrugInteraction } from './drug-interaction.entity';
import { MedicationAdherence } from './medication-adherence.entity';
import { MedicationInventory } from './medication-inventory.entity';
import { MedicationPlan } from './medication-plan.entity';
import { Medication } from './medication.entity';
import { PatientMedication } from './patient-medication.entity';
import { RefillRequest } from './refill-request.entity';

const metadata = getMetadataArgsStorage();

describe('Medication foundation entity contracts', () => {
  it('extends canonical Medication with catalog fields and category relation', () => {
    const columns = metadata.columns
      .filter((column) => column.target === Medication)
      .map((column) => column.propertyName);
    const categoryRelation = metadata.relations.find(
      (relation) =>
        relation.target === Medication &&
        relation.propertyName === 'category_ref',
    );

    expect(columns).toEqual(
      expect.arrayContaining(['generic_name', 'dosage_form', 'category_id']),
    );
    expect(categoryRelation?.options.onDelete).toBe('SET NULL');
  });

  it('enforces stable offline-first client identities without constraining legacy rows', () => {
    const indexes = getMetadataArgsStorage().indices;
    const patientMedicationClient = indexes.find(
      (item) =>
        item.target === PatientMedication &&
        item.name === 'UQ_patient_medications_client_id',
    );
    const planClient = indexes.find(
      (item) =>
        item.target === MedicationPlan &&
        item.name === 'UQ_medication_plans_client_id',
    );

    expect(patientMedicationClient?.unique).toBe(true);
    expect(patientMedicationClient?.where).toBe('"client_id" IS NOT NULL');
    expect(planClient?.unique).toBe(true);
    expect(planClient?.where).toBe('"client_id" IS NOT NULL');
  });

  it('enforces one active PatientMedication per patient/medication pair', () => {
    const index = metadata.indices.find(
      (item) =>
        item.target === PatientMedication &&
        item.name === 'UQ_patient_medications_active',
    );
    expect(index?.unique).toBe(true);
    // The predicate was widened by migration 1787596800000-Phase3MedicationUpdates
    // to exclude rows with no catalog medication. A PatientMedication may point
    // at a free-text custom medication (medication_id NULL), and those rows are
    // deliberately outside the "one active per pair" guarantee. The entity and
    // the applied migration agree; this assertion previously pinned the
    // pre-Phase-3 predicate.
    expect(index?.where).toBe(
      '"is_active" = true AND "medication_id" IS NOT NULL',
    );
    // getMetadataArgsStorage() exposes the decorator arguments, where an
    // index's `columns` are the given property names (strings), not resolved
    // ColumnMetadata objects.
    expect(index?.columns).toEqual(['patient_id', 'medication_id']);
  });

  it('enforces canonical ordered DrugInteraction pairs', () => {
    const check = metadata.checks.find(
      (item) =>
        item.target === DrugInteraction &&
        item.name === 'CHK_drug_interactions_canonical_order',
    );
    const index = metadata.indices.find(
      (item) =>
        item.target === DrugInteraction &&
        item.name === 'UQ_drug_interactions_canonical_pair',
    );
    expect(check?.expression).toBe('"medication_a_id" < "medication_b_id"');
    expect(index?.unique).toBe(true);
  });

  it('keeps legacy plan expected_at nullable while occurrence owns expected time', () => {
    const planExpectedAt = metadata.columns.find(
      (column) =>
        column.target === MedicationPlan &&
        column.propertyName === 'expected_at',
    );
    const occurrenceExpectedAt = metadata.columns.find(
      (column) =>
        column.target === MedicationAdherence &&
        column.propertyName === 'expected_at',
    );
    expect(planExpectedAt?.options.nullable).toBe(true);
    expect(occurrenceExpectedAt?.options.nullable).not.toBe(true);
  });

  it('enforces complete inventory ranges', () => {
    const names = metadata.checks
      .filter((item) => item.target === MedicationInventory)
      .map((item) => item.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'CHK_medication_inventory_initial_nonnegative',
        'CHK_medication_inventory_remaining_range',
        'CHK_medication_inventory_threshold_range',
      ]),
    );
  });

  it('supports unassigned refill requests and one pending request per medication', () => {
    const pharmacyColumn = metadata.columns.find(
      (column) =>
        column.target === RefillRequest &&
        column.propertyName === 'pharmacy_id',
    );
    const pharmacyRelation = metadata.relations.find(
      (relation) =>
        relation.target === RefillRequest &&
        relation.propertyName === 'pharmacy',
    );
    const pendingIndex = metadata.indices.find(
      (item) =>
        item.target === RefillRequest &&
        item.name === 'UQ_refill_requests_pending_patient_medication',
    );

    expect(pharmacyColumn?.options.nullable).toBe(true);
    expect(pharmacyRelation?.options.onDelete).toBe('SET NULL');
    expect(pendingIndex?.unique).toBe(true);
    expect(pendingIndex?.where).toBe('"status" = \'PENDING\'');
  });
});
