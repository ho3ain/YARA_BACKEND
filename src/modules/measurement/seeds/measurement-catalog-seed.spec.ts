import { readFileSync } from 'fs';
import { join } from 'path';
import type { ObjectLiteral, Repository } from 'typeorm';

import { MeasurementDefinition } from '../../../entities/measurement/measurement-definition.entity';
import { MeasurementUnit } from '../../../entities/measurement/measurement-unit.entity';
import { MeasurementCategory } from '../enums/measurement-category.enum';
import { MeasurementValueType } from '../enums/measurement-value-type.enum';
import {
  applyMeasurementCatalogSeed,
  buildMeasurementCatalogSeedData,
  measurementDefinitionSeedId,
  measurementUnitSeedId,
  type MeasurementCatalogSeedEntries,
} from './measurement-catalog-seed';

const sourceCatalog = JSON.parse(
  readFileSync(join(__dirname, 'data/measurement-catalog.json'), 'utf8'),
) as unknown;

type SourceUnit = {
  code: string;
  name: string;
  symbol: string;
  conversion_meta: {
    base_unit_code: string;
    multiply_factor: number;
    add_offset: number;
  } | null;
};

type SourceDefinition = {
  slug: string;
  display_name: string;
  description?: string | null;
  category: string;
  value_type: string;
  default_unit_code: string;
  allowed_unit_codes: string[];
  supports_goal?: boolean;
  supports_reminder?: boolean;
  supports_notes?: boolean;
  is_popular?: boolean;
  is_active?: boolean;
  search_keywords?: string[] | null;
};

function sourceUnit(overrides: Partial<SourceUnit> = {}): SourceUnit {
  return {
    code: 'kg',
    name: 'کیلوگرم',
    symbol: 'kg',
    conversion_meta: {
      base_unit_code: 'kg',
      multiply_factor: 1,
      add_offset: 0,
    },
    ...overrides,
  };
}

function sourceDefinition(
  overrides: Partial<SourceDefinition> = {},
): SourceDefinition {
  return {
    slug: 'weight',
    display_name: 'وزن بدن',
    category: 'body',
    value_type: 'single',
    default_unit_code: 'kg',
    allowed_unit_codes: ['kg', 'lb'],
    ...overrides,
  };
}

function smallSource() {
  return {
    measurement_units: [
      sourceUnit({
        code: 'lb',
        name: 'پوند',
        symbol: 'lb',
        conversion_meta: {
          base_unit_code: 'kg',
          multiply_factor: 0.45359237,
          add_offset: 0,
        },
      }),
      sourceUnit(),
      sourceUnit({
        code: 'mmHg',
        name: 'میلی‌متر جیوه',
        symbol: 'mmHg',
        conversion_meta: null,
      }),
    ],
    measurements: [
      sourceDefinition({
        slug: 'blood_pressure',
        display_name: 'فشار خون',
        category: 'vitals',
        value_type: 'compound',
        default_unit_code: 'mmHg',
        allowed_unit_codes: ['mmHg'],
        supports_goal: true,
        is_popular: true,
        search_keywords: [' فشار ', 'bp'],
      }),
      sourceDefinition(),
    ],
  };
}

interface FakeRepository<T> {
  find: jest.Mock<Promise<T[]>, []>;
  save: jest.Mock<Promise<T[]>, [T[]]>;
}

function fakeRepository<T extends ObjectLiteral>(
  existing: T[],
): FakeRepository<T> & Pick<Repository<T>, 'find' | 'save'> {
  const repository: FakeRepository<T> = {
    find: jest.fn(() => Promise.resolve(existing)),
    save: jest.fn((rows: T[]) => Promise.resolve(rows)),
  };
  return repository as FakeRepository<T> & Pick<Repository<T>, 'find' | 'save'>;
}

