import { getMetadataArgsStorage } from 'typeorm';
import { CaregiverInvite } from './caregiver-invite.entity';
import { PatientCaregiverAuditLog } from './patient-caregiver-audit-logs.entity';
import { PatientCaregiver } from './patient-caregiver.entity';

describe('Care Network entity contracts', () => {
  it('uses only id as the persisted caregiver invite identifier', () => {
    const columns = getMetadataArgsStorage()
      .columns.filter((column) => column.target === CaregiverInvite)
      .map((column) => column.propertyName);

    expect(columns).toContain('id');
    expect(columns).not.toContain('invite_id');
  });

  it('backs caregiver invites with a Patient relation and restrictive delete', () => {
    const relation = getMetadataArgsStorage().relations.find(
      (item) =>
        item.target === CaregiverInvite && item.propertyName === 'patient',
    );
    const join = getMetadataArgsStorage().joinColumns.find(
      (item) =>
        item.target === CaregiverInvite && item.propertyName === 'patient',
    );

    expect(relation?.options.onDelete).toBe('RESTRICT');
    expect(join?.name).toBe('patient_id');
  });

  it('retains audit subject and nulls optional actor/caregiver on delete', () => {
    const relations = getMetadataArgsStorage().relations.filter(
      (item) => item.target === PatientCaregiverAuditLog,
    );
    const byProperty = Object.fromEntries(
      relations.map((relation) => [relation.propertyName, relation.options]),
    );

    expect(byProperty.patient.onDelete).toBe('RESTRICT');
    expect(byProperty.caregiver.onDelete).toBe('SET NULL');
    expect(byProperty.actor.onDelete).toBe('SET NULL');
  });

  it('keeps one historical relationship row per Patient/Caregiver pair', () => {
    const primaryColumns = getMetadataArgsStorage()
      .columns.filter(
        (column) =>
          column.target === PatientCaregiver && column.options.primary === true,
      )
      .map((column) => column.propertyName)
      .sort();

    expect(primaryColumns).toEqual(['caregiver_id', 'patient_id']);
  });
});
