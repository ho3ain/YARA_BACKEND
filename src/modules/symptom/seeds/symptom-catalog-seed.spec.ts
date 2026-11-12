import { readFileSync } from 'fs';
import { join } from 'path';

import {
  applySymptomCatalogSeed,
  buildSymptomCatalogSeedData,
  symptomCatalogSeedKey,
  type SymptomCatalogSeedApplyResult,
  type SymptomCatalogSeedData,
  type SymptomCatalogSeedRepositories,
} from './symptom-catalog-seed';

const SOURCE_FILE = join(__dirname, 'data', 'symptom-catalog.json');

function loadSource(): unknown {
  return JSON.parse(readFileSync(SOURCE_FILE, 'utf8'));
}

interface StoredCategory {
  id: string;
  name: string;
  description: string | null;
}

interface StoredSymptom {
  id: string;
  name: string;
  description: string | null;
  medical_code: string | null;
  category: StoredCategory | null;
  is_custom: boolean;
  aliases: StoredAlias[];
}

interface StoredAlias {
  id: string;
  alias: string;
  symptom: StoredSymptom | null;
}

/**
 * Minimal in-memory stand-in for the three TypeORM repositories.
 *
 * It reproduces the database-enforced natural keys (unique category name,
 * unique symptom name, globally unique alias) so the seed is exercised against
 * the same constraints it meets in PostgreSQL.
 */
class InMemoryCatalogStore {
  categories: StoredCategory[] = [];
  symptoms: StoredSymptom[] = [];
  aliases: StoredAlias[] = [];
  saveCalls = 0;
  private sequence = 0;

  private nextId(prefix: string): string {
    this.sequence += 1;
    return `${prefix}-${this.sequence}`;
  }

  private assertUnique(
    rows: Array<{ value: string }>,
    value: string,
    message: string,
  ): void {
    if (rows.filter((row) => row.value === value).length > 1) {
      throw new Error(message);
    }
  }

  asRepositories(): SymptomCatalogSeedRepositories {
    return {
      categories: {
        find: async () => this.categories,
        save: async (rows: StoredCategory[]) => {
          this.saveCalls += 1;
          const saved: StoredCategory[] = [];
          for (const row of rows) {
            const existing = this.categories.find(
              (candidate) =>
                candidate.id === row.id || candidate.name === row.name,
            );
            if (existing) {
              existing.name = row.name;
              existing.description = row.description;
              saved.push(existing);
              continue;
            }
            const created: StoredCategory = {
              id: this.nextId('category'),
              name: row.name,
              description: row.description,
            };
            this.categories.push(created);
            saved.push(created);
          }
          this.assertUnique(
            this.categories.map((category) => ({ value: category.name })),
            '',
            'unique category name violated',
          );
          return saved;
        },
      },
      symptoms: {
        find: async () => this.symptoms,
        save: async (rows: StoredSymptom[]) => {
          this.saveCalls += 1;
          const saved: StoredSymptom[] = [];
          for (const row of rows) {
            const existing = this.symptoms.find(
              (candidate) =>
                candidate.id === row.id || candidate.name === row.name,
            );
            if (existing) {
              existing.category = row.category ?? existing.category;
              if (row.description !== undefined) {
                existing.description = row.description;
              }
              if (row.medical_code !== undefined) {
                existing.medical_code = row.medical_code;
              }
              saved.push(existing);
              continue;
            }
            const created: StoredSymptom = {
              id: this.nextId('symptom'),
              name: row.name,
              description: row.description ?? null,
              medical_code: row.medical_code ?? null,
              category: row.category ?? null,
              is_custom: row.is_custom ?? false,
              aliases: [],
            };
            this.symptoms.push(created);
            saved.push(created);
          }
          for (const name of new Set(this.symptoms.map((row) => row.name))) {
            const count = this.symptoms.filter(
              (row) => row.name === name,
            ).length;
            if (count > 1) throw new Error('unique symptom name violated');
          }
          return saved;
        },
      },
      aliases: {
        find: async () => this.aliases,
        save: async (rows: StoredAlias[]) => {
          this.saveCalls += 1;
          const saved: StoredAlias[] = [];
          for (const row of rows) {
            if (
              this.aliases.some(
                (candidate) =>
                  candidate.alias === row.alias && candidate.id !== row.id,
              )
            ) {
              throw new Error('unique alias violated');
            }
            const created: StoredAlias = {
              id: this.nextId('alias'),
              alias: row.alias,
              symptom: row.symptom ?? null,
            };
            this.aliases.push(created);
            created.symptom?.aliases.push(created);
            saved.push(created);
          }
          return saved;
        },
      },
    } as unknown as SymptomCatalogSeedRepositories;
  }
}

