import { createHash } from 'crypto';
import { In, type Repository } from 'typeorm';

import { ActivityTemplate } from '../../../entities/activity/activity-template.entity';
import { ActivityMetricType } from '../enums/activity-metric-type.enum';

/**
 * Activity catalog seed transformation and idempotent application.
 *
 * The canonical backend identity is ActivityTemplate.key: it is unique in
 * PostgreSQL and is the stable machine-readable slug supplied by the reviewed
 * source. Seeded rows receive a deterministic UUIDv5 derived from that key,
 * so a later reviewed catalog can refresh the display fields of a seed-owned
 * row without changing the UUID already referenced by activity plans.
 *
 * The parser deliberately rejects unknown fields and unsupported metric/unit
 * combinations. ActivityTemplate has no icon, description, ordering, goal,
 * alias, or localization columns; silently dropping such source data would
 * make a future catalog revision look applied when it was not.
 */

export interface ActivityCatalogSourceRow {
  key: string;
  name: string;
  category: string;
  metric_type: string;
  default_unit: string | null;
}

export interface ActivityCatalogSeedEntry {
  id: string;
  key: string;
  name: string;
  category: string;
  metric_type: ActivityMetricType;
  default_unit: string | null;
  is_system: boolean;
}

export interface ActivityCatalogSeedStats {
  sourceRows: number;
  canonicalEntries: number;
  categoryCount: number;
  metricCounts: Partial<Record<ActivityMetricType, number>>;
  maximumLengths: {
    key: number;
    name: number;
    category: number;
    default_unit: number;
  };
}

export interface ActivityCatalogSeedData {
  entries: ActivityCatalogSeedEntry[];
  stats: ActivityCatalogSeedStats;
}

export const ACTIVITY_CATALOG_SEED_FIELD_LIMITS = {
  key: 100,
  name: 150,
  category: 100,
  default_unit: 50,
} as const;

const SOURCE_FIELDS = [
  'key',
  'name',
  'category',
  'metric_type',
  'default_unit',
] as const;

const SUPPORTED_METRIC_TYPES = new Set<string>(
  Object.values(ActivityMetricType),
);

/**
 * The duration units understood by the existing Progress daily chart.
 * Arbitrary duration units are rejected at seed time instead of being summed
 * as minutes by mistake later.
 */
const SUPPORTED_DURATION_UNITS = new Set([
  'دقیقه',
  'min',
  'mins',
  'minute',
  'minutes',
  'ساعت',
  'h',
  'hr',
  'hrs',
  'hour',
  'hours',
  'ثانیه',
  's',
  'sec',
  'secs',
  'second',
  'seconds',
]);

// Standard DNS namespace UUID. The name below is namespaced again with the
// YARA catalog domain/version before hashing.
const UUID_V5_DNS_NAMESPACE = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
const SEED_ID_NAME_PREFIX = 'YARA.local/activity-catalog/v1/';

