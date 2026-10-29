import { createHash } from 'crypto';
import {
  In,
  type FindOptionsSelect,
  type FindOptionsWhere,
  type Repository,
} from 'typeorm';

import { MeasurementDefinition } from '../../../entities/measurement/measurement-definition.entity';
import {
  MeasurementUnit,
  type MeasurementUnitConversionMeta,
} from '../../../entities/measurement/measurement-unit.entity';
import { MeasurementCategory } from '../enums/measurement-category.enum';
import { MeasurementValueType } from '../enums/measurement-value-type.enum';

/**
 * Measurement catalog seed transformation and idempotent application.
 *
 * Canonical identities are the two database-enforced natural keys:
 * MeasurementUnit.code and MeasurementDefinition.slug. Seeded rows receive
 * deterministic UUIDv5 values from namespaced forms of those keys, so plans
 * and records keep referencing the same UUID when a later reviewed catalog
 * refreshes a display name, keyword list, or conversion factor.
 *
 * The parser is deliberately stricter than the generic repositories. The
 * backend's MeasurementUnitConversionService performs exactly one conversion
 * step: entered value -> the entered unit's direct base -> Definition default.
 * It does not traverse a conversion graph. Seed data therefore may not use
 * multi-hop conversions, and every allowed unit for a Definition must share
 * the default unit's direct canonical base.
 *
 * Compound values are likewise constrained to the only compound contract the
 * current app and Progress strategy implement: blood pressure's
 * systolic/diastolic pair.
 */

export type MeasurementCatalogConversionMeta = {
  base_unit_code: string;
  multiply_factor: number;
  add_offset: number;
};

export interface MeasurementUnitSeedEntry {
  id: string;
  code: string;
  name: string;
  symbol: string;
  conversion_meta: MeasurementCatalogConversionMeta | null;
}

export interface MeasurementDefinitionSeedEntry {
  id: string;
  slug: string;
  display_name: string;
  description: string | null;
  category: MeasurementCategory;
  value_type: MeasurementValueType;
  default_unit_code: string;
  allowed_unit_codes: string[];
  supports_goal: boolean;
  supports_reminder: boolean;
  supports_notes: boolean;
  is_popular: boolean;
  is_active: boolean;
  search_keywords: string[] | null;
}

export interface MeasurementCatalogSeedEntries {
  units: MeasurementUnitSeedEntry[];
  definitions: MeasurementDefinitionSeedEntry[];
}

export interface MeasurementCatalogSeedStats {
  sourceUnits: number;
  canonicalUnits: number;
  sourceDefinitions: number;
  canonicalDefinitions: number;
  conversionBaseCount: number;
  categoryCounts: Partial<Record<MeasurementCategory, number>>;
  valueTypeCounts: Partial<Record<MeasurementValueType, number>>;
  popularDefinitions: number;
  goalDefinitions: number;
  reminderDefinitions: number;
  maximumLengths: {
    unit_code: number;
    unit_name: number;
    unit_symbol: number;
    slug: number;
    display_name: number;
    description: number;
    default_unit_code: number;
    allowed_unit_code: number;
    search_keyword: number;
  };
}

export interface MeasurementCatalogSeedData extends MeasurementCatalogSeedEntries {
  stats: MeasurementCatalogSeedStats;
}

export const MEASUREMENT_CATALOG_SEED_FIELD_LIMITS = {
  unit_code: 20,
  unit_name: 120,
  unit_symbol: 20,
  slug: 120,
  display_name: 255,
  default_unit_code: 20,
  allowed_unit_code: 20,
} as const;

const ROOT_FIELDS = ['measurement_units', 'measurements'] as const;
const UNIT_FIELDS = ['code', 'name', 'symbol', 'conversion_meta'] as const;
const UNIT_REQUIRED_FIELDS = ['code', 'name', 'symbol'] as const;
const CONVERSION_FIELDS = [
  'base_unit_code',
  'multiply_factor',
  'add_offset',
] as const;
const DEFINITION_FIELDS = [
  'slug',
  'display_name',
  'description',
  'category',
  'value_type',
  'default_unit_code',
  'allowed_unit_codes',
  'supports_goal',
  'supports_reminder',
  'supports_notes',
  'is_popular',
  'is_active',
  'search_keywords',
] as const;
const DEFINITION_REQUIRED_FIELDS = [
  'slug',
  'display_name',
  'category',
  'value_type',
  'default_unit_code',
  'allowed_unit_codes',
] as const;

