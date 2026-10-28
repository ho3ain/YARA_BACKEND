import { readFileSync } from 'fs';
import { join } from 'path';

import {
  applyMedicationCatalogSeed,
  buildMedicationCatalogSeedData,
  medicationCatalogCanonicalKey,
  medicationCatalogSeedId,
  type MedicationCatalogSeedEntry,
} from './medication-catalog-seed';

const sourceCatalog = JSON.parse(
  readFileSync(join(__dirname, 'data/medication-catalog.json'), 'utf8'),
) as unknown;

function smallSource() {
  return [
    {
      medication_id: '20',
      generic_name: 'METFORMIN',
      name: 'متفورمین',
      strength: '500 mg',
      form: 'TABLET',
    },
    {
      medication_id: '10',
      generic_name: 'METFORMIN',
      name: 'متفورمین',
      strength: '500 mg',
      form: 'TABLET',
    },
    {
      medication_id: '30',
      generic_name: 'METFORMIN',
      name: 'متفورمین',
      strength: '1000 mg',
      form: 'TABLET',
    },
  ];
}

function fakeRepository(existing: unknown[]) {
  return {
    find: jest.fn().mockResolvedValue(existing),
    save: jest.fn().mockImplementation(async (rows: unknown[]) => rows),
  } as any;
}

describe('medication catalog seed data', () => {
  it('canonicalizes the reviewed 3,650-row source to 3,126 backend-unique entries', () => {
    const seed = buildMedicationCatalogSeedData(sourceCatalog);

    expect(seed.stats).toEqual({
      sourceRows: 3650,
      canonicalEntries: 3126,
      duplicateRowsMerged: 524,
      duplicateGroups: 355,
      genericVariantGroupsMerged: 1,
      maximumLengths: {
        name: 88,
        generic_name: 100,
        dosage_form: 64,
        strength: 220,
      },
    });
    expect(new Set(seed.entries.map((entry) => entry.medication_id)).size).toBe(
      3126,
    );
    expect(
      new Set(seed.entries.map((entry) => medicationCatalogCanonicalKey(entry)))
        .size,
    ).toBe(3126);
    expect(
      seed.entries.map((entry) => entry.source_medication_ids).flat(),
    ).toHaveLength(3650);

    const metronidazoleGel = seed.entries.find(
      (entry) =>
        entry.name === 'مترونیدازول' &&
        entry.dosage_form === 'GEL' &&
        entry.strength === '0.75 %',
    );
    expect(metronidazoleGel?.source_medication_ids).toEqual(['1590', '2074']);

    const ciclosporinDrops = seed.entries.find(
      (entry) =>
        entry.name === 'سیکلوسپورین' &&
        entry.dosage_form === 'SOLUTION, DROPS' &&
        entry.strength === '0.05 %',
    );
    expect(ciclosporinDrops).toMatchObject({
      generic_name: 'CICLOSPORIN',
      source_medication_ids: ['6815', '52168'],
    });
  });

  it('uses a stable UUIDv5 seed identity for the backend duplicate key', () => {
    const canonicalKey = medicationCatalogCanonicalKey({
      name: ' متفورمین ',
      brand_name: null,
      dosage_form: 'TABLET',
      strength: '500 mg',
    });

    expect(medicationCatalogSeedId(canonicalKey)).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(medicationCatalogSeedId(canonicalKey)).toBe(
      medicationCatalogSeedId(canonicalKey),
    );
  });

  it('merges source duplicates and keeps the lowest source id as representative', () => {
    const seed = buildMedicationCatalogSeedData(smallSource());

    expect(seed.stats).toMatchObject({
      sourceRows: 3,
      canonicalEntries: 2,
      duplicateRowsMerged: 1,
      duplicateGroups: 1,
    });
    expect(
      seed.entries.find((entry) => entry.strength === '500 mg')
        ?.source_medication_ids,
    ).toEqual(['10', '20']);
  });

  it('rejects malformed source data instead of truncating or ignoring fields', () => {
    expect(() => buildMedicationCatalogSeedData({})).toThrow('JSON array');
    expect(() =>
      buildMedicationCatalogSeedData([
        {
          medication_id: '1',
          generic_name: 'METFORMIN',
          name: 'متفورمین',
          strength: '500 mg',
          form: 'TABLET',
          manufacturer: 'must not be silently ignored',
        },
      ]),
    ).toThrow('exactly these fields');
    expect(() =>
      buildMedicationCatalogSeedData([
        {
          medication_id: '1',
          generic_name: 'METFORMIN',
          name: ' ',
          strength: '500 mg',
          form: 'TABLET',
        },
      ]),
    ).toThrow('must not be empty');
    expect(() =>
      buildMedicationCatalogSeedData([
        {
          medication_id: '1',
          generic_name: 'METFORMIN',
          name: 'متفورمین',
          strength: 'x'.repeat(256),
          form: 'TABLET',
        },
      ]),
    ).toThrow('255-character limit');

    const duplicateSourceId = smallSource();
    duplicateSourceId[1].medication_id = duplicateSourceId[0].medication_id;
    expect(() => buildMedicationCatalogSeedData(duplicateSourceId)).toThrow(
      'duplicate medication_id 20',
    );
  });
});

