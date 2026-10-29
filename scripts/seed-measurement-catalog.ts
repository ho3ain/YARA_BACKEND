/**
 * Seed the system measurement catalog (`measurement.units` and
 * `measurement.definitions`).
 *
 * Usage:
 *   npm run seed:measurement-catalog -- --dry-run
 *   npm run seed:measurement-catalog
 *   npm run seed:measurement-catalog -- --file ./measurement-catalog.json
 *
 * Run database migrations first. This seed is additive and idempotent: it
 * inserts missing units/definitions and refreshes rows carrying its
 * deterministic seed UUIDs. It never deletes catalog rows, never rewrites a
 * manually-created row occupying a seed unit code or definition slug, and
 * rolls back the whole transaction if any seeded natural key or UUID is
 * ambiguous in the target database.
 */
import 'reflect-metadata';

import { existsSync, readFileSync } from 'fs';
import { join, resolve } from 'path';
import { DataSource } from 'typeorm';

import { dataSourceOptions } from '../src/data-source';
import { MeasurementDefinition } from '../src/entities/measurement/measurement-definition.entity';
import { MeasurementUnit } from '../src/entities/measurement/measurement-unit.entity';
import {
  applyMeasurementCatalogSeed,
  buildMeasurementCatalogSeedData,
  type MeasurementCatalogSeedApplyResult,
  type MeasurementCatalogSeedData,
} from '../src/modules/measurement/seeds/measurement-catalog-seed';

interface SeedOptions {
  dryRun: boolean;
  file?: string;
}

const ADVISORY_LOCK_KEY = 'YARA:measurement-catalog-seed:v1';

function printHelp(): void {
  console.log(`Usage: npm run seed:measurement-catalog -- [options]

Options:
  --dry-run          Validate and report changes without writing
  --file <path>      Use an alternate reviewed source JSON file
  --help             Show this help
`);
}

export function parseSeedOptions(args: string[]): SeedOptions {
  const options: SeedOptions = { dryRun: false };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--dry-run') {
      options.dryRun = true;
      continue;
    }
    if (arg === '--file') {
      const file = args[index + 1];
      if (!file || file.startsWith('--')) {
        throw new Error('--file requires a path');
      }
      options.file = file;
      index += 1;
      continue;
    }
    if (arg.startsWith('--file=')) {
      const file = arg.slice('--file='.length);
      if (!file) throw new Error('--file requires a path');
      options.file = file;
      continue;
    }
    if (arg === '--help' || arg === '-h') {
      printHelp();
      process.exit(0);
    }
    throw new Error(`Unknown argument: ${arg}`);
  }

  return options;
}

function resolveSeedFile(explicitFile?: string): string {
  if (explicitFile) {
    const path = resolve(explicitFile);
    if (!existsSync(path)) {
      throw new Error(`Measurement catalog seed file not found: ${path}`);
    }
    return path;
  }

  const relativeDataPath =
    'src/modules/measurement/seeds/data/measurement-catalog.json';
  const candidates = [
    join(__dirname, '..', relativeDataPath),
    join(process.cwd(), relativeDataPath),
  ];

  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) {
    throw new Error(
      `Measurement catalog seed file not found. Expected ${relativeDataPath}`,
    );
  }
  return found;
}

function loadSeedData(file: string): MeasurementCatalogSeedData {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(
      `Measurement catalog seed file is not valid JSON: ${(error as Error).message}`,
    );
  }
  return buildMeasurementCatalogSeedData(parsed);
}

