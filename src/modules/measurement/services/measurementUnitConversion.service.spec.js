"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const measurementUnitConversion_service_1 = require("./measurementUnitConversion.service");
const definition = {
    slug: 'weight',
    default_unit_code: 'kg',
    allowed_unit_codes: ['kg', 'lb'],
};
function service(units) {
    return new measurementUnitConversion_service_1.MeasurementUnitConversionService({
        find: jest.fn().mockResolvedValue(units),
    });
}
describe('MeasurementUnitConversionService', () => {
    it('normalizes only after validated conversion and preserves raw value', async () => {
        const result = await service([
            { code: 'kg', conversion_meta: null },
            {
                code: 'lb',
                conversion_meta: { baseUnit: 'kg', multiplyFactor: 0.453592 },
            },
        ]).normalizeComponents(definition, 'lb', [
            { component_key: 'value', value: 10 },
        ]);
        expect(result.normalized_unit_code).toBe('kg');
        expect(result.components[0].value).toBe(10);
        expect(result.components[0].normalized_value).toBeCloseTo(4.53592);
    });
    it('rejects a unit not allowed by Definition', async () => {
        await expect(service([]).normalizeComponents(definition, 'stone', [
            { component_key: 'value', value: 1 },
        ])).rejects.toThrow(common_1.BadRequestException);
    });
    it('rejects missing or incompatible conversion metadata', async () => {
        await expect(service([
            { code: 'kg', conversion_meta: null },
            {
                code: 'lb',
                conversion_meta: { baseUnit: 'mass', multiplyFactor: 0.453592 },
            },
        ]).normalizeComponents(definition, 'lb', [
            { component_key: 'value', value: 10 },
        ])).rejects.toThrow(common_1.BadRequestException);
    });
});
