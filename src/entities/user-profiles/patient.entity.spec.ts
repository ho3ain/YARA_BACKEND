import { getMetadataArgsStorage } from 'typeorm';
import { Patient } from './patient.entity';

describe('Patient entity identity invariants', () => {
  it('allows a Patient without a User account', () => {
    const column = getMetadataArgsStorage().columns.find(
      (item) => item.target === Patient && item.propertyName === 'user_id',
    );

    expect(column?.options.nullable).toBe(true);
  });

  it('enforces one linked Patient per non-null user_id', () => {
    const index = getMetadataArgsStorage().indices.find(
      (item) => item.target === Patient && item.name === 'UQ_patients_user_id',
    );

    expect(index?.unique).toBe(true);
    expect(index?.where).toBe('"user_id" IS NOT NULL');
  });

  it('preserves Patient data when its optional User is deleted', () => {
    const relation = getMetadataArgsStorage().relations.find(
      (item) => item.target === Patient && item.propertyName === 'user',
    );

    expect(relation?.options.nullable).toBe(true);
    expect(relation?.options.onDelete).toBe('SET NULL');
  });

  it('keeps legacy is_self but does not default new dependents to self', () => {
    const column = getMetadataArgsStorage().columns.find(
      (item) => item.target === Patient && item.propertyName === 'is_self',
    );

    expect(column?.options.default).toBe(false);
  });
});