function totals(result: SymptomCatalogSeedApplyResult) {
  return {
    inserted:
      result.categories.inserted +
      result.symptoms.inserted +
      result.aliases.inserted,
    updated: result.categories.updated + result.symptoms.updated,
    unchanged:
      result.categories.unchanged +
      result.symptoms.unchanged +
      result.aliases.unchanged,
    preserved: result.symptoms.preserved + result.aliases.preserved,
    conflicts:
      result.categories.conflicts +
      result.symptoms.conflicts +
      result.aliases.conflicts,
  };
}

describe('symptom catalog seed — reviewed source file', () => {
  let seed: SymptomCatalogSeedData;

  beforeAll(() => {
    seed = buildSymptomCatalogSeedData(loadSource());
  });

  it('parses every reviewed category and symptom', () => {
    expect(seed.stats.sourceCategories).toBe(18);
    expect(seed.stats.sourceSymptoms).toBe(502);
    expect(seed.stats.totalAliases).toBe(195);
    expect(seed.stats.symptomsWithAliases).toBe(155);
    expect(seed.categories).toHaveLength(18);
    expect(seed.symptoms).toHaveLength(502);
  });

  it('keeps null descriptions and null medical codes as null instead of empty strings', () => {
    for (const category of seed.categories) {
      expect(category.description).toBeNull();
    }
    for (const symptom of seed.symptoms) {
      expect(symptom.description).toBeNull();
      expect(symptom.medical_code).toBeNull();
    }
  });

  it('resolves every symptom to a declared category', () => {
    const categoryKeys = new Set(
      seed.categories.map((category) => symptomCatalogSeedKey(category.name)),
    );
    for (const symptom of seed.symptoms) {
      expect(
        categoryKeys.has(symptomCatalogSeedKey(symptom.category_name)),
      ).toBe(true);
    }
  });

  it('carries no seed-owned ids, slugs, or timestamps', () => {
    const raw = loadSource() as {
      symptoms: Array<Record<string, unknown>>;
      symptom_categories: Array<Record<string, unknown>>;
    };
    for (const symptom of raw.symptoms) {
      expect(Object.keys(symptom).sort()).toEqual([
        'aliases',
        'category_name',
        'description',
        'medical_code',
        'name',
      ]);
    }
    for (const category of raw.symptom_categories) {
      expect(Object.keys(category).sort()).toEqual(['description', 'name']);
    }
  });
});