async function assertMeasurementTablesCanHoldSeed(
  dataSource: DataSource,
  seed: MeasurementCatalogSeedData,
): Promise<void> {
  const columnRows: Array<{
    table_name: string;
    column_name: string;
    character_maximum_length: number | null;
  }> = await dataSource.query(
    `
      SELECT table_name, column_name, character_maximum_length
      FROM information_schema.columns
      WHERE table_schema = 'measurement'
        AND (
          (table_name = 'units' AND column_name IN ('code', 'name', 'symbol'))
          OR (
            table_name = 'definitions'
            AND column_name IN ('slug', 'display_name', 'default_unit_code')
          )
        )
    `,
  );

  const columns = new Map(
    columnRows.map((row) => [
      `${row.table_name}.${row.column_name}`,
      row.character_maximum_length,
    ]),
  );
  const requiredLengths = {
    'units.code': seed.stats.maximumLengths.unit_code,
    'units.name': seed.stats.maximumLengths.unit_name,
    'units.symbol': seed.stats.maximumLengths.unit_symbol,
    'definitions.slug': seed.stats.maximumLengths.slug,
    'definitions.display_name': seed.stats.maximumLengths.display_name,
    'definitions.default_unit_code':
      seed.stats.maximumLengths.default_unit_code,
  } as const;

  for (const [column, requiredLength] of Object.entries(requiredLengths)) {
    if (!columns.has(column)) {
      throw new Error(
        `measurement.${column} was not found. Run npm run migration:run before seeding.`,
      );
    }
    const maxLength = columns.get(column);
    if (
      maxLength !== null &&
      maxLength !== undefined &&
      maxLength < requiredLength
    ) {
      throw new Error(
        `measurement.${column} allows ${maxLength} characters but the catalog requires ${requiredLength}. Run npm run migration:run before seeding.`,
      );
    }
  }

  const enumRows: Array<{ enum_type: string; enumlabel: string }> =
    await dataSource.query(
      `
        SELECT enum_type.typname AS enum_type, enum.enumlabel AS enumlabel
        FROM pg_type AS enum_type
        JOIN pg_namespace AS enum_namespace
          ON enum_namespace.oid = enum_type.typnamespace
        JOIN pg_enum AS enum
          ON enum.enumtypid = enum_type.oid
        WHERE enum_namespace.nspname = 'measurement'
          AND enum_type.typname IN (
            'definitions_category_enum',
            'definitions_value_type_enum'
          )
      `,
    );

  const databaseEnums = new Map<string, Set<string>>();
  for (const row of enumRows) {
    const labels = databaseEnums.get(row.enum_type) ?? new Set<string>();
    labels.add(row.enumlabel);
    databaseEnums.set(row.enum_type, labels);
  }

  const requiredEnums = {
    definitions_category_enum: new Set(
      seed.definitions.map((item) => item.category),
    ),
    definitions_value_type_enum: new Set(
      seed.definitions.map((item) => item.value_type),
    ),
  } as const;

  for (const [enumType, requiredLabels] of Object.entries(requiredEnums)) {
    const databaseLabels = databaseEnums.get(enumType);
    if (!databaseLabels) {
      throw new Error(
        `measurement.${enumType} was not found. Run npm run migration:run before seeding.`,
      );
    }
    const missing = [...requiredLabels].filter(
      (label) => !databaseLabels.has(label),
    );
    if (missing.length > 0) {
      throw new Error(
        `measurement.${enumType} does not support: ${missing.join(', ')}. Run npm run migration:run before seeding.`,
      );
    }
  }
}

export async function main(args = process.argv.slice(2)): Promise<void> {
  const options = parseSeedOptions(args);
  const seedFile = resolveSeedFile(options.file);
  const seed = loadSeedData(seedFile);

  const dataSource = new DataSource({
    ...dataSourceOptions,
    migrations: [],
    logging: false,
  });

  let result: MeasurementCatalogSeedApplyResult | undefined;

  try {
    await dataSource.initialize();
    await assertMeasurementTablesCanHoldSeed(dataSource, seed);

    result = await dataSource.transaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        ADVISORY_LOCK_KEY,
      ]);

      const applyResult = await applyMeasurementCatalogSeed(
        {
          units: manager.getRepository(MeasurementUnit),
          definitions: manager.getRepository(MeasurementDefinition),
        },
        { units: seed.units, definitions: seed.definitions },
        { dryRun: options.dryRun },
      );

      const conflicts =
        applyResult.units.conflicts + applyResult.definitions.conflicts;
      if (conflicts > 0) {
        throw new Error(
          `${conflicts} seeded measurement unit codes, definition slugs, or UUIDs are ambiguous in the target database; no seed changes were committed. Resolve those catalog conflicts before rerunning.`,
        );
      }

      return applyResult;
    });
  } finally {
    if (dataSource.isInitialized) {
      await dataSource.destroy();
    }
  }

  console.log(
    JSON.stringify(
      {
        mode: options.dryRun ? 'dry-run' : 'apply',
        seedFile,
        source: seed.stats,
        result,
      },
      null,
      2,
    ),
  );
}

if (require.main === module) {
  main().catch((error) => {
    console.error(
      `Measurement catalog seed failed: ${(error as Error).message}`,
    );
    process.exit(1);
  });
}
