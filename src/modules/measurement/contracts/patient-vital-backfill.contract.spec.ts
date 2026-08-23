import { BadRequestException } from '@nestjs/common';
import { PatientVital } from '../../../entities/tracking/patient-vital.entity';
import { MeasurementSource } from '../enums/measurement-source.enum';
import { mapPatientVitalToMeasurement } from './patient-vital-backfill.contract';

describe('PatientVital legacy backfill mapping', () => {
  it('maps every legacy field to a canonical Measurement destination', () => {
    const result = mapPatientVitalToMeasurement({
      vital_id: '11111111-1111-4111-8111-111111111111',
      patient_id: 'p1',
      vital_type: 'Weight',
      value: '70.5',
      unit: 'kg',
      recorded_at: new Date('2026-08-23T08:00:00Z'),
    } as PatientVital);

    expect(result).toEqual(
      expect.objectContaining({
        patient_id: 'p1',
        measurement_definition_slug: 'weight',
        entered_unit_code: 'kg',
        source: MeasurementSource.IMPORTED,
        legacy_source: 'patient_vital',
        legacy_source_id: '11111111-1111-4111-8111-111111111111',
      }),
    );
    expect(result.components).toEqual([
      { component_key: 'value', value: 70.5 },
    ]);
  });

  it('quarantines non-numeric or unitless legacy rows instead of guessing', () => {
    expect(() =>
      mapPatientVitalToMeasurement({
        vital_id: 'v1',
        value: 'high',
        unit: null,
      } as PatientVital),
    ).toThrow(BadRequestException);
  });
});
