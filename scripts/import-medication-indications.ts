/** Non-destructive, additive reviewed catalog import. Never run against production. */
import 'reflect-metadata';
import { readFileSync } from 'fs';
import { DataSource } from 'typeorm';
import { dataSourceOptions } from '../src/data-source';
import { validateIndicationImport } from '../src/modules/medication/indications/indication-import';

async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 2 || !['--dry-run', '--apply'].includes(args[0]))
    throw new Error(
      'Usage: ts-node scripts/import-medication-indications.ts --dry-run|--apply file.json',
    );
  if ((process.env.NODE_ENV ?? '').toLowerCase() === 'production')
    throw new Error('Production import prohibited');
  const input = validateIndicationImport(
    JSON.parse(readFileSync(args[1], 'utf8')) as unknown,
  );
  const db = new DataSource(dataSourceOptions);
  await db.initialize();
  const qr = db.createQueryRunner();
  await qr.connect();
  await qr.startTransaction();
  try {
    await qr.query(
      `SELECT pg_advisory_xact_lock(hashtext('YARA:medication-indications:v1'))`,
    );
    for (const c of input.conditions) {
      const existing = (await qr.query(
        'SELECT name, category FROM medication.medical_conditions WHERE condition_id = $1',
        [c.condition_id],
      )) as { name: string; category: string | null }[];
      if (
        existing.length &&
        (existing[0].name !== c.name || existing[0].category !== c.category)
      )
        throw new Error(
          `Condition ID conflicts with existing record: ${c.condition_id}`,
        );
      if (!existing.length) {
        const sameName = (await qr.query(
          'SELECT condition_id FROM medication.medical_conditions WHERE lower(trim(name)) = lower(trim($1)) LIMIT 1',
          [c.name],
        )) as { condition_id: string }[];
        if (sameName.length)
          throw new Error(
            `Condition name already exists; reuse its ID: ${c.name}`,
          );
      }
      if (!existing.length)
        await qr.query(
          'INSERT INTO medication.medical_conditions (condition_id, name, category) VALUES ($1,$2,$3)',
          [c.condition_id, c.name, c.category],
        );
    }
    for (const i of input.indications) {
      const exists = (await qr.query(
        'SELECT medication_id FROM medication.medications WHERE medication_id=$1',
        [i.medication_id],
      )) as unknown[];
      if (!exists.length)
        throw new Error(`Medication ID not found: ${i.medication_id}`);
      const condition = (await qr.query(
        'SELECT condition_id FROM medication.medical_conditions WHERE condition_id=$1',
        [i.condition_id],
      )) as unknown[];
      if (!condition.length)
        throw new Error(`Condition ID not found: ${i.condition_id}`);
      await qr.query(
        `INSERT INTO medication.medication_indications (medication_id,condition_id,source_reference,reviewed_by,reviewed_at) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (medication_id,condition_id) DO NOTHING`,
        [
          i.medication_id,
          i.condition_id,
          i.source_reference,
          i.reviewed_by,
          i.reviewed_at,
        ],
      );
    }
    if (args[0] === '--dry-run') await qr.rollbackTransaction();
    else await qr.commitTransaction();
    console.log(
      `${args[0]}: ${input.conditions.length} conditions, ${input.indications.length} associations validated`,
    );
  } catch (error) {
    await qr.rollbackTransaction();
    throw error;
  } finally {
    await qr.release();
    await db.destroy();
  }
}
main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Import failed');
  process.exitCode = 1;
});
