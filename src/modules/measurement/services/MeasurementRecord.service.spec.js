"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const measurement_source_enum_1 = require("../enums/measurement-source.enum");
const MeasurementRecord_service_1 = require("./MeasurementRecord.service");
const patient = { patient_id: 'p1' };
const definition = {
    id: 'd1',
    is_active: true,
    default_unit_code: 'kg',
    allowed_unit_codes: ['kg'],
};
const dto = {
    patient_id: 'p1',
    measurement_definition_id: 'd1',
    measurement_plan_id: 'plan1',
    source: measurement_source_enum_1.MeasurementSource.MANUAL,
    entered_unit_code: 'kg',
    components: [{ component_key: 'value', value: 70 }],
};
function setup(plan, transaction) {
    const dataSource = {
        transaction: transaction ?? jest.fn(),
    };
    return new MeasurementRecord_service_1.MeasurementRecordService(dataSource, { log: jest.fn() }, {}, {
        findOne: jest.fn().mockResolvedValue(plan),
    }, {
        findOne: jest.fn().mockResolvedValue(definition),
    }, {
        normalizeComponents: jest.fn().mockResolvedValue({
            normalized_unit_code: 'kg',
            components: [
                {
                    component_key: 'value',
                    value: 70,
                    normalized_value: 70,
                },
            ],
        }),
    }, {
        validateLegacyRecipient: jest.fn(),
    });
}
describe('MeasurementRecordService consistency', () => {
    it('rejects a Record whose Plan belongs to another Patient', async () => {
        const service = setup({
            id: 'plan1',
            patient_id: 'other',
            measurement_definition_id: 'd1',
        });
        await expect(service.create('u1', patient, dto)).rejects.toThrow(common_1.BadRequestException);
    });
    it('maps concurrent duplicate component constraint to ConflictException', async () => {
        const transaction = jest.fn().mockRejectedValue({ code: '23505' });
        const service = setup({
            id: 'plan1',
            patient_id: 'p1',
            measurement_definition_id: 'd1',
        }, transaction);
        await expect(service.create('u1', patient, dto)).rejects.toThrow(common_1.ConflictException);
    });
});
