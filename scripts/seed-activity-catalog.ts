/**
 * Seed the system activity catalog (`activity.activity_templates`).
 *
 * Usage:
 *   npm run seed:activity-catalog -- --dry-run
 *   npm run seed:activity-catalog
 *   npm run seed:activity-catalog -- --file ./activity-catalog.json
 *
 * Run database migrations first, including the migration that adds the
 * `quantity` metric. This seed is additive and idempotent: it inserts missing
 * entries and refreshes rows carrying its deterministic seed UUIDs. It never
 * deletes catalog rows, never rewrites a manually-created row that already
 * occupies a seed key, and rolls back the whole transaction if a seeded key
 * or UUID is ambiguous in the target database.
 */
import 'reflect-metadata';

import { existsSync, readFileSync } from 'fs';
import { join, resolve } from 'path';
import { DataSource } from 'typeorm';

import { dataSourceOptions } from '../src/data-source';
import { ActivityTemplate } from '../src/entities/activity/activity-template.entity';
import {
  applyActivityCatalogSeed,
  buildActivityCatalogSeedData,
  type ActivityCatalogSeedApplyResult,
  type ActivityCatalogSeedData,
} from '../src/modules/activities/seeds/activity-catalog-seed';

interface SeedOptions {
  dryRun: boolean;
  file?: string;
}

const ADVISORY_LOCK_KEY = 'YARA:activity-catalog-seed:v1';

function printHelp(): void {
  console.log(`Usage: npm run seed:activity-catalog -- [options]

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
      throw new Error(`Activity catalog seed file not found: ${path}`);
    }
    return path;
  }

  const relativeDataPath =
    'src/modules/activities/seeds/data/activity-catalog.json';
  const candidates = [
    join(__dirname, '..', relativeDataPath),
    join(process.cwd(), relativeDataPath),
  ];

  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) {
    throw new Error(
      `Activity catalog seed file not found. Expected ${relativeDataPath}`,
    );
  }
  return found;
}

function loadSeedData(file: string): ActivityCatalogSeedData {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(
      `Activity catalog seed file is not valid JSON: ${(error as Error).message}`,
    );
  }
  return buildActivityCatalogSeedData(parsed);
}

async function assertActivityTableCanHoldSeed(
  dataSource: DataSource,
  seed: ActivityCatalogSeedData,
): Promise<void> {
  const columnRows: Array<{
    column_name: string;
    character_maximum_length: number | null;
  }> = await dataSource.query(
    `
      SELECT column_name, character_maximum_length
      FROM information_schema.columns
      WHERE table_schema = 'activity'
        AND table_name = 'activity_templates'
        AND column_name IN ('key', 'name', 'category', 'default_unit')
    `,
  );

  const requiredLengths = {
    key: seed.stats.maximumLengths.key,
    name: seed.stats.maximumLengths.name,
    category: seed.stats.maximumLengths.category,
    default_unit: seed.stats.maximumLengths.default_unit,
  } as const;

  const columns = new Map(
    columnRows.map((row) => [row.column_name, row.character_maximum_length]),
  );
  for (const [column, requiredLength] of Object.entries(requiredLengths)) {
    if (!columns.has(column)) {
      throw new Error(
        `activity.activity_templates.${column} was not found. Run npm run migration:run before seeding.`,
      );
    }
    const maxLength = columns.get(column);
    if (
      maxLength !== null &&
      maxLength !== undefined &&
      maxLength < requiredLength
    ) {
      throw new Error(
        `activity.activity_templates.${column} allows ${maxLength} characters but the catalog requires ${requiredLength}. Run npm run migration:run before seeding.`,
      );
    }
  }

  const enumRows: Array<{ enumlabel: string }> = await dataSource.query(
    `
      SELECT enum.enumlabel AS enumlabel
      FROM pg_type AS enum_type
      JOIN pg_namespace AS enum_namespace
        ON enum_namespace.oid = enum_type.typnamespace
      JOIN pg_enum AS enum
        ON enum.enumtypid = enum_type.oid
      WHERE enum_namespace.nspname = 'activity'
        AND enum_type.typname = 'activity_templates_metric_type_enum'
    `,
  );

  if (enumRows.length === 0) {
    throw new Error(
      'activity.activity_templates_metric_type_enum was not found. Run npm run migration:run before seeding.',
    );
  }

  const databaseMetricTypes = new Set(enumRows.map((row) => row.enumlabel));
  const missingMetricTypes = [
    ...new Set(seed.entries.map((entry) => entry.metric_type)),
  ].filter((metricType) => !databaseMetricTypes.has(metricType));

  if (missingMetricTypes.length > 0) {
    throw new Error(
      `activity.activity_templates metric_type does not support: ${missingMetricTypes.join(', ')}. Run npm run migration:run before seeding.`,
    );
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

  let result: ActivityCatalogSeedApplyResult | undefined;

  try {
    await dataSource.initialize();
    await assertActivityTableCanHoldSeed(dataSource, seed);

    result = await dataSource.transaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        ADVISORY_LOCK_KEY,
      ]);

      const applyResult = await applyActivityCatalogSeed(
        manager.getRepository(ActivityTemplate),
        seed.entries,
        { dryRun: options.dryRun },
      );

      if (applyResult.conflicts > 0) {
        throw new Error(
          `${applyResult.conflicts} seeded activity keys or UUIDs are ambiguous in the target database; no seed changes were committed. Resolve those catalog conflicts before rerunning.`,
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
    console.error(`Activity catalog seed failed: ${(error as Error).message}`);
    process.exit(1);
  });
}
