import { createHash } from 'crypto';
import type { Repository } from 'typeorm';

import { Medication } from '../../../entities/medication/medication.entity';

/**
 * Medication catalog seed transformation and idempotent application.
 *
 * The uploaded reference catalog uses source-specific numeric ids. Those ids
 * are not copied into `medication.medications`: the canonical backend model
 * has a UUID primary key and no external-id column. Seeded rows therefore get
 * a deterministic UUIDv5 derived from the same fields MedicationCatalogService
 * uses for duplicate detection:
 *
 *   LOWER(name), LOWER(brand_name), LOWER(dosage_form), LOWER(strength)
 *
 * `generic_name` is descriptive/searchable data; it is not part of the
 * backend duplicate rule. Source rows that differ only by their numeric id
 * (or, in one known source group, by generic-name spelling) consequently
 * collapse into one canonical catalog entry instead of becoming duplicate
 * search results that the create/update API itself would reject with 409.
 */

export interface MedicationCatalogSourceRow {
  medication_id: string;
  generic_name: string;
  name: string;
  strength: string;
  form: string;
}

export interface MedicationCatalogSeedEntry {
  medication_id: string;
  name: string;
  generic_name: string;
  brand_name: null;
  dosage_form: string;
  strength: string;
  warnings: string[];
  /** Source numeric ids represented by this canonical entry (not persisted). */
  source_medication_ids: string[];
}

export interface MedicationCatalogSeedStats {
  sourceRows: number;
  canonicalEntries: number;
  duplicateRowsMerged: number;
  duplicateGroups: number;
  genericVariantGroupsMerged: number;
  maximumLengths: {
    name: number;
    generic_name: number;
    dosage_form: number;
    strength: number;
  };
}

export interface MedicationCatalogSeedData {
  entries: MedicationCatalogSeedEntry[];
  stats: MedicationCatalogSeedStats;
}

export const MEDICATION_CATALOG_SEED_FIELD_LIMITS = {
  name: 255,
  generic_name: 255,
  dosage_form: 100,
  strength: 255,
} as const;

const SOURCE_FIELDS = [
  'medication_id',
  'generic_name',
  'name',
  'strength',
  'form',
] as const;

// Standard DNS namespace UUID. The name below is namespaced again with the
// YARA catalog domain/version before hashing.
const UUID_V5_DNS_NAMESPACE = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
const SEED_ID_NAME_PREFIX = 'YARA.local/medication-catalog/v1/';

interface ParsedSourceRow extends MedicationCatalogSourceRow {
  sourceIdSortKey: string;
}

interface CanonicalGroup {
  representative: ParsedSourceRow;
  sourceIds: ParsedSourceRow[];
  genericNames: Set<string>;
}

