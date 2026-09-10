/**
 * OPS-031 search benchmark — LOCAL, throwaway DB, 10,000 seeded accounts.
 *
 * Measures the REAL query plan + timing of the bounded ILIKE search that
 * backs `GET /admin/users?q=…`, for lead-anchored (`abc%`) and mid-string
 * (`%abc%`) patterns. This documents a LOCAL observation only — it is NOT a
 * universal performance promise. pg_trgm is deliberately NOT added: at 10k
 * rows a plain sequential scan is single-digit milliseconds; adding the
 * extension + GIN indexes now would be complexity without a measured need
 * (revisit only with a real corpus size).
 */
import { execSync } from 'node:child_process';
import crypto from 'node:crypto';
import pg from 'pg';

const DB = { host: '127.0.0.1', port: 55432, user: 'postgres', database: 'salamat_bench_ops031' };
const N = 10_000;

let client;
const main = async () => {
  execSync(`psql -h ${DB.host} -p ${DB.port} -U ${DB.user} -d postgres -c "DROP DATABASE IF EXISTS ${DB.database}"`, { stdio: 'ignore' });
  execSync(`psql -h ${DB.host} -p ${DB.port} -U ${DB.user} -d postgres -c "CREATE DATABASE ${DB.database}"`, { stdio: 'ignore' });
  execSync('npm run migration:run', {
    stdio: 'ignore',
    env: { ...process.env, DB_HOST: DB.host, DB_PORT: String(DB.port), DB_USERNAME: DB.user, DB_NAME: DB.database },
  });

  benchClient = client = new pg.Client({ host: DB.host, port: DB.port, user: DB.user, database: DB.database });
  await client.connect();

  console.log(`  seeding ${N} users…`);
  for (let off = 0; off < N; off += 1000) {
    const values = [];
    const params = [];
    for (let i = off; i < Math.min(off + 1000, N); i += 1) {
      const b = values.length * 6;
      values.push(
        `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},'patient','active', now() - ($${b + 6}::int * interval '1 hour'))`,
      );
      params.push(
        crypto.randomUUID(),
        `bench-${i}@loadtest.invalid`,
        `+98915${String(1000000 + i).slice(-7)}`,
        'x',
        'x',
        String(N - i),
      );
    }
    await client.query(
      `INSERT INTO auth.users (user_id, email, phone_number, password_hash, salt, role, status, created_at) VALUES ${values.join(',')}`,
      params,
    );
  }
  const seeded = await client.query('SELECT count(*) n FROM auth.users');
  console.log(`  seeded: ${seeded.rows[0].n}`);

  const explain = async (label, sql) => {
    const res = await client.query(sql);
    const lines = res.rows.map((r) => Object.values(r)[0]);
    const exec = lines.find((l) => l.includes('Execution Time'));
    const plan = lines.find((l) => l.includes('Seq Scan') || l.includes('Index'));
    console.log(`  [${label}] ${exec?.trim()} | ${plan?.trim().slice(0, 110)}`);
  };

  await explain(
    'lead-anchored q=bench-5000%',
    `EXPLAIN ANALYZE SELECT user_id FROM auth.users WHERE email ILIKE 'bench-5000%' ESCAPE '\\' OR phone_number ILIKE 'bench-5000%' ESCAPE '\\'`,
  );
  await explain(
    'mid-string q=%5000@%',
    `EXPLAIN ANALYZE SELECT user_id FROM auth.users WHERE email ILIKE '%5000@%' ESCAPE '\\' OR phone_number ILIKE '%5000@%' ESCAPE '\\'`,
  );
  await explain(
    'count with filter (total)',
    `EXPLAIN ANALYZE SELECT count(*) FROM auth.users WHERE email ILIKE '%9000%' ESCAPE '\\' OR phone_number ILIKE '%9000%' ESCAPE '\\'`,
  );
  const t0 = Date.now();
  await client.query(`SELECT user_id, email FROM auth.users WHERE email ILIKE '%bench-9999%' ESCAPE '\\'`);
  console.log(`  [round-trip node→pg→node, mid-string] ${Date.now() - t0} ms`);

  await client.end();
  execSync(`psql -h ${DB.host} -p ${DB.port} -U ${DB.user} -d postgres -c "DROP DATABASE IF EXISTS ${DB.database}"`, { stdio: 'ignore' });
  console.log('  benchmark DB dropped');
};

let benchClient;
main().catch(async (e) => {
  console.error(String(e).slice(0, 400));
  process.exitCode = 1;
  try {
    if (benchClient) await benchClient.end();
  } catch {
    /* best effort */
  }
  try {
    execSync(`psql -h ${DB.host} -p ${DB.port} -U ${DB.user} -d postgres -c "DROP DATABASE IF EXISTS ${DB.database}"`, { stdio: 'ignore' });
  } catch {
    /* best effort */
  }
});