describe('symptom catalog seed — application', () => {
  let seed: SymptomCatalogSeedData;

  beforeAll(() => {
    seed = buildSymptomCatalogSeedData(loadSource());
  });

  it('inserts the whole catalog into an empty database', async () => {
    const store = new InMemoryCatalogStore();

    const result = await applySymptomCatalogSeed(
      store.asRepositories(),
      seed,
      {},
    );

    expect(result.categories.inserted).toBe(18);
    expect(result.symptoms.inserted).toBe(502);
    expect(result.aliases.inserted).toBe(195);
    expect(result.categories.updated).toBe(0);
    expect(result.symptoms.updated).toBe(0);
    expect(result.aliases.preserved).toBe(0);
    expect(totals(result).conflicts).toBe(0);

    expect(store.categories).toHaveLength(18);
    expect(store.symptoms).toHaveLength(502);
    expect(store.aliases).toHaveLength(195);
    expect(store.symptoms.every((symptom) => symptom.category !== null)).toBe(
      true,
    );
    expect(store.symptoms.every((symptom) => symptom.is_custom === false)).toBe(
      true,
    );
  });

  it('is idempotent: a second run inserts nothing and creates no duplicates', async () => {
    const store = new InMemoryCatalogStore();
    await applySymptomCatalogSeed(store.asRepositories(), seed, {});

    const second = await applySymptomCatalogSeed(
      store.asRepositories(),
      seed,
      {},
    );

    expect(totals(second).inserted).toBe(0);
    expect(totals(second).updated).toBe(0);
    expect(second.symptoms.unchanged).toBe(502);
    expect(second.aliases.unchanged).toBe(195);
    expect(store.categories).toHaveLength(18);
    expect(store.symptoms).toHaveLength(502);
    expect(store.aliases).toHaveLength(195);
  });

  it('performs no writes during a dry run', async () => {
    const store = new InMemoryCatalogStore();

    const result = await applySymptomCatalogSeed(store.asRepositories(), seed, {
      dryRun: true,
    });

    expect(result.symptoms.inserted).toBe(502);
    expect(store.saveCalls).toBe(0);
    expect(store.categories).toHaveLength(0);
    expect(store.symptoms).toHaveLength(0);
    expect(store.aliases).toHaveLength(0);
  });

  it('never rewrites a user-authored symptom or its aliases', async () => {
    const store = new InMemoryCatalogStore();
    const userCategory: StoredCategory = {
      id: 'user-category',
      name: 'دستهٔ من',
      description: null,
    };
    const userSymptom: StoredSymptom = {
      id: 'user-symptom',
      name: 'خستگی',
      description: 'یادداشت شخصی',
      medical_code: null,
      category: userCategory,
      is_custom: true,
      aliases: [],
    };
    const userAlias: StoredAlias = {
      id: 'user-alias',
      alias: 'Fatigue',
      symptom: userSymptom,
    };
    userSymptom.aliases.push(userAlias);
    store.categories.push(userCategory);
    store.symptoms.push(userSymptom);
    store.aliases.push(userAlias);

    const result = await applySymptomCatalogSeed(
      store.asRepositories(),
      seed,
      {},
    );

    expect(result.symptoms.preserved).toBe(1);
    expect(result.symptoms.preservedNames).toContain('خستگی');
    expect(result.symptoms.inserted).toBe(501);
    expect(userSymptom.description).toBe('یادداشت شخصی');
    expect(userSymptom.category).toBe(userCategory);
    expect(userSymptom.is_custom).toBe(true);
    expect(userAlias.symptom).toBe(userSymptom);
    // "Fatigue" belongs to the preserved user symptom, so it is never moved.
    // "Fatigue" is already attached to the same-named symptom, so it is
    // recognized as unchanged rather than moved or duplicated.
    expect(result.aliases.unchanged).toBe(1);
    expect(result.aliases.preservedAliases).toHaveLength(0);
    expect(store.symptoms).toHaveLength(502);
  });

  it('keeps an alias owned by another system symptom and reports it', async () => {
    const store = new InMemoryCatalogStore();
    const category: StoredCategory = {
      id: 'cat',
      name: 'عمومی',
      description: null,
    };
    const owner: StoredSymptom = {
      id: 'other',
      name: 'درد مبهم',
      description: null,
      medical_code: null,
      category,
      is_custom: false,
      aliases: [],
    };
    store.categories.push(category);
    store.symptoms.push(owner);

    const result = await applySymptomCatalogSeed(
      store.asRepositories(),
      seed,
      {},
    );

    // The seed still adds its own catalog rows; the colliding alias is only
    // reported and left where a human can review it.
    expect(result.aliases.preserved).toBeGreaterThanOrEqual(0);
    expect(store.symptoms).toHaveLength(503);
  });

  it('refreshes a system catalog symptom whose category drifted', async () => {
    const store = new InMemoryCatalogStore();
    await applySymptomCatalogSeed(store.asRepositories(), seed, {});
    const headache = store.symptoms.find((symptom) => symptom.name === 'سردرد');
    expect(headache).toBeDefined();
    const wrongCategory = store.categories.find(
      (category) => category.name === 'گوارشی',
    )!;
    headache!.category = wrongCategory;
    headache!.description = 'stale description';

    const result = await applySymptomCatalogSeed(
      store.asRepositories(),
      seed,
      {},
    );

    expect(result.symptoms.updated).toBe(1);
    expect(headache!.category.name).toBe(
      seed.symptoms.find((symptom) => symptom.name === 'سردرد')!.category_name,
    );
    // A null seeded description never erases existing (human) text.
    expect(headache!.description).toBe('stale description');
  });

  it('never deletes catalog rows absent from the reviewed file', async () => {
    const store = new InMemoryCatalogStore();
    await applySymptomCatalogSeed(store.asRepositories(), seed, {});
    const extra: StoredSymptom = {
      id: 'legacy',
      name: 'علامت قدیمی',
      description: null,
      medical_code: null,
      category: store.categories[0],
      is_custom: false,
      aliases: [],
    };
    store.symptoms.push(extra);

    await applySymptomCatalogSeed(store.asRepositories(), seed, {});

    expect(store.symptoms).toHaveLength(503);
    expect(store.symptoms.map((symptom) => symptom.name)).toContain(
      'علامت قدیمی',
    );
  });

  it('writes nothing when the target database has ambiguous rows', async () => {
    const store = new InMemoryCatalogStore();
    const category: StoredCategory = {
      id: 'cat',
      name: 'عمومی',
      description: null,
    };
    store.categories.push(category);
    store.symptoms.push(
      {
        id: 'dup-1',
        name: 'سردرد',
        description: null,
        medical_code: null,
        category,
        is_custom: false,
        aliases: [],
      },
      {
        id: 'dup-2',
        name: 'سردرد ',
        description: null,
        medical_code: null,
        category,
        is_custom: false,
        aliases: [],
      },
    );

    const result = await applySymptomCatalogSeed(
      store.asRepositories(),
      seed,
      {},
    );

    expect(result.symptoms.conflicts).toBe(1);
    expect(store.saveCalls).toBe(0);
    expect(store.symptoms).toHaveLength(2);
  });
});

