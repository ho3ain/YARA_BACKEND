"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.mapPatientVitalToMeasurement = mapPatientVitalToMeasurement;
const common_1 = require("@nestjs/common");
const measurement_source_enum_1 = require("../enums/measurement-source.enum");
/** Non-destructive mapping input for a future audited PatientVital backfill. */
function mapPatientVitalToMeasurement(vital) {
    const numericValue = Number(vital.value);
    if (!Number.isFinite(numericValue)) {
        throw new common_1.BadRequestException(`PatientVital ${vital.vital_id} has a non-numeric value`);
    }
    if (!vital.unit) {
        throw new common_1.BadRequestException(`PatientVital ${vital.vital_id} has no unit mapping`);
    }
    return {
        patient_id: vital.patient_id,
        measurement_definition_slug: vital.vital_type.trim().toLowerCase(),
        entered_unit_code: vital.unit,
        source: measurement_source_enum_1.MeasurementSource.IMPORTED,
        recorded_at: vital.recorded_at,
        legacy_source: 'patient_vital',
        legacy_source_id: vital.vital_id,
        components: [{ component_key: 'value', value: numericValue }],
    };
}
