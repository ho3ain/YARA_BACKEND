import { BadRequestException } from '@nestjs/common';
import { Repository } from 'typeorm';
import { MeasurementDefinition } from '../../../entities/measurement/measurement-definition.entity';
import { MeasurementUnit } from '../../../entities/measurement/measurement-unit.entity';
import { MeasurementUnitConversionService } from './measurementUnitConversion.service';

const definition = {
  slug: 'weight',
  default_unit_code: 'kg',
  allowed_unit_codes: ['kg', 'lb'],
} as MeasurementDefinition;

function service(units: MeasurementUnit[]) {
  return new MeasurementUnitConversionService({
    find: jest.fn().mockResolvedValue(units),
  } as unknown as Repository<MeasurementUnit>);
}

describe('MeasurementUnitConversionService', () => {
  it('normalizes only after validated conversion and preserves raw value', async () => {
    const result = await service([
      { code: 'kg', conversion_meta: null } as MeasurementUnit,
      {
        code: 'lb',
        conversion_meta: { baseUnit: 'kg', multiplyFactor: 0.453592 },
      } as MeasurementUnit,
    ]).normalizeComponents(definition, 'lb', [
      { component_key: 'value', value: 10 },
    ]);

    expect(result.normalized_unit_code).toBe('kg');
    expect(result.components[0].value).toBe(10);
    expect(result.components[0].normalized_value).toBeCloseTo(4.53592);
  });

  it('rejects a unit not allowed by Definition', async () => {
    await expect(
      service([]).normalizeComponents(definition, 'stone', [
        { component_key: 'value', value: 1 },
      ]),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects missing or incompatible conversion metadata', async () => {
    await expect(
      service([
        { code: 'kg', conversion_meta: null } as MeasurementUnit,
        {
          code: 'lb',
          conversion_meta: { baseUnit: 'mass', multiplyFactor: 0.453592 },
        } as MeasurementUnit,
      ]).normalizeComponents(definition, 'lb', [
        { component_key: 'value', value: 10 },
      ]),
    ).rejects.toThrow(BadRequestException);
  });
});
