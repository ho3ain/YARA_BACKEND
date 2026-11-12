import type { Repository } from 'typeorm';

import { normalizePersianSearchText } from '../../../common/search/persian-search-normalization';
import { Symptom } from '../../../entities/symptom/symptom.entity';
import { SymptomAlias } from '../../../entities/symptom/symptomAlias.entity';
import { SymptomCategory } from '../../../entities/symptom/symptomCategory.entity';

/**
 * Symptom catalog seed transformation and idempotent application.
 *
 * The reviewed source file (`data/symptom-catalog.json`) is the single source
 * of truth for the Persian symptom catalog. It is parsed strictly: unknown
 * fields, wrong types, empty strings standing in for `null`, and dangling
 * category references are hard errors, because a silently repaired catalog is
 * indistinguishable from a correct one afterwards.
 *
 * Identity is the natural key the database already enforces:
 *   - `symptom_categories.name` (unique constraint)
 *   - `symptoms.name` (unique index)
 *   - `symptom_aliases.alias` (unique index, global per alias)
 * No `id`, `created_at`, or `slug` is written by this seed; PostgreSQL keeps
 * owning those columns. Re-running the seed therefore resolves every row by
 * its natural key and inserts nothing twice.
 *
 * Ownership rules:
 *   - Seeded rows are system catalog rows (`symptoms.is_custom = false`).
 *   - A pre-existing symptom with `is_custom = true` keeps its category,
 *     description, code, and aliases untouched. It is reported as
 *     `preserved`, never rewritten.
 *   - An alias already attached to another symptom is never re-pointed. It is
 *     reported as `preserved` so a human can review the collision.
 *   - Aliases and symptoms missing from the file are never deleted; existing
 *     logs and plans keep referencing the same rows.
 */

export const SYMPTOM_CATALOG_SEED_FIELD_LIMITS = {
  category_name: 255,
  category_description: 255,
  symptom_name: 255,
  medical_code: 100,
  alias: 255,
} as const;

const ROOT_FIELDS = ['symptom_categories', 'symptoms'] as const;
const CATEGORY_FIELDS = ['name', 'description'] as const;
const CATEGORY_REQUIRED_FIELDS = ['name', 'description'] as const;
const SYMPTOM_FIELDS = [
  'name',
  'category_name',
  'description',
  'medical_code',
  'aliases',
] as const;
const SYMPTOM_REQUIRED_FIELDS = [
  'name',
  'category_name',
  'description',
  'medical_code',
  'aliases',
] as const;

export interface SymptomCatalogSeedCategory {
  name: string;
  description: string | null;
}

export interface SymptomCatalogSeedSymptom {
  name: string;
  category_name: string;
  description: string | null;
  medical_code: string | null;
  aliases: string[];
}

export interface SymptomCatalogSeedEntries {
  categories: SymptomCatalogSeedCategory[];
  symptoms: SymptomCatalogSeedSymptom[];
}

export interface SymptomCatalogSeedStats {
  sourceCategories: number;
  sourceSymptoms: number;
  symptomsWithAliases: number;
  totalAliases: number;
  symptomsWithoutCategoryAlias: number;
  categoryCounts: Array<{ category: string; symptoms: number }>;
  maximumLengths: {
    category_name: number;
    symptom_name: number;
    medical_code: number;
    alias: number;
  };
}

export interface SymptomCatalogSeedData extends SymptomCatalogSeedEntries {
  stats: SymptomCatalogSeedStats;
}

export interface SymptomCatalogSeedRepositories {
  categories: Pick<Repository<SymptomCategory>, 'find' | 'save'>;
  symptoms: Pick<Repository<Symptom>, 'find' | 'save'>;
  aliases: Pick<Repository<SymptomAlias>, 'find' | 'save'>;
}

export interface SymptomCatalogSeedTableResult {
  checked: number;
  inserted: number;
  updated: number;
  unchanged: number;
  /** Existing user-owned rows left exactly as they were. */
  preserved: number;
  conflicts: number;
  preservedNames: string[];
}

export interface SymptomCatalogSeedAliasResult {
  checked: number;
  inserted: number;
  unchanged: number;
  /** Aliases already owned by a different symptom; never re-pointed. */
  preserved: number;
  /** Aliases with no owner at all; ambiguous and reported as conflicts. */
  conflicts: number;
  /**
   * Aliases that would have been added to a user-authored symptom. The seed
   * never writes inside a row it does not own, so they are counted and left
   * for the owner to decide.
   */
  skippedUserOwnedSymptom: number;
  preservedAliases: Array<{ alias: string; ownedBy: string }>;
}

