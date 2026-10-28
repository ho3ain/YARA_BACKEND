/**
 * Seed the canonical medication catalog (`medication.medications`).
 *
 * Usage:
 *   npm run seed:medication-catalog -- --dry-run
 *   npm run seed:medication-catalog
 *   npm run seed:medication-catalog -- --file ./medication-catalog.json
 *
 * Run database migrations first. This seed is additive and idempotent: it
 * inserts missing canonical entries and refreshes rows carrying its
 * deterministic seed UUIDs. It never deletes catalog rows, never rewrites a
 * manually-created row that already occupies a canonical key, and stops
 * without committing if the target database already has an ambiguous
 * duplicate for a seeded key.
 */
import 'reflect-metadata';

import { existsSync, readFileSync } from 'fs';
import { join, resolve } from 'path';
import { DataSource } from 'typeorm';

import { dataSourceOptions } from '../src/data-source';
import { Medication } from '../src/entities/medication/medication.entity';
import {
  applyMedicationCatalogSeed,
  buildMedicationCatalogSeedData,
  type MedicationCatalogSeedApplyResult,
  type MedicationCatalogSeedData,
} from '../src/modules/medication/seeds/medication-catalog-seed';

interface SeedOptions {
  dryRun: boolean;
  file?: string;
}

const ADVISORY_LOCK_KEY = 'YARA:medication-catalog-seed:v1';

function printHelp(): void {
  console.log(`Usage: npm run seed:medication-catalog -- [options]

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
      throw new Error(`Medication catalog seed file not found: ${path}`);
    }
    return path;
  }

  const relativeDataPath =
    'src/modules/medication/seeds/data/medication-catalog.json';
  const candidates = [
    join(__dirname, '..', relativeDataPath),
    join(process.cwd(), relativeDataPath),
  ];

  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) {
    throw new Error(
      `Medication catalog seed file not found. Expected ${relativeDataPath}`,
    );
  }
  return found;
}

function loadSeedData(file: string): MedicationCatalogSeedData {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(
      `Medication catalog seed file is not valid JSON: ${(error as Error).message}`,
    );
  }
  return buildMedicationCatalogSeedData(parsed);
}

async function assertMedicationTableCanHoldSeed(
  dataSource: DataSource,
  seed: MedicationCatalogSeedData,
): Promise<void> {
  const rows: Array<{ character_maximum_length: number | null }> =
    await dataSource.query(
      `
        SELECT character_maximum_length
        FROM information_schema.columns
        WHERE table_schema = 'medication'
          AND table_name = 'medications'
          AND column_name = 'strength'
      `,
    );

  if (rows.length !== 1) {
    throw new Error(
      'medication.medications.strength was not found. Run npm run migration:run before seeding.',
    );
  }

  const maxLength = rows[0].character_maximum_length;
  const requiredLength = seed.stats.maximumLengths.strength;
  if (maxLength !== null && maxLength < requiredLength) {
    throw new Error(
      `medication.medications.strength allows ${maxLength} characters but the catalog requires ${requiredLength}. Run npm run migration:run before seeding.`,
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

  let result: MedicationCatalogSeedApplyResult | undefined;

  try {
    await dataSource.initialize();
    await assertMedicationTableCanHoldSeed(dataSource, seed);

    result = await dataSource.transaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        ADVISORY_LOCK_KEY,
      ]);

      const applyResult = await applyMedicationCatalogSeed(
        manager.getRepository(Medication),
        seed.entries,
        { dryRun: options.dryRun },
      );

      if (applyResult.conflicts > 0) {
        throw new Error(
          `${applyResult.conflicts} seeded canonical keys already have ambiguous duplicate rows; no seed changes were committed. Resolve those catalog duplicates before rerunning.`,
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
      `Medication catalog seed failed: ${(error as Error).message}`,
    );
    process.exit(1);
  });
}