describe('buildMeasurementCatalogSeedData', () => {
  it('validates the reviewed 29-unit and 45-definition source', () => {
    const seed = buildMeasurementCatalogSeedData(sourceCatalog);

    expect(seed.stats).toEqual({
      sourceUnits: 29,
      canonicalUnits: 29,
      sourceDefinitions: 45,
      canonicalDefinitions: 45,
      conversionBaseCount: 19,
      categoryCounts: {
        body: 12,
        cardiovascular: 4,
        glucose: 1,
        lifestyle: 20,
        vitals: 8,
      },
      valueTypeCounts: {
        compound: 1,
        single: 44,
      },
      popularDefinitions: 13,
      goalDefinitions: 16,
      reminderDefinitions: 21,
      maximumLengths: {
        unit_code: 14,
        unit_name: 23,
        unit_symbol: 10,
        slug: 35,
        display_name: 25,
        description: 72,
        default_unit_code: 11,
        allowed_unit_code: 14,
        search_keyword: 22,
      },
    });
    expect(new Set(seed.units.map((unit) => unit.id)).size).toBe(29);
    expect(new Set(seed.units.map((unit) => unit.code)).size).toBe(29);
    expect(new Set(seed.definitions.map((item) => item.id)).size).toBe(45);
    expect(new Set(seed.definitions.map((item) => item.slug)).size).toBe(45);
    expect(
      seed.definitions.filter(
        (item) => item.value_type === MeasurementValueType.COMPOUND,
      ),
    ).toEqual([
      expect.objectContaining({
        slug: 'blood_pressure',
        category: MeasurementCategory.VITALS,
        default_unit_code: 'mmHg',
        allowed_unit_codes: ['mmHg'],
      }),
    ]);
    expect(
      seed.units.find((unit) => unit.code === 'F')?.conversion_meta,
    ).toEqual({
      base_unit_code: 'C',
      multiply_factor: 0.5555555556,
      add_offset: -17.7777777778,
    });
    expect(
      seed.units.find((unit) => unit.code === 'mmol_L_glucose')
        ?.conversion_meta,
    ).toEqual({
      base_unit_code: 'mg_dL',
      multiply_factor: 18.0182,
      add_offset: 0,
    });
  });

  it('sorts entries, applies entity defaults and uses distinct deterministic UUIDv5 namespaces', () => {
    const seed = buildMeasurementCatalogSeedData(smallSource());

    expect(seed.units.map((unit) => unit.code)).toEqual(['kg', 'lb', 'mmHg']);
    expect(seed.definitions.map((item) => item.slug)).toEqual([
      'blood_pressure',
      'weight',
    ]);
    expect(seed.definitions.find((item) => item.slug === 'weight')).toEqual(
      expect.objectContaining({
        description: null,
        supports_goal: false,
        supports_reminder: true,
        supports_notes: true,
        is_popular: false,
        is_active: true,
        search_keywords: null,
      }),
    );
    expect(
      seed.definitions.find((item) => item.slug === 'blood_pressure')
        ?.search_keywords,
    ).toEqual(['فشار', 'bp']);
    expect(measurementUnitSeedId('kg')).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(measurementUnitSeedId('kg')).toBe(measurementUnitSeedId('kg'));
    expect(measurementUnitSeedId('kg')).not.toBe(
      measurementDefinitionSeedId('kg'),
    );
  });

  it('rejects malformed roots and unknown fields', () => {
    expect(() => buildMeasurementCatalogSeedData([])).toThrow(
      'measurement_units, measurements',
    );
    expect(() =>
      buildMeasurementCatalogSeedData({
        ...smallSource(),
        version: 1,
      }),
    ).toThrow('unsupported fields: version');
    expect(() =>
      buildMeasurementCatalogSeedData({
        measurement_units: [{ ...sourceUnit(), dimension: 'mass' }],
        measurements: [sourceDefinition()],
      }),
    ).toThrow('unsupported fields');
    expect(() =>
      buildMeasurementCatalogSeedData({
        measurement_units: [sourceUnit()],
        measurements: [{ ...sourceDefinition(), icon: 'scale' }],
      }),
    ).toThrow('unsupported fields');
    expect(() =>
      buildMeasurementCatalogSeedData({
        measurement_units: [],
        measurements: [sourceDefinition()],
      }),
    ).toThrow('must not be empty');
  });

  it('rejects duplicate natural keys and invalid definition references', () => {
    expect(() =>
      buildMeasurementCatalogSeedData({
        measurement_units: [sourceUnit(), sourceUnit({ name: 'تکراری' })],
        measurements: [sourceDefinition()],
      }),
    ).toThrow('duplicate measurement unit code kg');
    expect(() =>
      buildMeasurementCatalogSeedData({
        measurement_units: smallSource().measurement_units,
        measurements: [
          sourceDefinition(),
          sourceDefinition({ display_name: 'وزن تکراری' }),
        ],
      }),
    ).toThrow('duplicate measurement definition slug weight');
    expect(() =>
      buildMeasurementCatalogSeedData({
        measurement_units: [sourceUnit()],
        measurements: [sourceDefinition()],
      }),
    ).toThrow('references unknown unit code lb');
    expect(() =>
      buildMeasurementCatalogSeedData({
        measurement_units: smallSource().measurement_units,
        measurements: [sourceDefinition({ allowed_unit_codes: ['kg'] })],
      }),
    ).not.toThrow();
    expect(() =>
      buildMeasurementCatalogSeedData({
        measurement_units: smallSource().measurement_units,
        measurements: [
          sourceDefinition({ allowed_unit_codes: ['lb', 'mmHg'] }),
        ],
      }),
    ).toThrow('does not include default_unit_code kg');
    expect(() =>
      buildMeasurementCatalogSeedData({
        measurement_units: smallSource().measurement_units,
        measurements: [
          sourceDefinition({ allowed_unit_codes: ['kg', 'mmHg'] }),
        ],
      }),
    ).toThrow('is not convertible to default_unit_code kg');
  });

  it('rejects conversion graphs the backend one-step converter cannot use', () => {
    expect(() =>
      buildMeasurementCatalogSeedData({
        measurement_units: [
          sourceUnit(),
          sourceUnit({
            code: 'lb',
            name: 'پوند',
            symbol: 'lb',
            conversion_meta: {
              base_unit_code: 'missing',
              multiply_factor: 1,
              add_offset: 0,
            },
          }),
        ],
        measurements: [sourceDefinition()],
      }),
    ).toThrow('references unknown base_unit_code missing');
    expect(() =>
      buildMeasurementCatalogSeedData({
        measurement_units: [
          sourceUnit({
            conversion_meta: {
              base_unit_code: 'kg',
              multiply_factor: 2,
              add_offset: 0,
            },
          }),
          ...smallSource().measurement_units.slice(0, 1),
        ],
        measurements: [sourceDefinition()],
      }),
    ).toThrow('self-base unit kg must use the identity conversion');
    expect(() =>
      buildMeasurementCatalogSeedData({
        measurement_units: [
          sourceUnit(),
          sourceUnit({
            code: 'g',
            name: 'گرم',
            symbol: 'g',
            conversion_meta: {
              base_unit_code: 'kg',
              multiply_factor: 0.001,
              add_offset: 0,
            },
          }),
          sourceUnit({
            code: 'mg',
            name: 'میلی‌گرم',
            symbol: 'mg',
            conversion_meta: {
              base_unit_code: 'g',
              multiply_factor: 0.001,
              add_offset: 0,
            },
          }),
        ],
        measurements: [
          sourceDefinition({ allowed_unit_codes: ['kg', 'g', 'mg'] }),
        ],
      }),
    ).toThrow('multi-hop conversions are not supported');
    expect(() =>
      buildMeasurementCatalogSeedData({
        measurement_units: [
          sourceUnit({
            conversion_meta: {
              base_unit_code: 'kg',
              multiply_factor: 0,
              add_offset: 0,
            },
          }),
        ],
        measurements: [sourceDefinition({ allowed_unit_codes: ['kg'] })],
      }),
    ).toThrow('multiply_factor must be a positive finite number');
  });

  it('rejects enums, overlength values and unsupported compound definitions', () => {
    expect(() =>
      buildMeasurementCatalogSeedData({
        measurement_units: smallSource().measurement_units,
        measurements: [sourceDefinition({ category: 'sleep' })],
      }),
    ).toThrow('unsupported category');
    expect(() =>
      buildMeasurementCatalogSeedData({
        measurement_units: smallSource().measurement_units,
        measurements: [sourceDefinition({ value_type: 'text' })],
      }),
    ).toThrow('unsupported value_type');
    expect(() =>
      buildMeasurementCatalogSeedData({
        measurement_units: [sourceUnit({ code: 'x'.repeat(21) })],
        measurements: [sourceDefinition()],
      }),
    ).toThrow('20-character limit');
    expect(() =>
      buildMeasurementCatalogSeedData({
        measurement_units: smallSource().measurement_units,
        measurements: [
          sourceDefinition({
            slug: 'lung-volume',
            value_type: 'compound',
            default_unit_code: 'mmHg',
            allowed_unit_codes: ['mmHg'],
          }),
        ],
      }),
    ).toThrow('only blood-pressure compound definitions are supported');
  });
});