describe('applyMedicationCatalogSeed', () => {
  let entries: MedicationCatalogSeedEntry[];

  beforeEach(() => {
    entries = buildMedicationCatalogSeedData(smallSource()).entries;
  });

  it('inserts missing entries without persisting source numeric ids', async () => {
    const repository = fakeRepository([]);

    const result = await applyMedicationCatalogSeed(repository, entries);

    expect(result).toEqual({
      checked: 2,
      inserted: 2,
      updated: 0,
      unchanged: 0,
      skippedExistingCanonical: 0,
      conflicts: 0,
    });
    expect(repository.save).toHaveBeenCalledTimes(1);
    const savedRows = repository.save.mock.calls[0][0];
    expect(savedRows).toHaveLength(2);
    expect(savedRows[0]).not.toHaveProperty('source_medication_ids');
  });

  it('honours dry-run', async () => {
    const repository = fakeRepository([]);

    const result = await applyMedicationCatalogSeed(repository, entries, {
      dryRun: true,
    });

    expect(result.inserted).toBe(2);
    expect(repository.save).not.toHaveBeenCalled();
  });

  it('does not duplicate a manually-created row occupying the canonical key', async () => {
    const repository = fakeRepository([
      {
        medication_id: '11111111-1111-4111-8111-111111111111',
        name: 'متفورمین',
        generic_name: 'METFORMIN',
        brand_name: null,
        dosage_form: 'TABLET',
        strength: '500 mg',
      },
    ]);

    const result = await applyMedicationCatalogSeed(repository, entries);

    expect(result).toMatchObject({
      inserted: 1,
      skippedExistingCanonical: 1,
      conflicts: 0,
    });
  });

  it('refreshes a row carrying the deterministic seed UUID', async () => {
    const firstEntry = entries[0];
    const existing = {
      medication_id: firstEntry.medication_id,
      name: firstEntry.name,
      generic_name: 'OLD GENERIC SPELLING',
      brand_name: null,
      dosage_form: firstEntry.dosage_form,
      strength: firstEntry.strength,
    };
    const repository = fakeRepository([existing]);

    const result = await applyMedicationCatalogSeed(repository, [firstEntry]);

    expect(result).toMatchObject({ updated: 1, unchanged: 0 });
    expect(existing.generic_name).toBe(firstEntry.generic_name);
    expect(repository.save).toHaveBeenCalledWith([existing]);
  });

  it('reports an ambiguous pre-existing duplicate and does not save it', async () => {
    const firstEntry = entries[0];
    const repository = fakeRepository([
      {
        medication_id: firstEntry.medication_id,
        name: firstEntry.name,
        generic_name: firstEntry.generic_name,
        brand_name: null,
        dosage_form: firstEntry.dosage_form,
        strength: firstEntry.strength,
      },
      {
        medication_id: '22222222-2222-4222-8222-222222222222',
        name: firstEntry.name,
        generic_name: firstEntry.generic_name,
        brand_name: null,
        dosage_form: firstEntry.dosage_form,
        strength: firstEntry.strength,
      },
    ]);

    const result = await applyMedicationCatalogSeed(repository, [firstEntry]);

    expect(result).toMatchObject({ conflicts: 1, inserted: 0, updated: 0 });
    expect(repository.save).not.toHaveBeenCalled();
  });
});