function normalizeWhitespace(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

function hasExactlyFields(
  actualFields: string[],
  expectedFields: readonly string[],
): boolean {
  const actual = [...actualFields].sort();
  const expected = [...expectedFields].sort();
  return (
    actual.length === expected.length &&
    actual.every((field, index) => field === expected[index])
  );
}

function parseRequiredString(
  row: Record<string, unknown>,
  field: 'key' | 'name' | 'category' | 'metric_type',
  location: string,
): string {
  const value = row[field];
  if (typeof value !== 'string') {
    throw new Error(`${location}.${field} must be a string`);
  }

  const normalized = normalizeWhitespace(value);
  if (!normalized) {
    throw new Error(`${location}.${field} must not be empty`);
  }
  return normalized;
}

function assertMaximumLength(
  location: string,
  field: string,
  value: string | null,
  maxLength: number,
): void {
  if (value !== null && value.length > maxLength) {
    throw new Error(
      `${location}.${field} exceeds the canonical ${maxLength}-character limit`,
    );
  }
}

function parseSourceRow(
  value: unknown,
  index: number,
): ActivityCatalogSourceRow {
  const location = `activity catalog source row ${index + 1}`;

  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${location} must be an object`);
  }

  const row = value as Record<string, unknown>;
  if (!hasExactlyFields(Object.keys(row), SOURCE_FIELDS)) {
    throw new Error(
      `${location} must contain exactly these fields: ${SOURCE_FIELDS.join(', ')}`,
    );
  }

  const key = parseRequiredString(row, 'key', location);
  const name = parseRequiredString(row, 'name', location);
  const category = parseRequiredString(row, 'category', location);
  const metricTypeValue = parseRequiredString(row, 'metric_type', location);

  const rawDefaultUnit = row.default_unit;
  if (rawDefaultUnit !== null && typeof rawDefaultUnit !== 'string') {
    throw new Error(`${location}.default_unit must be a string or null`);
  }
  const defaultUnit =
    rawDefaultUnit === null ? null : normalizeWhitespace(rawDefaultUnit);

  assertMaximumLength(
    location,
    'key',
    key,
    ACTIVITY_CATALOG_SEED_FIELD_LIMITS.key,
  );
  assertMaximumLength(
    location,
    'name',
    name,
    ACTIVITY_CATALOG_SEED_FIELD_LIMITS.name,
  );
  assertMaximumLength(
    location,
    'category',
    category,
    ACTIVITY_CATALOG_SEED_FIELD_LIMITS.category,
  );
  assertMaximumLength(
    location,
    'default_unit',
    defaultUnit,
    ACTIVITY_CATALOG_SEED_FIELD_LIMITS.default_unit,
  );

  if (!/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/.test(key)) {
    throw new Error(`${location}.key must be a stable lower snake_case key`);
  }

  if (!SUPPORTED_METRIC_TYPES.has(metricTypeValue)) {
    throw new Error(
      `${location}.metric_type has unsupported metric_type ${metricTypeValue}`,
    );
  }
  const metricType = metricTypeValue as ActivityMetricType;

  if (metricType === ActivityMetricType.COMPLETION && defaultUnit !== null) {
    throw new Error(
      `${location} completion activities must use default_unit: null`,
    );
  }

  if (metricType !== ActivityMetricType.COMPLETION && !defaultUnit) {
    throw new Error(
      `${location} metric_type ${metricType} requires a non-empty default_unit`,
    );
  }

  if (
    metricType === ActivityMetricType.DURATION &&
    !SUPPORTED_DURATION_UNITS.has((defaultUnit ?? '').toLowerCase())
  ) {
    throw new Error(
      `${location} has unsupported duration default_unit ${defaultUnit}`,
    );
  }

  return {
    key,
    name,
    category,
    metric_type: metricType,
    default_unit: defaultUnit,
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

export function activityCatalogSeedId(key: string): string {
  return uuidV5(`${SEED_ID_NAME_PREFIX}${key}`);
}

export function buildActivityCatalogSeedData(
  source: unknown,
): ActivityCatalogSeedData {
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    throw new Error(
      'activity catalog source must be an object with exactly one field: activities',
    );
  }

  const root = source as Record<string, unknown>;
  if (!hasExactlyFields(Object.keys(root), ['activities'])) {
    throw new Error(
      'activity catalog source must contain exactly one field: activities',
    );
  }

  if (!Array.isArray(root.activities)) {
    throw new Error('activity catalog source.activities must be an array');
  }
  if (root.activities.length === 0) {
    throw new Error('activity catalog source.activities must not be empty');
  }

  const parsedRows = root.activities.map((row, index) =>
    parseSourceRow(row, index),
  );

  const seenKeys = new Set<string>();
  for (const row of parsedRows) {
    if (seenKeys.has(row.key)) {
      throw new Error(
        `activity catalog source contains duplicate activity key ${row.key}`,
      );
    }
    seenKeys.add(row.key);
  }

  const entries = [...parsedRows]
    .sort((left, right) => (left.key < right.key ? -1 : 1))
    .map((row): ActivityCatalogSeedEntry => ({
      id: activityCatalogSeedId(row.key),
      key: row.key,
      name: row.name,
      category: row.category,
      metric_type: row.metric_type as ActivityMetricType,
      default_unit: row.default_unit,
      is_system: true,
    }));

  const metricCounts: Partial<Record<ActivityMetricType, number>> = {};
  for (const entry of entries) {
    metricCounts[entry.metric_type] =
      (metricCounts[entry.metric_type] ?? 0) + 1;
  }

  return {
    entries,
    stats: {
      sourceRows: parsedRows.length,
      canonicalEntries: entries.length,
      categoryCount: new Set(entries.map((entry) => entry.category)).size,
      metricCounts,
      maximumLengths: {
        key: Math.max(0, ...entries.map((entry) => entry.key.length)),
        name: Math.max(0, ...entries.map((entry) => entry.name.length)),
        category: Math.max(0, ...entries.map((entry) => entry.category.length)),
        default_unit: Math.max(
          0,
          ...entries.map((entry) => entry.default_unit?.length ?? 0),
        ),
      },
    },
  };
}

export interface ActivityCatalogSeedApplyResult {
  checked: number;
  inserted: number;
  updated: number;
  unchanged: number;
  skippedExistingKey: number;
  conflicts: number;
}

type ActivityCatalogSeedRepository = Pick<
  Repository<ActivityTemplate>,
  'find' | 'save'
>;

function chunk<T>(values: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    result.push(values.slice(index, index + size));
  }
  return result;
}

/**
 * Applies canonical entries without deleting catalog rows or replacing a
 * manually-created row that already occupies a seed key.
 *
 * A row carrying the deterministic seed UUID is the seed-owned row and may be
 * refreshed by a later reviewed source. If that UUID is attached to another
 * key, or another row also occupies the same key in a test/legacy dataset,
 * the seed reports a conflict and does not guess which row existing plans
 * may already reference.
 */
export async function applyActivityCatalogSeed(
  repository: ActivityCatalogSeedRepository,
  entries: ActivityCatalogSeedEntry[],
  options: { dryRun?: boolean; chunkSize?: number } = {},
): Promise<ActivityCatalogSeedApplyResult> {
  const chunkSize = options.chunkSize ?? 500;
  if (!Number.isInteger(chunkSize) || chunkSize < 1) {
    throw new Error(
      'activity catalog seed chunkSize must be a positive integer',
    );
  }

  const entryIds = new Set<string>();
  const entryKeys = new Set<string>();
  for (const entry of entries) {
    if (entry.id !== activityCatalogSeedId(entry.key)) {
      throw new Error(
        `activity catalog seed entry ${entry.key} does not carry its deterministic seed UUID`,
      );
    }
    if (entryIds.has(entry.id) || entryKeys.has(entry.key)) {
      throw new Error(
        'activity catalog seed entries contain a duplicate key or seed UUID',
      );
    }
    entryIds.add(entry.id);
    entryKeys.add(entry.key);
  }

  const existingById = new Map<string, ActivityTemplate>();
  for (const batch of chunk(entries, chunkSize)) {
    const rows = await repository.find({
      select: {
        id: true,
        key: true,
        name: true,
        category: true,
        metric_type: true,
        default_unit: true,
        is_system: true,
      },
      where: [
        { id: In(batch.map((entry) => entry.id)) },
        { key: In(batch.map((entry) => entry.key)) },
      ],
    });
    for (const row of rows) {
      existingById.set(row.id, row);
    }
  }

  const existing = [...existingById.values()];
  const byKey = new Map<string, ActivityTemplate[]>();
  for (const row of existing) {
    const rows = byKey.get(row.key) ?? [];
    rows.push(row);
    byKey.set(row.key, rows);
  }

  const inserts: ActivityTemplate[] = [];
  const updates: ActivityTemplate[] = [];
  const result: ActivityCatalogSeedApplyResult = {
    checked: entries.length,
    inserted: 0,
    updated: 0,
    unchanged: 0,
    skippedExistingKey: 0,
    conflicts: 0,
  };

  for (const entry of entries) {
    const sameId = existingById.get(entry.id);
    const sameKey = byKey.get(entry.key) ?? [];

    if (sameId) {
      if (
        sameId.key !== entry.key ||
        sameKey.some((row) => row.id !== sameId.id)
      ) {
        result.conflicts += 1;
        continue;
      }

      const differs =
        sameId.name !== entry.name ||
        sameId.category !== entry.category ||
        sameId.metric_type !== entry.metric_type ||
        (sameId.default_unit ?? null) !== entry.default_unit ||
        sameId.is_system !== entry.is_system;

      if (!differs) {
        result.unchanged += 1;
        continue;
      }

      sameId.key = entry.key;
      sameId.name = entry.name;
      sameId.category = entry.category;
      sameId.metric_type = entry.metric_type;
      sameId.default_unit = entry.default_unit;
      sameId.is_system = entry.is_system;
      updates.push(sameId);
      result.updated += 1;
      continue;
    }

    if (sameKey.length > 1) {
      result.conflicts += 1;
      continue;
    }

    if (sameKey.length === 1) {
      result.skippedExistingKey += 1;
      continue;
    }

    inserts.push({ ...entry });
    result.inserted += 1;
  }

  if (!options.dryRun) {
    for (const batch of chunk([...inserts, ...updates], chunkSize)) {
      await repository.save(batch);
    }
  }

  return result;
}
