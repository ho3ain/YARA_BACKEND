"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const measurement_source_enum_1 = require("../enums/measurement-source.enum");
const patient_vital_backfill_contract_1 = require("./patient-vital-backfill.contract");
describe('PatientVital legacy backfill mapping', () => {
    it('maps every legacy field to a canonical Measurement destination', () => {
        const result = (0, patient_vital_backfill_contract_1.mapPatientVitalToMeasurement)({
            vital_id: '11111111-1111-4111-8111-111111111111',
            patient_id: 'p1',
            vital_type: 'Weight',
            value: '70.5',
            unit: 'kg',
            recorded_at: new Date('2026-08-23T08:00:00Z'),
        });
        expect(result).toEqual(expect.objectContaining({
            patient_id: 'p1',
            measurement_definition_slug: 'weight',
            entered_unit_code: 'kg',
            source: measurement_source_enum_1.MeasurementSource.IMPORTED,
            legacy_source: 'patient_vital',
            legacy_source_id: '11111111-1111-4111-8111-111111111111',
        }));
        expect(result.components).toEqual([
            { component_key: 'value', value: 70.5 },
        ]);
    });
    it('quarantines non-numeric or unitless legacy rows instead of guessing', () => {
        expect(() => (0, patient_vital_backfill_contract_1.mapPatientVitalToMeasurement)({
            vital_id: 'v1',
            value: 'high',
            unit: null,
        })).toThrow(common_1.BadRequestException);
    });
});