const SUPPORTED_CATEGORIES = new Set<string>(
  Object.values(MeasurementCategory),
);
const SUPPORTED_VALUE_TYPES = new Set<string>(
  Object.values(MeasurementValueType),
);

// Standard DNS namespace UUID. Names below add the YARA catalog domain,
// table identity, and version before hashing.
const UUID_V5_DNS_NAMESPACE = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
const UNIT_SEED_ID_NAME_PREFIX = 'YARA.local/measurement-catalog/v1/unit/';
const DEFINITION_SEED_ID_NAME_PREFIX =
  'YARA.local/measurement-catalog/v1/Definition/';

interface ParsedUnit {
  code: string;
  name: string;
  symbol: string;
  conversion_meta: MeasurementCatalogConversionMeta | null;
}

interface ParsedDefinition {
  slug: string;
  display_name: string;
  description: string | null;
  category: MeasurementCategory;
  value_type: MeasurementValueType;
  default_unit_code: string;
  allowed_unit_codes: string[];
  supports_goal: boolean;
  supports_reminder: boolean;
  supports_notes: boolean;
  is_popular: boolean;
  is_active: boolean;
  search_keywords: string[] | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function normalizeWhitespace(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

function assertAllowedFields(
  row: Record<string, unknown>,
  allowedFields: readonly string[],
  requiredFields: readonly string[],
  location: string,
): void {
  const actualFields = Object.keys(row);
  const unsupported = actualFields.filter(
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

function assertMaximumLength(
  location: string,
  field: string,
  value: string,
  maxLength: number,
): void {
  if (value.length > maxLength) {
    throw new Error(
      `${location}.${field} exceeds the canonical ${maxLength}-character limit`,
    );
  }
}

function parseCode(
  value: unknown,
  location: string,
  field: string,
  maxLength: number,
): string {
  if (typeof value !== 'string') {
    throw new Error(`${location}.${field} must be a string`);
  }
  const code = value.trim();
  if (!code) {
    throw new Error(`${location}.${field} must not be empty`);
  }
  assertMaximumLength(location, field, code, maxLength);
  if (!/^[A-Za-z][A-Za-z0-9_-]*$/.test(code)) {
    throw new Error(`${location}.${field} must be a stable ASCII code`);
  }
  return code;
}

function parseSlug(value: unknown, location: string): string {
  if (typeof value !== 'string') {
    throw new Error(`${location}.slug must be a string`);
  }
  const slug = value.trim();
  if (!slug) {
    throw new Error(`${location}.slug must not be empty`);
  }
  assertMaximumLength(
    location,
    'slug',
    slug,
    MEASUREMENT_CATALOG_SEED_FIELD_LIMITS.slug,
  );
  if (!/^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/.test(slug)) {
    throw new Error(`${location}.slug must be a stable lower-case slug`);
  }
  return slug;
}

function parseRequiredText(
  value: unknown,
  location: string,
  field: string,
  maxLength?: number,
): string {
  if (typeof value !== 'string') {
    throw new Error(`${location}.${field} must be a string`);
  }
  const normalized = normalizeWhitespace(value);
  if (!normalized) {
    throw new Error(`${location}.${field} must not be empty`);
  }
  if (maxLength !== undefined) {
    assertMaximumLength(location, field, normalized, maxLength);
  }
  return normalized;
}

function parseOptionalText(
  row: Record<string, unknown>,
  field: string,
  location: string,
): string | null {
  if (
    !Object.prototype.hasOwnProperty.call(row, field) ||
    row[field] === null
  ) {
    return null;
  }
  if (typeof row[field] !== 'string') {
    throw new Error(`${location}.${field} must be a string or null`);
  }
  return normalizeWhitespace(row[field]) || null;
}

function parseOptionalBoolean(
  row: Record<string, unknown>,
  field: string,
  defaultValue: boolean,
  location: string,
): boolean {
  if (!Object.prototype.hasOwnProperty.call(row, field)) {
    return defaultValue;
  }
  if (typeof row[field] !== 'boolean') {
    throw new Error(`${location}.${field} must be a boolean`);
  }
  return row[field];
}

function parseConversionMeta(
  value: unknown,
  location: string,
): MeasurementCatalogConversionMeta | null {
  if (value === null || value === undefined) return null;
  if (!isRecord(value)) {
    throw new Error(`${location}.conversion_meta must be an object or null`);
  }

  assertAllowedFields(
    value,
    CONVERSION_FIELDS,
    CONVERSION_FIELDS,
    `${location}.conversion_meta`,
  );

  const baseUnitCode = parseCode(
    value.base_unit_code,
    `${location}.conversion_meta`,
    'base_unit_code',
    MEASUREMENT_CATALOG_SEED_FIELD_LIMITS.unit_code,
  );
  const multiplyFactor = value.multiply_factor;
  if (
    typeof multiplyFactor !== 'number' ||
    !Number.isFinite(multiplyFactor) ||
    multiplyFactor <= 0
  ) {
    throw new Error(
      `${location}.conversion_meta.multiply_factor must be a positive finite number`,
    );
  }
  const addOffset = value.add_offset;
  if (typeof addOffset !== 'number' || !Number.isFinite(addOffset)) {
    throw new Error(
      `${location}.conversion_meta.add_offset must be a finite number`,
    );
  }

  return {
    base_unit_code: baseUnitCode,
    multiply_factor: multiplyFactor,
    add_offset: addOffset,
  };
}

function parseUnit(value: unknown, index: number): ParsedUnit {
  const location = `measurement catalog unit row ${index + 1}`;
  if (!isRecord(value)) {
    throw new Error(`${location} must be an object`);
  }
  assertAllowedFields(value, UNIT_FIELDS, UNIT_REQUIRED_FIELDS, location);

  return {
    code: parseCode(
      value.code,
      location,
      'code',
      MEASUREMENT_CATALOG_SEED_FIELD_LIMITS.unit_code,
    ),
    name: parseRequiredText(
      value.name,
      location,
      'name',
      MEASUREMENT_CATALOG_SEED_FIELD_LIMITS.unit_name,
    ),
    symbol: parseRequiredText(
      value.symbol,
      location,
      'symbol',
      MEASUREMENT_CATALOG_SEED_FIELD_LIMITS.unit_symbol,
    ),
    conversion_meta: parseConversionMeta(value.conversion_meta, location),
  };
}

function canonicalConversion(
  unit: ParsedUnit,
): MeasurementCatalogConversionMeta {
  return (
    unit.conversion_meta ?? {
      base_unit_code: unit.code,
      multiply_factor: 1,
      add_offset: 0,
    }
  );
}

function validateConversionGraph(units: ParsedUnit[]): Map<string, ParsedUnit> {
  const byCode = new Map<string, ParsedUnit>();
  for (const unit of units) {
    if (byCode.has(unit.code)) {
      throw new Error(
        `measurement catalog source contains duplicate measurement unit code ${unit.code}`,
      );
    }
    byCode.set(unit.code, unit);
  }

  for (const unit of units) {
    const conversion = canonicalConversion(unit);
    const baseUnit = byCode.get(conversion.base_unit_code);
    if (!baseUnit) {
      throw new Error(
        `measurement unit ${unit.code} references unknown base_unit_code ${conversion.base_unit_code}`,
      );
    }

    if (conversion.base_unit_code === unit.code) {
      if (conversion.multiply_factor !== 1 || conversion.add_offset !== 0) {
        throw new Error(
          `self-base unit ${unit.code} must use the identity conversion`,
        );
      }
      continue;
    }

    if (canonicalConversion(baseUnit).base_unit_code !== baseUnit.code) {
      throw new Error(
        `measurement unit ${unit.code} uses a conversion chain; multi-hop conversions are not supported by the backend converter`,
      );
    }
  }

  return byCode;
}

function parseAllowedUnitCodes(value: unknown, location: string): string[] {
  if (!Array.isArray(value)) {
    throw new Error(`${location}.allowed_unit_codes must be an array`);
  }
  if (value.length === 0) {
    throw new Error(`${location}.allowed_unit_codes must not be empty`);
  }

  const codes = value.map((code, index) =>
    parseCode(
      code,
      `${location}.allowed_unit_codes[${index}]`,
      'code',
      MEASUREMENT_CATALOG_SEED_FIELD_LIMITS.allowed_unit_code,
    ),
  );
  if (new Set(codes).size !== codes.length) {
    throw new Error(`${location}.allowed_unit_codes contains duplicate codes`);
  }
  return codes;
}

function parseSearchKeywords(
  row: Record<string, unknown>,
  location: string,
): string[] | null {
  if (
    !Object.prototype.hasOwnProperty.call(row, 'search_keywords') ||
    row.search_keywords === null
  ) {
    return null;
  }
  if (!Array.isArray(row.search_keywords)) {
    throw new Error(`${location}.search_keywords must be an array or null`);
  }

  const keywords = row.search_keywords.map((keyword, index) =>
    parseRequiredText(
      keyword,
      `${location}.search_keywords[${index}]`,
      'keyword',
    ),
  );
  if (new Set(keywords).size !== keywords.length) {
    throw new Error(`${location}.search_keywords contains duplicate keywords`);
  }
  return keywords.length > 0 ? keywords : null;
}

function isBloodPressureSlug(slug: string): boolean {
  return (
    slug === 'bp' ||
    slug.includes('blood_pressure') ||
    slug.includes('blood-pressure')
  );
}

function parseDefinition(
  value: unknown,
  index: number,
  unitsByCode: Map<string, ParsedUnit>,
): ParsedDefinition {
  const location = `measurement catalog Definition row ${index + 1}`;
  if (!isRecord(value)) {
    throw new Error(`${location} must be an object`);
  }
  assertAllowedFields(
    value,
    DEFINITION_FIELDS,
    DEFINITION_REQUIRED_FIELDS,
    location,
  );

  const slug = parseSlug(value.slug, location);
  const categoryValue = parseRequiredText(value.category, location, 'category');
  if (!SUPPORTED_CATEGORIES.has(categoryValue)) {
    throw new Error(`${location} has unsupported category ${categoryValue}`);
  }
  const valueTypeValue = parseRequiredText(
    value.value_type,
    location,
    'value_type',
  );
  if (!SUPPORTED_VALUE_TYPES.has(valueTypeValue)) {
    throw new Error(`${location} has unsupported value_type ${valueTypeValue}`);
  }
  const category = categoryValue as MeasurementCategory;
  const valueType = valueTypeValue as MeasurementValueType;

  if (
    valueType === MeasurementValueType.COMPOUND &&
    !isBloodPressureSlug(slug)
  ) {
    throw new Error(
      `${location}: only blood-pressure compound definitions are supported by the current app`,
    );
  }

  const defaultUnitCode = parseCode(
    value.default_unit_code,
    location,
    'default_unit_code',
    MEASUREMENT_CATALOG_SEED_FIELD_LIMITS.default_unit_code,
  );
  const allowedUnitCodes = parseAllowedUnitCodes(
    value.allowed_unit_codes,
    location,
  );

  for (const code of [defaultUnitCode, ...allowedUnitCodes]) {
    if (!unitsByCode.has(code)) {
      throw new Error(`${location} references unknown unit code ${code}`);
    }
  }
  if (!allowedUnitCodes.includes(defaultUnitCode)) {
    throw new Error(
      `${location}.allowed_unit_codes does not include default_unit_code ${defaultUnitCode}`,
    );
  }

  const defaultBase = canonicalConversion(
    unitsByCode.get(defaultUnitCode) as ParsedUnit,
  ).base_unit_code;
  for (const code of allowedUnitCodes) {
    const allowedBase = canonicalConversion(
      unitsByCode.get(code) as ParsedUnit,
    ).base_unit_code;
    if (allowedBase !== defaultBase) {
      throw new Error(
        `${location} unit ${code} is not convertible to default_unit_code ${defaultUnitCode}`,
      );
    }
  }

  return {
    slug,
    display_name: parseRequiredText(
      value.display_name,
      location,
      'display_name',
      MEASUREMENT_CATALOG_SEED_FIELD_LIMITS.display_name,
    ),
    description: parseOptionalText(value, 'description', location),
    category,
    value_type: valueType,
    default_unit_code: defaultUnitCode,
    allowed_unit_codes: allowedUnitCodes,
    supports_goal: parseOptionalBoolean(
      value,
      'supports_goal',
      false,
      location,
    ),
    supports_reminder: parseOptionalBoolean(
      value,
      'supports_reminder',
      true,
      location,
    ),
    supports_notes: parseOptionalBoolean(
      value,
      'supports_notes',
      true,
      location,
    ),
    is_popular: parseOptionalBoolean(value, 'is_popular', false, location),
    is_active: parseOptionalBoolean(value, 'is_active', true, location),
    search_keywords: parseSearchKeywords(value, location),
  };
}

function uuidV5(name: string): string {
  const namespaceBytes = Buffer.from(
    UUID_V5_DNS_NAMESPACE.replace(/-/g, ''),
    'hex',
  );
  const digest = createHash('sha1')
    .update(namespaceBytes)
    .update(Buffer.from(name, 'utf8'))
    .digest();

  const bytes = Buffer.from(digest.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x50; // version 5
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant

  const hex = bytes.toString('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ].join('-');
}

export function measurementUnitSeedId(code: string): string {
  return uuidV5(`${UNIT_SEED_ID_NAME_PREFIX}${code}`);
}

export function measurementDefinitionSeedId(slug: string): string {
  return uuidV5(`${DEFINITION_SEED_ID_NAME_PREFIX}${slug}`);
}

function cloneConversionMeta(
  meta: MeasurementCatalogConversionMeta | null | undefined,
): MeasurementCatalogConversionMeta | null {
  return meta ? { ...meta } : null;
}

export function buildMeasurementCatalogSeedData(
  source: unknown,
): MeasurementCatalogSeedData {
  if (!isRecord(source)) {
    throw new Error(
      'measurement catalog source must be an object with exactly these fields: measurement_units, measurements',
    );
  }
  assertAllowedFields(
    source,
    ROOT_FIELDS,
    ROOT_FIELDS,
    'measurement catalog source',
  );

  if (!Array.isArray(source.measurement_units)) {
    throw new Error(
      'measurement catalog source.measurement_units must be an array',
    );
  }
  if (!Array.isArray(source.measurements)) {
    throw new Error('measurement catalog source.measurements must be an array');
  }
  if (source.measurement_units.length === 0) {
    throw new Error(
      'measurement catalog source.measurement_units must not be empty',
    );
  }
  if (source.measurements.length === 0) {
    throw new Error(
      'measurement catalog source.measurements must not be empty',
    );
  }

  const parsedUnits = source.measurement_units.map((unit, index) =>
    parseUnit(unit, index),
  );
  const unitsByCode = validateConversionGraph(parsedUnits);
  const parsedDefinitions = source.measurements.map((item, index) =>
    parseDefinition(item, index, unitsByCode),
  );

  const seenSlugs = new Set<string>();
  for (const item of parsedDefinitions) {
    if (seenSlugs.has(item.slug)) {
      throw new Error(
        `measurement catalog source contains duplicate measurement definition slug ${item.slug}`,
      );
    }
    seenSlugs.add(item.slug);
  }

  const units = [...parsedUnits]
    .sort((left, right) => (left.code < right.code ? -1 : 1))
    .map((unit): MeasurementUnitSeedEntry => ({
      id: measurementUnitSeedId(unit.code),
      code: unit.code,
      name: unit.name,
      symbol: unit.symbol,
      conversion_meta: cloneConversionMeta(unit.conversion_meta),
    }));

  const definitions = [...parsedDefinitions]
    .sort((left, right) => (left.slug < right.slug ? -1 : 1))
    .map((item): MeasurementDefinitionSeedEntry => ({
      id: measurementDefinitionSeedId(item.slug),
      slug: item.slug,
      display_name: item.display_name,
      description: item.description,
      category: item.category,
      value_type: item.value_type,
      default_unit_code: item.default_unit_code,
      allowed_unit_codes: [...item.allowed_unit_codes],
      supports_goal: item.supports_goal,
      supports_reminder: item.supports_reminder,
      supports_notes: item.supports_notes,
      is_popular: item.is_popular,
      is_active: item.is_active,
      search_keywords: item.search_keywords ? [...item.search_keywords] : null,
    }));

  const categoryCounts: Partial<Record<MeasurementCategory, number>> = {};
  const valueTypeCounts: Partial<Record<MeasurementValueType, number>> = {};
  for (const item of definitions) {
    categoryCounts[item.category] = (categoryCounts[item.category] ?? 0) + 1;
    valueTypeCounts[item.value_type] =
      (valueTypeCounts[item.value_type] ?? 0) + 1;
  }

  return {
    units,
    definitions,
    stats: {
      sourceUnits: parsedUnits.length,
      canonicalUnits: units.length,
      sourceDefinitions: parsedDefinitions.length,
      canonicalDefinitions: definitions.length,
      conversionBaseCount: parsedUnits.filter(
        (unit) => canonicalConversion(unit).base_unit_code === unit.code,
      ).length,
      categoryCounts,
      valueTypeCounts,
      popularDefinitions: definitions.filter((item) => item.is_popular).length,
      goalDefinitions: definitions.filter((item) => item.supports_goal).length,
      reminderDefinitions: definitions.filter((item) => item.supports_reminder)
        .length,
      maximumLengths: {
        unit_code: Math.max(0, ...units.map((unit) => unit.code.length)),
        unit_name: Math.max(0, ...units.map((unit) => unit.name.length)),
        unit_symbol: Math.max(0, ...units.map((unit) => unit.symbol.length)),
        slug: Math.max(0, ...definitions.map((item) => item.slug.length)),
        display_name: Math.max(
          0,
          ...definitions.map((item) => item.display_name.length),
        ),
        description: Math.max(
          0,
          ...definitions.map((item) => item.description?.length ?? 0),
        ),
        default_unit_code: Math.max(
          0,
          ...definitions.map((item) => item.default_unit_code.length),
        ),
        allowed_unit_code: Math.max(
          0,
          ...definitions.flatMap((item) =>
            item.allowed_unit_codes.map((code) => code.length),
          ),
        ),
        search_keyword: Math.max(
          0,
          ...definitions.flatMap((item) =>
            (item.search_keywords ?? []).map((keyword) => keyword.length),
          ),
        ),
      },
    },
  };
}

export interface MeasurementCatalogSeedTableResult {
  checked: number;
  inserted: number;
  updated: number;
  unchanged: number;
  skippedExistingNaturalKey: number;
  conflicts: number;
}

export interface MeasurementCatalogSeedApplyResult {
  units: MeasurementCatalogSeedTableResult;
  definitions: MeasurementCatalogSeedTableResult;
}

export interface MeasurementCatalogSeedRepositories {
  units: Pick<Repository<MeasurementUnit>, 'find' | 'save'>;
  definitions: Pick<Repository<MeasurementDefinition>, 'find' | 'save'>;
}

interface SeedRowSpec<TEntry, TEntity extends { id: string }> {
  label: string;
  naturalKey(entry: TEntry): string;
  entityNaturalKey(row: TEntity): string;
  expectedId(entry: TEntry): string;
  select: FindOptionsSelect<TEntity>;
  where(entries: TEntry[]): FindOptionsWhere<TEntity>[];
  differs(row: TEntity, entry: TEntry): boolean;
  assign(row: TEntity, entry: TEntry): void;
  create(entry: TEntry): TEntity;
}

function chunk<T>(values: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    result.push(values.slice(index, index + size));
  }
  return result;
}

function conversionMetaEquals(
  left: MeasurementUnitConversionMeta | null | undefined,
  right: MeasurementCatalogConversionMeta | null | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;

  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  const canonicalKeys = [...CONVERSION_FIELDS].sort();
  if (
    leftKeys.length !== canonicalKeys.length ||
    rightKeys.length !== canonicalKeys.length ||
    leftKeys.some((key, index) => key !== canonicalKeys[index]) ||
    rightKeys.some((key, index) => key !== canonicalKeys[index])
  ) {
    return false;
  }

  return (
    left.base_unit_code === right.base_unit_code &&
    left.multiply_factor === right.multiply_factor &&
    left.add_offset === right.add_offset
  );
}

function stringArrayEquals(
  left: string[] | null | undefined,
  right: string[] | null | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

const UNIT_SEED_SPEC: SeedRowSpec<MeasurementUnitSeedEntry, MeasurementUnit> = {
  label: 'measurement unit',
  naturalKey: (entry) => entry.code,
  entityNaturalKey: (row) => row.code,
  expectedId: (entry) => measurementUnitSeedId(entry.code),
  select: {
    id: true,
    code: true,
    name: true,
    symbol: true,
    conversion_meta: true,
  },
  where: (entries) => [
    { id: In(entries.map((entry) => entry.id)) },
    { code: In(entries.map((entry) => entry.code)) },
  ],
  differs: (row, entry) =>
    row.code !== entry.code ||
    row.name !== entry.name ||
    row.symbol !== entry.symbol ||
    !conversionMetaEquals(
      row.conversion_meta,
      cloneConversionMeta(entry.conversion_meta) ?? undefined,
    ),
  assign: (row, entry) => {
    row.code = entry.code;
    row.name = entry.name;
    row.symbol = entry.symbol;
    row.conversion_meta = cloneConversionMeta(entry.conversion_meta);
  },
  create: (entry) => ({
    ...entry,
    conversion_meta: cloneConversionMeta(entry.conversion_meta),
  }),
};

const DEFINITION_SEED_SPEC: SeedRowSpec<
  MeasurementDefinitionSeedEntry,
  MeasurementDefinition
> = {
  label: 'measurement definition',
  naturalKey: (entry) => entry.slug,
  entityNaturalKey: (row) => row.slug,
  expectedId: (entry) => measurementDefinitionSeedId(entry.slug),
  select: {
    id: true,
    slug: true,
    display_name: true,
    description: true,
    category: true,
    value_type: true,
    default_unit_code: true,
    allowed_unit_codes: true,
    supports_goal: true,
    supports_reminder: true,
    supports_notes: true,
    is_popular: true,
    is_active: true,
    search_keywords: true,
    created_at: true,
    updated_at: true,
  },
  where: (entries) => [
    { id: In(entries.map((entry) => entry.id)) },
    { slug: In(entries.map((entry) => entry.slug)) },
  ],
  differs: (row, entry) =>
    row.slug !== entry.slug ||
    row.display_name !== entry.display_name ||
    (row.description ?? null) !== entry.description ||
    row.category !== entry.category ||
    row.value_type !== entry.value_type ||
    row.default_unit_code !== entry.default_unit_code ||
    !stringArrayEquals(row.allowed_unit_codes, entry.allowed_unit_codes) ||
    row.supports_goal !== entry.supports_goal ||
    row.supports_reminder !== entry.supports_reminder ||
    row.supports_notes !== entry.supports_notes ||
    row.is_popular !== entry.is_popular ||
    row.is_active !== entry.is_active ||
    !stringArrayEquals(row.search_keywords, entry.search_keywords),
  assign: (row, entry) => {
    row.slug = entry.slug;
    row.display_name = entry.display_name;
    row.description = entry.description;
    row.category = entry.category;
    row.value_type = entry.value_type;
    row.default_unit_code = entry.default_unit_code;
    row.allowed_unit_codes = [...entry.allowed_unit_codes];
    row.supports_goal = entry.supports_goal;
    row.supports_reminder = entry.supports_reminder;
    row.supports_notes = entry.supports_notes;
    row.is_popular = entry.is_popular;
    row.is_active = entry.is_active;
    row.search_keywords = entry.search_keywords
      ? [...entry.search_keywords]
      : null;
  },
  create: (entry) =>
    ({
      ...entry,
      allowed_unit_codes: [...entry.allowed_unit_codes],
      search_keywords: entry.search_keywords
        ? [...entry.search_keywords]
        : null,
    }) as MeasurementDefinition,
};

async function applySeedRows<
  TEntry extends { id: string },
  TEntity extends { id: string },
>(
  repository: Pick<Repository<TEntity>, 'find' | 'save'>,
  entries: TEntry[],
  spec: SeedRowSpec<TEntry, TEntity>,
  options: { dryRun: boolean; chunkSize: number },
): Promise<MeasurementCatalogSeedTableResult> {
  const entryIds = new Set<string>();
  const entryNaturalKeys = new Set<string>();
  for (const entry of entries) {
    const naturalKey = spec.naturalKey(entry);
    if (entry.id !== spec.expectedId(entry)) {
      throw new Error(
        `${spec.label} seed entry ${naturalKey} does not carry its deterministic seed UUID`,
      );
    }
    if (entryIds.has(entry.id) || entryNaturalKeys.has(naturalKey)) {
      throw new Error(
        `${spec.label} seed entries contain a duplicate natural key or seed UUID`,
      );
    }
    entryIds.add(entry.id);
    entryNaturalKeys.add(naturalKey);
  }

  const existingById = new Map<string, TEntity>();
  for (const batch of chunk(entries, options.chunkSize)) {
    const rows = await repository.find({
      select: spec.select,
      where: spec.where(batch),
    });
    for (const row of rows) {
      existingById.set(row.id, row);
    }
  }

  const byNaturalKey = new Map<string, TEntity[]>();
  for (const row of existingById.values()) {
    const naturalKey = spec.entityNaturalKey(row);
    const rows = byNaturalKey.get(naturalKey) ?? [];
    rows.push(row);
    byNaturalKey.set(naturalKey, rows);
  }

  const inserts: TEntity[] = [];
  const updates: TEntity[] = [];
  const result: MeasurementCatalogSeedTableResult = {
    checked: entries.length,
    inserted: 0,
    updated: 0,
    unchanged: 0,
    skippedExistingNaturalKey: 0,
    conflicts: 0,
  };

  for (const entry of entries) {
    const naturalKey = spec.naturalKey(entry);
    const sameId = existingById.get(entry.id);
    const sameNaturalKey = byNaturalKey.get(naturalKey) ?? [];

    if (sameId) {
      if (
        spec.entityNaturalKey(sameId) !== naturalKey ||
        sameNaturalKey.some((row) => row.id !== sameId.id)
      ) {
        result.conflicts += 1;
        continue;
      }

      if (!spec.differs(sameId, entry)) {
        result.unchanged += 1;
        continue;
      }

      if (!options.dryRun) {
        spec.assign(sameId, entry);
      }
      updates.push(sameId);
      result.updated += 1;
      continue;
    }

    if (sameNaturalKey.length > 1) {
      result.conflicts += 1;
      continue;
    }

    if (sameNaturalKey.length === 1) {
      result.skippedExistingNaturalKey += 1;
      continue;
    }

    inserts.push(spec.create(entry));
    result.inserted += 1;
  }

  if (!options.dryRun) {
    for (const batch of chunk([...inserts, ...updates], options.chunkSize)) {
      await repository.save(batch);
    }
  }

  return result;
}

/**
 * Applies units before definitions and never deletes catalog rows.
 *
 * Both tables are preflighted in dry-run mode first. If any deterministic
 * seed UUID is attached to another natural key, or a natural key is otherwise
 * ambiguous, the combined result reports the conflict and no table is
 * written. The CLI additionally wraps the operation in a transaction with an
 * advisory lock. Manually-created rows occupying a seed code/slug are
 * preserved and reported as skipped.
 */
export async function applyMeasurementCatalogSeed(
  repositories: MeasurementCatalogSeedRepositories,
  entries: MeasurementCatalogSeedEntries,
  options: { dryRun?: boolean; chunkSize?: number } = {},
): Promise<MeasurementCatalogSeedApplyResult> {
  const chunkSize = options.chunkSize ?? 500;
  if (!Number.isInteger(chunkSize) || chunkSize < 1) {
    throw new Error(
      'measurement catalog seed chunkSize must be a positive integer',
    );
  }

  const plannedUnits = await applySeedRows(
    repositories.units,
    entries.units,
    UNIT_SEED_SPEC,
    { dryRun: true, chunkSize },
  );
  const plannedDefinitions = await applySeedRows(
    repositories.definitions,
    entries.definitions,
    DEFINITION_SEED_SPEC,
    { dryRun: true, chunkSize },
  );

  if (
    options.dryRun ||
    plannedUnits.conflicts > 0 ||
    plannedDefinitions.conflicts > 0
  ) {
    return { units: plannedUnits, definitions: plannedDefinitions };
  }

  const units = await applySeedRows(
    repositories.units,
    entries.units,
    UNIT_SEED_SPEC,
    { dryRun: false, chunkSize },
  );
  const definitions = await applySeedRows(
    repositories.definitions,
    entries.definitions,
    DEFINITION_SEED_SPEC,
    { dryRun: false, chunkSize },
  );

  return { units, definitions };
}
