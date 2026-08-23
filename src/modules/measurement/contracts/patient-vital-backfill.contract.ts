import { BadRequestException } from '@nestjs/common';
import { PatientVital } from '../../../entities/tracking/patient-vital.entity';
import { MeasurementSource } from '../enums/measurement-source.enum';

/** Non-destructive mapping input for a future audited PatientVital backfill. */
export function mapPatientVitalToMeasurement(vital: PatientVital) {
  const numericValue = Number(vital.value);
  if (!Number.isFinite(numericValue)) {
    throw new BadRequestException(
      `PatientVital ${vital.vital_id} has a non-numeric value`,
    );
  }
  if (!vital.unit) {
    throw new BadRequestException(
      `PatientVital ${vital.vital_id} has no unit mapping`,
    );
  }

  return {
    patient_id: vital.patient_id,
    measurement_definition_slug: vital.vital_type.trim().toLowerCase(),
    entered_unit_code: vital.unit,
    source: MeasurementSource.IMPORTED,
    recorded_at: vital.recorded_at,
    legacy_source: 'patient_vital',
    legacy_source_id: vital.vital_id,
    components: [{ component_key: 'value', value: numericValue }],
  };
}
