import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import {
  MeasurementUnit,
  MeasurementUnitConversionMeta,
} from '../../../entities/measurement/measurement-unit.entity';
import { MeasurementDefinition } from '../../../entities/measurement/measurement-definition.entity';

interface CanonicalUnitConversion {
  baseUnitCode: string;
  multiplyFactor: number;
  addOffset: number;
}

@Injectable()
export class MeasurementUnitConversionService {
  constructor(
    @InjectRepository(MeasurementUnit)
    private readonly unitRepo: Repository<MeasurementUnit>,
  ) {}

  async assertUnitAllowed(
    definition: MeasurementDefinition,
    enteredUnitCode: string,
  ) {
    await this.normalizeComponents(definition, enteredUnitCode, []);
  }

  async normalizeComponents(
    definition: MeasurementDefinition,
    enteredUnitCode: string,
    components: Array<{ component_key: string; value: number }>,
  ) {
    if (!definition.allowed_unit_codes.includes(enteredUnitCode)) {
      throw new BadRequestException(
        `Unit ${enteredUnitCode} is not allowed for ${definition.slug}`,
      );
    }
    const targetUnitCode = definition.default_unit_code;
    const units = await this.unitRepo.find({
      where: { code: In([enteredUnitCode, targetUnitCode]) },
    });
    const byCode = new Map(units.map((unit) => [unit.code, unit]));
    const enteredUnit = byCode.get(enteredUnitCode);
    const targetUnit = byCode.get(targetUnitCode);
    if (!enteredUnit || !targetUnit) {
      throw new BadRequestException('Measurement unit metadata is missing');
    }

    return {
      normalized_unit_code: targetUnitCode,
      components: components.map((component) => ({
        ...component,
        normalized_value: this.convert(
          component.value,
          enteredUnit,
          targetUnit,
        ),
      })),
    };
  }

  private convert(
    value: number,
    enteredUnit: MeasurementUnit,
    targetUnit: MeasurementUnit,
  ) {
    if (!Number.isFinite(value)) {
      throw new BadRequestException('Measurement value must be finite');
    }
    const entered = this.canonicalMeta(enteredUnit);
    const target = this.canonicalMeta(targetUnit);
    if (entered.baseUnitCode !== target.baseUnitCode) {
      throw new BadRequestException('Measurement units are not convertible');
    }
    const baseValue = value * entered.multiplyFactor + entered.addOffset;
    const normalized = (baseValue - target.addOffset) / target.multiplyFactor;
    if (!Number.isFinite(normalized)) {
      throw new BadRequestException('Measurement conversion is invalid');
    }
    return normalized;
  }

  private canonicalMeta(unit: MeasurementUnit): CanonicalUnitConversion {
    const meta: MeasurementUnitConversionMeta = unit.conversion_meta ?? {};
    const baseUnitCode = meta.base_unit_code ?? meta.baseUnit ?? unit.code;
    const multiplyFactor = meta.multiply_factor ?? meta.multiplyFactor ?? 1;
    const addOffset = meta.add_offset ?? meta.addOffset ?? 0;
    if (
      !baseUnitCode ||
      !Number.isFinite(multiplyFactor) ||
      multiplyFactor === 0 ||
      !Number.isFinite(addOffset)
    ) {
      throw new BadRequestException(`Invalid unit metadata for ${unit.code}`);
    }
    return { baseUnitCode, multiplyFactor, addOffset };
  }
}