function normalizeWhitespace(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

function sourceIdSortKey(value: string): string {
  const withoutLeadingZeros = value.replace(/^0+/, '') || '0';
  // Length first makes this a numeric comparison for decimal strings of any
  // size, without depending on JavaScript's safe-integer range.
  return `${withoutLeadingZeros.length}:${withoutLeadingZeros}`;
}

function compareSourceRows(
  left: ParsedSourceRow,
  right: ParsedSourceRow,
): number {
  if (left.sourceIdSortKey < right.sourceIdSortKey) return -1;
  if (left.sourceIdSortKey > right.sourceIdSortKey) return 1;
  return 0;
}

function parseSourceRow(value: unknown, index: number): ParsedSourceRow {
  const location = `medication catalog source row ${index + 1}`;

  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${location} must be an object`);
  }

  const row = value as Record<string, unknown>;
  const actualFields = Object.keys(row).sort();
  const expectedFields = [...SOURCE_FIELDS].sort();
  if (
    actualFields.length !== expectedFields.length ||
    actualFields.some(
      (field, fieldIndex) => field !== expectedFields[fieldIndex],
    )
  ) {
    throw new Error(
      `${location} must contain exactly these fields: ${SOURCE_FIELDS.join(', ')}`,
    );
  }

  const parsed = {} as Record<(typeof SOURCE_FIELDS)[number], string>;
  for (const field of SOURCE_FIELDS) {
    const fieldValue = row[field];
    if (typeof fieldValue !== 'string') {
      throw new Error(`${location}.${field} must be a string`);
    }
    const normalized = normalizeWhitespace(fieldValue);
    if (!normalized) {
      throw new Error(`${location}.${field} must not be empty`);
    }
    parsed[field] = normalized;
  }

  if (!/^\d+$/.test(parsed.medication_id)) {
    throw new Error(`${location}.medication_id must be a numeric string`);
  }

  const lengthChecks = [
    ['name', parsed.name, MEDICATION_CATALOG_SEED_FIELD_LIMITS.name],
    [
      'generic_name',
      parsed.generic_name,
      MEDICATION_CATALOG_SEED_FIELD_LIMITS.generic_name,
    ],
    ['form', parsed.form, MEDICATION_CATALOG_SEED_FIELD_LIMITS.dosage_form],
    [
      'strength',
      parsed.strength,
      MEDICATION_CATALOG_SEED_FIELD_LIMITS.strength,
    ],
  ] as const;

  for (const [field, fieldValue, maxLength] of lengthChecks) {
    if (fieldValue.length > maxLength) {
      throw new Error(
        `${location}.${field} exceeds the canonical ${maxLength}-character limit`,
      );
    }
  }

  return {
    ...parsed,
    sourceIdSortKey: sourceIdSortKey(parsed.medication_id),
  };
}

/**
 * The duplicate key enforced by MedicationCatalogService for catalog writes.
 * Keeping it here prevents the seed from creating rows that the API itself
 * considers duplicates.
 */
export function medicationCatalogCanonicalKey(fields: {
  name?: string | null;
  brand_name?: string | null;
  dosage_form?: string | null;
  strength?: string | null;
}): string {
  return [
    fields.name ?? '',
    fields.brand_name ?? '',
    fields.dosage_form ?? '',
    fields.strength ?? '',
  ]
    .map((field) => normalizeWhitespace(field).toLowerCase())
    .join('\u0000');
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

export function medicationCatalogSeedId(canonicalKey: string): string {
  return uuidV5(`${SEED_ID_NAME_PREFIX}${canonicalKey}`);
}

export function buildMedicationCatalogSeedData(
  source: unknown,
): MedicationCatalogSeedData {
  if (!Array.isArray(source)) {
    throw new Error('medication catalog source must be a JSON array');
  }

  const parsedRows = source.map((row, index) => parseSourceRow(row, index));
  const seenSourceIds = new Set<string>();
  for (const row of parsedRows) {
    if (seenSourceIds.has(row.medication_id)) {
      throw new Error(
        `medication catalog source contains duplicate medication_id ${row.medication_id}`,
      );
    }
    seenSourceIds.add(row.medication_id);
  }

  const groups = new Map<string, CanonicalGroup>();
  for (const row of parsedRows) {
    const canonicalKey = medicationCatalogCanonicalKey({
      name: row.name,
      brand_name: null,
      dosage_form: row.form,
      strength: row.strength,
    });

    const group = groups.get(canonicalKey);
    if (!group) {
      groups.set(canonicalKey, {
        representative: row,
        sourceIds: [row],
        genericNames: new Set([row.generic_name]),
      });
      continue;
    }

    group.sourceIds.push(row);
    group.genericNames.add(row.generic_name);
    if (compareSourceRows(row, group.representative) < 0) {
      group.representative = row;
    }
  }

  const entries = [...groups.entries()]
    .sort(([leftKey], [rightKey]) => (leftKey < rightKey ? -1 : 1))
    .map(([canonicalKey, group]): MedicationCatalogSeedEntry => {
      const representative = group.representative;
      return {
        medication_id: medicationCatalogSeedId(canonicalKey),
        name: representative.name,
        generic_name: representative.generic_name,
        brand_name: null,
        dosage_form: representative.form,
        strength: representative.strength,
        warnings: [],
        source_medication_ids: [...group.sourceIds]
          .sort(compareSourceRows)
          .map((row) => row.medication_id),
      };
    });

  const duplicateGroups = [...groups.values()].filter(
    (group) => group.sourceIds.length > 1,
  );

  return {
    entries,
    stats: {
      sourceRows: parsedRows.length,
      canonicalEntries: entries.length,
      duplicateRowsMerged: parsedRows.length - entries.length,
      duplicateGroups: duplicateGroups.length,
      genericVariantGroupsMerged: [...groups.values()].filter(
        (group) => group.genericNames.size > 1,
      ).length,
      maximumLengths: {
        name: Math.max(0, ...entries.map((entry) => entry.name.length)),
        generic_name: Math.max(
          0,
          ...entries.map((entry) => entry.generic_name.length),
        ),
        dosage_form: Math.max(
          0,
          ...entries.map((entry) => entry.dosage_form.length),
        ),
        strength: Math.max(0, ...entries.map((entry) => entry.strength.length)),
      },
    },
  };
}

export interface MedicationCatalogSeedApplyResult {
  checked: number;
  inserted: number;
  updated: number;
  unchanged: number;
  skippedExistingCanonical: number;
  conflicts: number;
}

type MedicationCatalogSeedRepository = Pick<
  Repository<Medication>,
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
 * manually-created row that already occupies the same backend duplicate key.
 *
 * A row carrying the deterministic seed UUID is treated as the seed-owned
 * canonical row and is refreshed if a later reviewed source file changes its
 * catalog fields. If both that UUID and a second row occupy the same key, the
 * database already contains an ambiguous duplicate; the seed reports a
 * conflict and makes no guess about which row patients may already use.
 */
export async function applyMedicationCatalogSeed(
  repository: MedicationCatalogSeedRepository,
  entries: MedicationCatalogSeedEntry[],
  options: { dryRun?: boolean; chunkSize?: number } = {},
): Promise<MedicationCatalogSeedApplyResult> {
  const chunkSize = options.chunkSize ?? 500;
  if (!Number.isInteger(chunkSize) || chunkSize < 1) {
    throw new Error(
      'medication catalog seed chunkSize must be a positive integer',
    );
  }

  const entryIds = new Set<string>();
  const entryKeys = new Set<string>();
  for (const entry of entries) {
    const canonicalKey = medicationCatalogCanonicalKey(entry);
    if (entryIds.has(entry.medication_id) || entryKeys.has(canonicalKey)) {
      throw new Error(
        'medication catalog seed entries contain a duplicate canonical entry',
      );
    }
    entryIds.add(entry.medication_id);
    entryKeys.add(canonicalKey);
  }

  const existing = await repository.find({
    select: {
      medication_id: true,
      name: true,
      generic_name: true,
      brand_name: true,
      dosage_form: true,
      strength: true,
    },
  });

  const byId = new Map(existing.map((row) => [row.medication_id, row]));
  const byCanonicalKey = new Map<string, Medication[]>();
  for (const row of existing) {
    const canonicalKey = medicationCatalogCanonicalKey(row);
    const rows = byCanonicalKey.get(canonicalKey) ?? [];
    rows.push(row);
    byCanonicalKey.set(canonicalKey, rows);
  }

  const inserts: Medication[] = [];
  const updates: Medication[] = [];
  const result: MedicationCatalogSeedApplyResult = {
    checked: entries.length,
    inserted: 0,
    updated: 0,
    unchanged: 0,
    skippedExistingCanonical: 0,
    conflicts: 0,
  };

  for (const entry of entries) {
    const canonicalKey = medicationCatalogCanonicalKey(entry);
    const sameId = byId.get(entry.medication_id);
    const sameCanonical = byCanonicalKey.get(canonicalKey) ?? [];

    if (sameId) {
      if (
        sameCanonical.some((row) => row.medication_id !== sameId.medication_id)
      ) {
        result.conflicts += 1;
        continue;
      }

      const differs =
        sameId.name !== entry.name ||
        (sameId.generic_name ?? null) !== entry.generic_name ||
        (sameId.brand_name ?? null) !== entry.brand_name ||
        (sameId.dosage_form ?? null) !== entry.dosage_form ||
        (sameId.strength ?? null) !== entry.strength;

      if (!differs) {
        result.unchanged += 1;
        continue;
      }

      sameId.name = entry.name;
      sameId.generic_name = entry.generic_name;
      sameId.brand_name = entry.brand_name;
      sameId.dosage_form = entry.dosage_form;
      sameId.strength = entry.strength;
      updates.push(sameId);
      result.updated += 1;
      continue;
    }

    if (sameCanonical.length > 0) {
      result.skippedExistingCanonical += 1;
      continue;
    }

    inserts.push({
      medication_id: entry.medication_id,
      name: entry.name,
      generic_name: entry.generic_name,
      brand_name: entry.brand_name,
      dosage_form: entry.dosage_form,
      strength: entry.strength,
      warnings: entry.warnings,
    } as Medication);
    result.inserted += 1;
  }

  if (!options.dryRun) {
    for (const batch of chunk([...inserts, ...updates], chunkSize)) {
      await repository.save(batch);
    }
  }

  return result;
}