describe('applyMeasurementCatalogSeed', () => {
  let entries: MeasurementCatalogSeedEntries;

  beforeEach(() => {
    const seed = buildMeasurementCatalogSeedData(smallSource());
    entries = { units: seed.units, definitions: seed.definitions };
  });

  it('inserts units and definitions', async () => {
    const unitRepository = fakeRepository<MeasurementUnit>([]);
    const definitionRepository = fakeRepository<MeasurementDefinition>([]);

    const result = await applyMeasurementCatalogSeed(
      { units: unitRepository, definitions: definitionRepository },
      entries,
    );

    expect(result).toEqual({
      units: {
        checked: 3,
        inserted: 3,
        updated: 0,
        unchanged: 0,
        skippedExistingNaturalKey: 0,
        conflicts: 0,
      },
      definitions: {
        checked: 2,
        inserted: 2,
        updated: 0,
        unchanged: 0,
        skippedExistingNaturalKey: 0,
        conflicts: 0,
      },
    });
    expect(unitRepository.save).toHaveBeenCalledTimes(1);
    expect(definitionRepository.save).toHaveBeenCalledTimes(1);
  });

  it('honours dry-run for both tables', async () => {
    const unitRepository = fakeRepository<MeasurementUnit>([]);
    const definitionRepository = fakeRepository<MeasurementDefinition>([]);

    const result = await applyMeasurementCatalogSeed(
      { units: unitRepository, definitions: definitionRepository },
      entries,
      { dryRun: true },
    );

    expect(result.units.inserted).toBe(3);
    expect(result.definitions.inserted).toBe(2);
    expect(unitRepository.save).not.toHaveBeenCalled();
    expect(definitionRepository.save).not.toHaveBeenCalled();
  });

  it('preserves manually-created rows occupying a seed code or slug', async () => {
    const manualUnit = {
      ...entries.units[0],
      id: '11111111-1111-4111-8111-111111111111',
      name: 'واحد دستی',
    } as MeasurementUnit;
    const manualDefinition = {
      ...entries.definitions[0],
      id: '22222222-2222-4222-8222-222222222222',
      display_name: 'تعریف دستی',
    } as unknown as MeasurementDefinition;
    const unitRepository = fakeRepository<MeasurementUnit>([manualUnit]);
    const definitionRepository = fakeRepository<MeasurementDefinition>([
      manualDefinition,
    ]);

    const result = await applyMeasurementCatalogSeed(
      { units: unitRepository, definitions: definitionRepository },
      entries,
    );

    expect(result.units).toMatchObject({
      inserted: 2,
      skippedExistingNaturalKey: 1,
    });
    expect(result.definitions).toMatchObject({
      inserted: 1,
      skippedExistingNaturalKey: 1,
    });
    expect(manualUnit.name).toBe('واحد دستی');
    expect(manualDefinition.display_name).toBe('تعریف دستی');
  });

  it('refreshes seed-owned rows and recognizes unchanged JSON/array values', async () => {
    const existingUnit = {
      ...entries.units[0],
      name: 'نام قدیمی',
      conversion_meta: entries.units[0].conversion_meta
        ? { ...entries.units[0].conversion_meta }
        : null,
    } as MeasurementUnit;
    const existingDefinition = {
      ...entries.definitions[0],
      allowed_unit_codes: [...entries.definitions[0].allowed_unit_codes],
      search_keywords: entries.definitions[0].search_keywords
        ? [...entries.definitions[0].search_keywords]
        : null,
    } as unknown as MeasurementDefinition;
    const unitRepository = fakeRepository<MeasurementUnit>([existingUnit]);
    const definitionRepository = fakeRepository<MeasurementDefinition>([
      existingDefinition,
    ]);

    const result = await applyMeasurementCatalogSeed(
      { units: unitRepository, definitions: definitionRepository },
      {
        units: [entries.units[0]],
        definitions: [entries.definitions[0]],
      },
    );

    expect(result.units).toMatchObject({ updated: 1, unchanged: 0 });
    expect(result.definitions).toMatchObject({ updated: 0, unchanged: 1 });
    expect(existingUnit.name).toBe(entries.units[0].name);
    expect(definitionRepository.save).not.toHaveBeenCalled();
  });

  it('reports deterministic UUIDs attached to another code or slug as conflicts', async () => {
    const unitRepository = fakeRepository<MeasurementUnit>([
      { ...entries.units[0], code: 'other' },
    ]);
    const definitionRepository = fakeRepository<MeasurementDefinition>([
      {
        ...entries.definitions[0],
        slug: 'other-definition',
      } as unknown as MeasurementDefinition,
    ]);

    const result = await applyMeasurementCatalogSeed(
      { units: unitRepository, definitions: definitionRepository },
      {
        units: [entries.units[0]],
        definitions: [entries.definitions[0]],
      },
    );

    expect(result.units).toMatchObject({ conflicts: 1, inserted: 0 });
    expect(result.definitions).toMatchObject({ conflicts: 1, inserted: 0 });
    expect(unitRepository.save).not.toHaveBeenCalled();
    expect(definitionRepository.save).not.toHaveBeenCalled();
  });
});