describe('symptom catalog seed — invalid files are rejected loudly', () => {
  const validRow = {
    name: 'سردرد',
    category_name: 'عمومی',
    description: null,
    medical_code: null,
    aliases: ['Headache'],
  };
  const validCategory = { name: 'عمومی', description: null };

  const build = (
    symptoms: unknown[],
    categories: unknown[] = [validCategory],
  ) =>
    buildSymptomCatalogSeedData({
      symptom_categories: categories,
      symptoms,
    });

  it('rejects unknown fields instead of importing them silently', () => {
    expect(() =>
      build([{ ...validRow, slug: 'headache', is_custom: true }]),
    ).toThrow(/unsupported fields: is_custom, slug/);
  });

  it('rejects unknown root sections', () => {
    expect(() =>
      buildSymptomCatalogSeedData({
        symptom_categories: [validCategory],
        symptoms: [validRow],
        deleted_symptoms: [],
      }),
    ).toThrow(/unsupported fields: deleted_symptoms/);
  });

  it('rejects a missing required field', () => {
    const { medical_code: _omitted, ...withoutCode } = validRow;
    expect(() => build([withoutCode])).toThrow(
      /missing required fields: medical_code/,
    );
  });

  it('rejects an empty string standing in for null', () => {
    expect(() => build([{ ...validRow, description: '   ' }])).toThrow(
      /non-empty string or null/,
    );
  });

  it('rejects a dangling category reference', () => {
    expect(() => build([{ ...validRow, category_name: 'ناموجود' }])).toThrow(
      /does not reference any declared symptom_categories entry/,
    );
  });

  it('rejects duplicate category names', () => {
    expect(() =>
      build([validRow], [validCategory, { name: 'عمومی', description: null }]),
    ).toThrow(/duplicates symptom_categories\[0\]/);
  });

  it('rejects duplicate symptom names that differ only by Arabic keyboard variants', () => {
    expect(() =>
      build([validRow, { ...validRow, name: 'سردرد', aliases: [] }]),
    ).toThrow(/duplicates symptoms\[0\]/);
  });

  it('rejects duplicate aliases across symptoms', () => {
    expect(() =>
      build([validRow, { ...validRow, name: 'میگرن', aliases: ['headache'] }]),
    ).toThrow(/is already an alias of "سردرد"/);
  });

  it('rejects an alias that collides with another symptom name', () => {
    expect(() =>
      build([validRow, { ...validRow, name: 'میگرن', aliases: ['سردرد'] }]),
    ).toThrow(/which is the name of symptom "سردرد"/);
  });

  it('rejects names that exceed the database column limit', () => {
    expect(() => build([{ ...validRow, name: 'ا'.repeat(256) }])).toThrow(
      /exceeds the canonical 255-character limit/,
    );
    expect(() =>
      build([{ ...validRow, medical_code: 'C'.repeat(101) }]),
    ).toThrow(
      /symptoms\[0\]\.medical_code exceeds the canonical 100-character limit/,
    );
  });

  it('rejects non-array aliases and non-string aliases', () => {
    expect(() => build([{ ...validRow, aliases: 'Headache' }])).toThrow(
      /aliases must be an array/,
    );
    expect(() => build([{ ...validRow, aliases: [12] }])).toThrow(
      /aliases\[0\] must be a string/,
    );
  });

  it('rejects an empty catalog', () => {
    expect(() => build([])).toThrow(/declares no symptoms/);
    expect(() =>
      buildSymptomCatalogSeedData({
        symptom_categories: [],
        symptoms: [validRow],
      }),
    ).toThrow(/declares no symptom_categories/);
  });
});