export interface SymptomCatalogSeedApplyResult {
  categories: SymptomCatalogSeedTableResult;
  symptoms: SymptomCatalogSeedTableResult;
  aliases: SymptomCatalogSeedAliasResult;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function normalizeWhitespace(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

/**
 * Comparison key for uniqueness checks. It mirrors the search normalization so
 * two catalog strings that a user cannot tell apart (Arabic kaf/yeh variants,
 * ZWNJ vs space, digit forms, Latin case) are treated as the same string.
 * The stored value is never rewritten with this key.
 */
export function symptomCatalogSeedKey(value: string): string {
  return normalizePersianSearchText(value);
}

function assertRootShape(parsed: unknown): Record<string, unknown> {
  if (!isRecord(parsed)) {
    throw new Error('Symptom catalog seed root must be a JSON object');
  }
  const unsupported = Object.keys(parsed).filter(
    (field) => !(ROOT_FIELDS as readonly string[]).includes(field),
  );
  if (unsupported.length > 0) {
    throw new Error(
      `Symptom catalog seed root contains unsupported fields: ${unsupported
        .sort()
        .join(', ')}`,
    );
  }
  for (const field of ROOT_FIELDS) {
    if (!Array.isArray(parsed[field])) {
      throw new Error(`Symptom catalog seed ${field} must be an array`);
    }
  }
  return parsed;
}

function assertAllowedFields(
  row: Record<string, unknown>,
  allowedFields: readonly string[],
  requiredFields: readonly string[],
  location: string,
): void {
  const unsupported = Object.keys(row).filter(
    (field) => !allowedFields.includes(field),
  );
  if (unsupported.length > 0) {
    throw new Error(
      `${location} contains unsupported fields: ${unsupported.sort().join(', ')}`,
    );
  }

  const missing = requiredFields.filter(
    (field) => !Object.prototype.hasOwnProperty.call(row, field),
  );
  if (missing.length > 0) {
    throw new Error(
      `${location} is missing required fields: ${missing.join(', ')}`,
    );
  }
}

function parseRequiredName(
  value: unknown,
  location: string,
  field: string,
  maxLength: number,
): string {
  if (typeof value !== 'string') {
    throw new Error(`${location}.${field} must be a string`);
  }
  const name = normalizeWhitespace(value);
  if (!name) {
    throw new Error(`${location}.${field} must not be empty`);
  }
  if (name.length > maxLength) {
    throw new Error(
      `${location}.${field} exceeds the canonical ${maxLength}-character limit`,
    );
  }
  return name;
}

/**
 * `null` stays `null`; it is never coerced to an empty string. An empty or
 * whitespace-only string is rejected because it would be indistinguishable
 * from an intentionally absent value.
 */
function parseOptionalText(
  value: unknown,
  location: string,
  field: string,
  maxLength: number | null,
): string | null {
  if (value === null) return null;
  if (typeof value !== 'string') {
    throw new Error(`${location}.${field} must be a string or null`);
  }
  const text = normalizeWhitespace(value);
  if (!text) {
    throw new Error(
      `${location}.${field} must be a non-empty string or null (empty strings are not a substitute for null)`,
    );
  }
  if (maxLength !== null && text.length > maxLength) {
    throw new Error(
      `${location}.${field} exceeds the canonical ${maxLength}-character limit`,
    );
  }
  return text;
}

function parseAliases(
  value: unknown,
  location: string,
  maxLength: number,
): string[] {
  if (!Array.isArray(value)) {
    throw new Error(`${location}.aliases must be an array`);
  }
  return value.map((entry, index) => {
    if (typeof entry !== 'string') {
      throw new Error(`${location}.aliases[${index}] must be a string`);
    }
    const alias = normalizeWhitespace(entry);
    if (!alias) {
      throw new Error(`${location}.aliases[${index}] must not be empty`);
    }
    if (alias.length > maxLength) {
      throw new Error(
        `${location}.aliases[${index}] exceeds the canonical ${maxLength}-character limit`,
      );
    }
    return alias;
  });
}

function parseCategories(raw: unknown[]): SymptomCatalogSeedCategory[] {
  const categories: SymptomCatalogSeedCategory[] = [];
  const seenNames = new Map<string, number>();

  raw.forEach((entry, index) => {
    const location = `symptom_categories[${index}]`;
    if (!isRecord(entry)) {
      throw new Error(`${location} must be an object`);
    }
    assertAllowedFields(
      entry,
      CATEGORY_FIELDS,
      CATEGORY_REQUIRED_FIELDS,
      location,
    );

    const name = parseRequiredName(
      entry.name,
      location,
      'name',
      SYMPTOM_CATALOG_SEED_FIELD_LIMITS.category_name,
    );
    const description = parseOptionalText(
      entry.description,
      location,
      'description',
      SYMPTOM_CATALOG_SEED_FIELD_LIMITS.category_description,
    );

    const key = symptomCatalogSeedKey(name);
    const duplicateOf = seenNames.get(key);
    if (duplicateOf !== undefined) {
      throw new Error(
        `${location}.name "${name}" duplicates symptom_categories[${duplicateOf}]`,
      );
    }
    seenNames.set(key, index);
    categories.push({ name, description });
  });

  return categories;
}

function parseSymptoms(
  raw: unknown[],
  categoryKeys: Map<string, string>,
): SymptomCatalogSeedSymptom[] {
  const symptoms: SymptomCatalogSeedSymptom[] = [];
  const seenNames = new Map<string, number>();
  const aliasOwners = new Map<string, string>();
  const parsedLocations = new Map<number, string>();

  raw.forEach((entry, index) => {
    const location = `symptoms[${index}]`;
    if (!isRecord(entry)) {
      throw new Error(`${location} must be an object`);
    }
    assertAllowedFields(
      entry,
      SYMPTOM_FIELDS,
      SYMPTOM_REQUIRED_FIELDS,
      location,
    );

    const name = parseRequiredName(
      entry.name,
      location,
      'name',
      SYMPTOM_CATALOG_SEED_FIELD_LIMITS.symptom_name,
    );
    const categoryName = parseRequiredName(
      entry.category_name,
      location,
      'category_name',
      SYMPTOM_CATALOG_SEED_FIELD_LIMITS.category_name,
    );
    const description = parseOptionalText(
      entry.description,
      location,
      'description',
      null,
    );
    const medicalCode = parseOptionalText(
      entry.medical_code,
      location,
      'medical_code',
      SYMPTOM_CATALOG_SEED_FIELD_LIMITS.medical_code,
    );
    const aliases = parseAliases(
      entry.aliases,
      location,
      SYMPTOM_CATALOG_SEED_FIELD_LIMITS.alias,
    );

    const key = symptomCatalogSeedKey(name);
    const duplicateOf = seenNames.get(key);
    if (duplicateOf !== undefined) {
      throw new Error(
        `${location}.name "${name}" duplicates symptoms[${duplicateOf}]`,
      );
    }
    seenNames.set(key, index);
    parsedLocations.set(index, name);

    if (!categoryKeys.has(symptomCatalogSeedKey(categoryName))) {
      throw new Error(
        `${location}.category_name "${categoryName}" does not reference any declared symptom_categories entry`,
      );
    }

    const localAliases = new Set<string>();
    for (const alias of aliases) {
      const aliasKey = symptomCatalogSeedKey(alias);
      if (localAliases.has(aliasKey)) {
        throw new Error(
          `${location}.aliases contains "${alias}" more than once`,
        );
      }
      localAliases.add(aliasKey);

      const owner = aliasOwners.get(aliasKey);
      if (owner !== undefined) {
        throw new Error(
          `${location}.aliases "${alias}" is already an alias of "${owner}"`,
        );
      }
      aliasOwners.set(aliasKey, name);
    }

    symptoms.push({
      name,
      category_name: categoryName,
      description,
      medical_code: medicalCode,
      aliases,
    });
  });

  // An alias that equals another symptom's display name makes search
  // ambiguous: the same query would match two different rows by name and by
  // alias. Reject it instead of silently preferring one.
  for (const symptom of symptoms) {
    for (const alias of symptom.aliases) {
      const aliasKey = symptomCatalogSeedKey(alias);
      const collidingSymptom = symptoms.find(
        (candidate) => symptomCatalogSeedKey(candidate.name) === aliasKey,
      );
      if (collidingSymptom) {
        throw new Error(
          `symptoms "${symptom.name}" uses alias "${alias}" which is the name of symptom "${collidingSymptom.name}"`,
        );
      }
    }
  }

  return symptoms;
}

function buildStats(
  categories: SymptomCatalogSeedCategory[],
  symptoms: SymptomCatalogSeedSymptom[],
): SymptomCatalogSeedStats {
  const categoryCounts = categories
    .map((category) => ({
      category: category.name,
      symptoms: symptoms.filter(
        (symptom) =>
          symptomCatalogSeedKey(symptom.category_name) ===
          symptomCatalogSeedKey(category.name),
      ).length,
    }))
    .sort(
      (left, right) =>
        right.symptoms - left.symptoms ||
        left.category.localeCompare(right.category),
    );

  const aliases = symptoms.flatMap((symptom) => symptom.aliases);

  return {
    sourceCategories: categories.length,
    sourceSymptoms: symptoms.length,
    symptomsWithAliases: symptoms.filter(
      (symptom) => symptom.aliases.length > 0,
    ).length,
    totalAliases: aliases.length,
    symptomsWithoutCategoryAlias: symptoms.filter(
      (symptom) => symptom.aliases.length === 0,
    ).length,
    categoryCounts,
    maximumLengths: {
      category_name: categories.reduce(
        (longest, category) => Math.max(longest, category.name.length),
        0,
      ),
      symptom_name: symptoms.reduce(
        (longest, symptom) => Math.max(longest, symptom.name.length),
        0,
      ),
      medical_code: symptoms.reduce(
        (longest, symptom) =>
          Math.max(longest, symptom.medical_code?.length ?? 0),
        0,
      ),
      alias: aliases.reduce(
        (longest, alias) => Math.max(longest, alias.length),
        0,
      ),
    },
  };
}

/**
 * Validates the reviewed seed file and derives its statistics.
 *
 * Throws on the first invalid record with a location (`symptoms[37]...`) so
 * the failure is traceable back to the source file. Invalid records are never
 * skipped or repaired.
 */
export function buildSymptomCatalogSeedData(
  parsed: unknown,
): SymptomCatalogSeedData {
  const root = assertRootShape(parsed);
  const categories = parseCategories(root.symptom_categories as unknown[]);
  if (categories.length === 0) {
    throw new Error('Symptom catalog seed declares no symptom_categories');
  }
  const categoryKeys = new Map(
    categories.map((category) => [
      symptomCatalogSeedKey(category.name),
      category.name,
    ]),
  );
  const symptoms = parseSymptoms(root.symptoms as unknown[], categoryKeys);
  if (symptoms.length === 0) {
    throw new Error('Symptom catalog seed declares no symptoms');
  }

  return {
    categories,
    symptoms,
    stats: buildStats(categories, symptoms),
  };
}

interface PlannedCategory {
  name: string;
  description: string | null;
  action: 'insert' | 'update' | 'unchanged';
  existing?: SymptomCategory;
}

interface PlannedSymptom {
  entry: SymptomCatalogSeedSymptom;
  action: 'insert' | 'update' | 'unchanged' | 'preserved';
  existing?: Symptom;
}

interface PlannedAlias {
  alias: string;
  symptomName: string;
  action: 'insert' | 'unchanged' | 'preserved' | 'conflict';
  ownedBy?: string;
  existing?: SymptomAlias;
}

function singleByKey<T>(
  rows: T[],
  keyOf: (row: T) => string,
  key: string,
): T[] {
  return rows.filter((row) => keyOf(row) === key);
}

/**
 * Plans, and optionally applies, the catalog seed.
 *
 * The plan phase is always executed first and is side-effect free, so
 * `dryRun` reports exactly what a real run would change. A run with any
 * conflict (ambiguous duplicate, orphan alias) writes nothing and reports the
 * conflict, matching the other YARA catalog seeds.
 */
export async function applySymptomCatalogSeed(
  repositories: SymptomCatalogSeedRepositories,
  entries: SymptomCatalogSeedEntries,
  options: { dryRun?: boolean } = {},
): Promise<SymptomCatalogSeedApplyResult> {
  const dryRun = options.dryRun ?? false;

  const existingCategories = await repositories.categories.find();
  const existingSymptoms = await repositories.symptoms.find({
    relations: ['category'],
  });
  const existingAliases = await repositories.aliases.find({
    relations: ['symptom'],
  });

  const categoryKey = (row: SymptomCategory) => symptomCatalogSeedKey(row.name);
  const symptomKey = (row: Symptom) => symptomCatalogSeedKey(row.name);
  const aliasKey = (row: SymptomAlias) => symptomCatalogSeedKey(row.alias);

  const plannedCategories: PlannedCategory[] = [];
  const categoriesResult: SymptomCatalogSeedTableResult = {
    checked: entries.categories.length,
    inserted: 0,
    updated: 0,
    unchanged: 0,
    preserved: 0,
    conflicts: 0,
    preservedNames: [],
  };

  for (const category of entries.categories) {
    const key = symptomCatalogSeedKey(category.name);
    const matches = singleByKey(existingCategories, categoryKey, key);
    if (matches.length > 1) {
      categoriesResult.conflicts += 1;
      categoriesResult.preservedNames.push(category.name);
      continue;
    }
    const existing = matches[0];
    if (!existing) {
      plannedCategories.push({ ...category, action: 'insert' });
      categoriesResult.inserted += 1;
      continue;
    }
    // A non-null seeded description is catalog reference data and may be
    // refreshed. A null seeded description never wipes an existing value.
    const shouldUpdate =
      category.description !== null &&
      existing.description !== category.description;
    plannedCategories.push({
      ...category,
      action: shouldUpdate ? 'update' : 'unchanged',
      existing,
    });
    if (shouldUpdate) categoriesResult.updated += 1;
    else categoriesResult.unchanged += 1;
  }

  const plannedSymptoms: PlannedSymptom[] = [];
  const symptomsResult: SymptomCatalogSeedTableResult = {
    checked: entries.symptoms.length,
    inserted: 0,
    updated: 0,
    unchanged: 0,
    preserved: 0,
    conflicts: 0,
    preservedNames: [],
  };

  for (const entry of entries.symptoms) {
    const key = symptomCatalogSeedKey(entry.name);
    const matches = singleByKey(existingSymptoms, symptomKey, key);
    if (matches.length > 1) {
      symptomsResult.conflicts += 1;
      symptomsResult.preservedNames.push(entry.name);
      continue;
    }
    const existing = matches[0];
    if (!existing) {
      plannedSymptoms.push({ entry, action: 'insert' });
      symptomsResult.inserted += 1;
      continue;
    }
    if (existing.is_custom) {
      // User-authored symptom: never rewritten, never re-categorized.
      plannedSymptoms.push({ entry, action: 'preserved', existing });
      symptomsResult.preserved += 1;
      symptomsResult.preservedNames.push(entry.name);
      continue;
    }

    const existingCategoryName = existing.category?.name ?? null;
    const categoryChanged =
      existingCategoryName === null ||
      symptomCatalogSeedKey(existingCategoryName) !==
        symptomCatalogSeedKey(entry.category_name);
    const descriptionChanged =
      entry.description !== null &&
      (existing.description ?? null) !== entry.description;
    const codeChanged =
      entry.medical_code !== null &&
      (existing.medical_code ?? null) !== entry.medical_code;

    const action =
      categoryChanged || descriptionChanged || codeChanged
        ? 'update'
        : 'unchanged';
    plannedSymptoms.push({ entry, action, existing });
    if (action === 'update') symptomsResult.updated += 1;
    else symptomsResult.unchanged += 1;
  }

  const preservedSymptomKeys = new Set(
    plannedSymptoms
      .filter((planned) => planned.action === 'preserved')
      .map((planned) => symptomCatalogSeedKey(planned.entry.name)),
  );

  const plannedAliases: PlannedAlias[] = [];
  const aliasesResult: SymptomCatalogSeedAliasResult = {
    checked: entries.symptoms.reduce(
      (total, symptom) => total + symptom.aliases.length,
      0,
    ),
    inserted: 0,
    unchanged: 0,
    preserved: 0,
    conflicts: 0,
    skippedUserOwnedSymptom: 0,
    preservedAliases: [],
  };

  for (const entry of entries.symptoms) {
    const isPreservedSymptom = preservedSymptomKeys.has(
      symptomCatalogSeedKey(entry.name),
    );
    for (const alias of entry.aliases) {
      const matches = singleByKey(
        existingAliases,
        aliasKey,
        symptomCatalogSeedKey(alias),
      );
      if (matches.length > 1) {
        aliasesResult.conflicts += 1;
        continue;
      }
      const existing = matches[0];
      if (!existing) {
        if (isPreservedSymptom) {
          // Adding aliases would mutate a user-authored symptom row.
          aliasesResult.skippedUserOwnedSymptom += 1;
          continue;
        }
        plannedAliases.push({
          alias,
          symptomName: entry.name,
          action: 'insert',
        });
        aliasesResult.inserted += 1;
        continue;
      }

      const ownerName = existing.symptom?.name;
      if (!ownerName) {
        // An alias with no owning symptom can never match a search row and
        // cannot be re-pointed without guessing intent.
        plannedAliases.push({
          alias,
          symptomName: entry.name,
          action: 'conflict',
          existing,
        });
        aliasesResult.conflicts += 1;
        continue;
      }

      if (
        symptomCatalogSeedKey(ownerName) === symptomCatalogSeedKey(entry.name)
      ) {
        plannedAliases.push({
          alias,
          symptomName: entry.name,
          action: 'unchanged',
          existing,
        });
        aliasesResult.unchanged += 1;
        continue;
      }

      plannedAliases.push({
        alias,
        symptomName: entry.name,
        action: 'preserved',
        ownedBy: ownerName,
        existing,
      });
      aliasesResult.preserved += 1;
      aliasesResult.preservedAliases.push({ alias, ownedBy: ownerName });
    }
  }

  const result: SymptomCatalogSeedApplyResult = {
    categories: categoriesResult,
    symptoms: symptomsResult,
    aliases: aliasesResult,
  };
  const conflictCount =
    categoriesResult.conflicts +
    symptomsResult.conflicts +
    aliasesResult.conflicts;
  if (dryRun || conflictCount > 0) {
    return result;
  }

  // Insert categories first so symptoms can reference their saved entity.
  const categoryByName = new Map<string, SymptomCategory>();
  for (const category of existingCategories) {
    categoryByName.set(categoryKey(category), category);
  }
  for (const planned of plannedCategories) {
    const key = symptomCatalogSeedKey(planned.name);
    if (planned.action === 'insert') {
      const [saved] = await repositories.categories.save([
        {
          name: planned.name,
          description: planned.description,
        } as SymptomCategory,
      ]);
      categoryByName.set(key, saved);
      continue;
    }
    if (planned.action === 'update' && planned.existing) {
      // The entity types the nullable column as `string`; the value written
      // here is guaranteed non-null by the plan above.
      planned.existing.description = planned.description as string;
      const [saved] = await repositories.categories.save([planned.existing]);
      categoryByName.set(key, saved ?? planned.existing);
    }
  }

  const symptomByName = new Map<string, Symptom>();
  for (const symptom of existingSymptoms) {
    symptomByName.set(symptomKey(symptom), symptom);
  }
  for (const planned of plannedSymptoms) {
    const key = symptomCatalogSeedKey(planned.entry.name);
    if (planned.action === 'insert') {
      const category = categoryByName.get(
        symptomCatalogSeedKey(planned.entry.category_name),
      );
      if (!category) {
        throw new Error(
          `Symptom catalog seed cannot link "${planned.entry.name}" to category "${planned.entry.category_name}"`,
        );
      }
      const [saved] = await repositories.symptoms.save([
        {
          name: planned.entry.name,
          description: planned.entry.description,
          medical_code: planned.entry.medical_code,
          category,
          is_custom: false,
        } as Symptom,
      ]);
      symptomByName.set(key, saved);
      continue;
    }
    if (planned.action === 'update' && planned.existing) {
      const category = categoryByName.get(
        symptomCatalogSeedKey(planned.entry.category_name),
      );
      if (category) planned.existing.category = category;
      if (planned.entry.description !== null) {
        planned.existing.description = planned.entry.description;
      }
      if (planned.entry.medical_code !== null) {
        planned.existing.medical_code = planned.entry.medical_code;
      }
      const [saved] = await repositories.symptoms.save([planned.existing]);
      symptomByName.set(key, saved ?? planned.existing);
    }
  }

  const aliasRows = plannedAliases
    .filter((planned) => planned.action === 'insert')
    .map((planned) => {
      const symptom = symptomByName.get(
        symptomCatalogSeedKey(planned.symptomName),
      );
      if (!symptom) {
        throw new Error(
          `Symptom catalog seed cannot attach alias "${planned.alias}" because symptom "${planned.symptomName}" is missing after insert`,
        );
      }
      return { alias: planned.alias, symptom } as SymptomAlias;
    });
  if (aliasRows.length > 0) {
    await repositories.aliases.save(aliasRows);
  }

  return result;
}
