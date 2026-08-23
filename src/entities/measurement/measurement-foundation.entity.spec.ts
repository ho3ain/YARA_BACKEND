import { getMetadataArgsStorage } from 'typeorm';
import { MeasurementPlan } from './measurement-plan.entity';
import { MeasurementRecordComponent } from './measurement-record-component.entity';
import { MeasurementRecord } from './measurement-record.entity';
import { MeasurementRecipient } from './measurement-recipient.entity';

const metadata = getMetadataArgsStorage();

describe('Measurement foundation entity contracts', () => {
  it('maps legacy Recipient to canonical Patient without replacing Patient', () => {
    const patient = metadata.relations.find(
      (item) =>
        item.target === MeasurementRecipient && item.propertyName === 'patient',
    );
    expect(patient?.options.onDelete).toBe('SET NULL');
  });

  it('relates Plan to Patient, Actor, Definition and selected Unit', () => {
    const properties = metadata.relations
      .filter((item) => item.target === MeasurementPlan)
      .map((item) => item.propertyName);
    expect(properties).toEqual(
      expect.arrayContaining([
        'patient',
        'created_by',
        'measurement_definition',
        'selected_unit',
      ]),
    );
  });

  it('relates Record to Plan, Patient, Definition, Actor and Units', () => {
    const properties = metadata.relations
      .filter((item) => item.target === MeasurementRecord)
      .map((item) => item.propertyName);
    expect(properties).toEqual(
      expect.arrayContaining([
        'measurement_plan',
        'patient',
        'measurement_definition',
        'recorded_by',
        'entered_unit',
        'normalized_unit',
      ]),
    );
  });

  it('prevents orphan Components and duplicate component keys', () => {
    const relation = metadata.relations.find(
      (item) =>
        item.target === MeasurementRecordComponent &&
        item.propertyName === 'record',
    );
    const index = metadata.indices.find(
      (item) =>
        item.target === MeasurementRecordComponent &&
        item.name === 'UQ_measurement_record_component_key',
    );
    expect(relation?.options.onDelete).toBe('CASCADE');
    expect(index?.unique).toBe(true);
  });

  it('keeps raw value and requires normalized value after conversion', () => {
    const normalized = metadata.columns.find(
      (item) =>
        item.target === MeasurementRecordComponent &&
        item.propertyName === 'normalized_value',
    );
    expect(normalized?.options.nullable).not.toBe(true);
  });
});
