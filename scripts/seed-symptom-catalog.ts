/**
 * Seed the system symptom catalog (`public.symptom_categories`,
 * `public.symptoms`, `public.symptom_aliases`).
 *
 * Usage:
 *   npm run seed:symptom-catalog -- --dry-run
 *   npm run seed:symptom-catalog
 *   npm run seed:symptom-catalog -- --file ./symptom-catalog.json
 *
 * Run database migrations first. This seed is additive and idempotent: it
 * inserts missing categories/symptoms/aliases and refreshes catalog rows it
 * already owns. It never deletes catalog rows, never re-points an alias that
 * belongs to another symptom, never rewrites a user-authored symptom
 * (`is_custom = true`), and rolls the whole transaction back if the target
 * database reports a conflicting or orphan catalog row.
 */
import 'reflect-metadata';

import { existsSync, readFileSync } from 'fs';
import { join, resolve } from 'path';
import { DataSource } from 'typeorm';

import { dataSourceOptions } from '../src/data-source';
import { Symptom } from '../src/entities/symptom/symptom.entity';
import { SymptomAlias } from '../src/entities/symptom/symptomAlias.entity';
import { SymptomCategory } from '../src/entities/symptom/symptomCategory.entity';
import {
  applySymptomCatalogSeed,
  buildSymptomCatalogSeedData,
  type SymptomCatalogSeedApplyResult,
  type SymptomCatalogSeedData,
} from '../src/modules/symptom/seeds/symptom-catalog-seed';

interface SeedOptions {
  dryRun: boolean;
  file?: string;
}

const ADVISORY_LOCK_KEY = 'YARA:symptom-catalog-seed:v1';

function printHelp(): void {
  console.log(`Usage: npm run seed:symptom-catalog -- [options]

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
      throw new Error(`Symptom catalog seed file not found: ${path}`);
    }
    return path;
  }

  const relativeDataPath =
    'src/modules/symptom/seeds/data/symptom-catalog.json';
  const candidates = [
    join(__dirname, '..', relativeDataPath),
    join(process.cwd(), relativeDataPath),
  ];

  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) {
    throw new Error(
      `Symptom catalog seed file not found. Expected ${relativeDataPath}`,
    );
  }
  return found;
}

function loadSeedData(file: string): SymptomCatalogSeedData {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(
      `Symptom catalog seed file is not valid JSON: ${(error as Error).message}`,
    );
  }
  return buildSymptomCatalogSeedData(parsed);
}

async function assertSymptomTablesCanHoldSeed(
  dataSource: DataSource,
  seed: SymptomCatalogSeedData,
): Promise<void> {
  const columnRows: Array<{
    table_name: string;
    column_name: string;
    character_maximum_length: number | null;
  }> = await dataSource.query(
    `
      SELECT table_name, column_name, character_maximum_length
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND (
          (table_name = 'symptom_categories' AND column_name IN ('name', 'description'))
          OR (table_name = 'symptoms' AND column_name IN ('name', 'medical_code'))
          OR (table_name = 'symptom_aliases' AND column_name = 'alias')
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
    'symptom_categories.name': seed.stats.maximumLengths.category_name,
    'symptoms.name': seed.stats.maximumLengths.symptom_name,
    'symptoms.medical_code': seed.stats.maximumLengths.medical_code,
    'symptom_aliases.alias': seed.stats.maximumLengths.alias,
  } as const;

  for (const [column, requiredLength] of Object.entries(requiredLengths)) {
    if (!columns.has(column)) {
      throw new Error(
        `${column} was not found. Run npm run migration:run before seeding.`,
      );
    }
    const maxLength = columns.get(column);
    if (
      maxLength !== null &&
      maxLength !== undefined &&
      maxLength < requiredLength
    ) {
      throw new Error(
        `${column} allows ${maxLength} characters but the catalog requires ${requiredLength}. Run npm run migration:run before seeding.`,
      );
    }
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const options = parseSeedOptions(args);
  const seedFile = resolveSeedFile(options.file);
  const seed = loadSeedData(seedFile);

  const dataSource = new DataSource({
    ...dataSourceOptions,
    migrations: [],
    logging: false,
  });

  let result: SymptomCatalogSeedApplyResult | undefined;

  try {
    await dataSource.initialize();
    await assertSymptomTablesCanHoldSeed(dataSource, seed);

    result = await dataSource.transaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        ADVISORY_LOCK_KEY,
      ]);

      const applyResult = await applySymptomCatalogSeed(
        {
          categories: manager.getRepository(SymptomCategory),
          symptoms: manager.getRepository(Symptom),
          aliases: manager.getRepository(SymptomAlias),
        },
        { categories: seed.categories, symptoms: seed.symptoms },
        { dryRun: options.dryRun },
      );

      const conflicts =
        applyResult.categories.conflicts +
        applyResult.symptoms.conflicts +
        applyResult.aliases.conflicts;
      if (conflicts > 0) {
        throw new Error(
          `${conflicts} symptom catalog rows are ambiguous in the target database (duplicate natural keys or aliases without an owning symptom); no seed changes were committed. Resolve those rows and rerun.`,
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
        source: {
          categories: seed.stats.sourceCategories,
          symptoms: seed.stats.sourceSymptoms,
          symptomsWithAliases: seed.stats.symptomsWithAliases,
          totalAliases: seed.stats.totalAliases,
          maximumLengths: seed.stats.maximumLengths,
        },
        result,
      },
      null,
      2,
    ),
  );
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`Symptom catalog seed failed: ${(error as Error).message}`);
    process.exit(1);
  });
}
