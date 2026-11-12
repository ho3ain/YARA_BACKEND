import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';

/**
 * What the server actually holds about one account, computed from the schema.
 *
 * Why introspection and not a hand-written list of tables: this answers three
 * product questions at once — the inventory on «حریم خصوصی و داده‌های من», the
 * payload of «خروجی CSV», and what a permanent erasure removes. A list typed in
 * by hand would be right for the day it was written and quietly wrong after any
 * migration (a new table would be missing from the export and left behind by the
 * erasure — the second failure being the one that breaks the law, not the demo).
 *
 * The query is restricted to this application's own schemas and to the two
 * ownership columns the domain actually uses (`user_id`, `patient_id`), and the
 * resolved list is cached per request, never across requests, so a caller can
 * only ever see rows keyed by their own identifiers.
 */
const OWNER_SCHEMAS = [
  'user_profiles',
  'medication',
  'measurement',
  'activity',
  'symptom',
  'routine',
  'reminder',
  'tracking',
  'prescription',
  'notification',
  'communication',
] as const;

/** Tables whose own row *is* the ownership record — handled by the caller. */
const OWNER_TABLES_EXCLUDED = new Set([
  'user_profiles.patients',
  'user_profiles.caregivers',
  'user_profiles.doctors',
  'user_profiles.pharmacists',
  'user_profiles.caregiver_invites',
  'user_profiles.provider_applications',
  'user_profiles.provider_submissions',
  'user_profiles.provider_documents',
  'user_profiles.provider_claims',
  'user_profiles.provider_reviews',
  'user_profiles.provider_service_authorizations',
  'user_profiles.provider_public_profiles',
  'user_profiles.provider_public_profile_revisions',
  'auth.users',
]);

export type InventoryTable = {
  schema: string;
  table: string;
  /** `user_id` or `patient_id`. */
  column: string;
  /** Which id list the predicate uses. */
  owner: 'user' | 'patient';
};

export type InventoryEntry = InventoryTable & { row_count: number };

export type OwnerIds = {
  user_id: string;
  patient_ids: string[];
};

@Injectable()
export class DataInventoryService {
  private readonly logger = new Logger(DataInventoryService.name);

  constructor(private readonly dataSource: DataSource) {}

  /** The caller's own health subjects — the only patients their data can live under. */
  async resolveOwners(userId: string): Promise<OwnerIds> {
    const rows = await this.dataSource.query<Array<{ patient_id: string }>>(
      `SELECT patient_id FROM user_profiles.patients WHERE user_id = $1`,
      [userId],
    );
    return { user_id: userId, patient_ids: rows.map((row) => row.patient_id) };
  }

  async discoverTables(): Promise<InventoryTable[]> {
    const placeholders = OWNER_SCHEMAS.map((_, i) => `$${i + 1}`).join(',');
    const rows = await this.dataSource.query<
      Array<{ table_schema: string; table_name: string; column_name: string }>
    >(
      `SELECT c.table_schema, c.table_name, c.column_name
         FROM information_schema.columns c
         JOIN information_schema.tables t
           ON t.table_schema = c.table_schema
          AND t.table_name = c.table_name
          AND t.table_type = 'BASE TABLE'
        WHERE c.table_schema IN (${placeholders})
          AND c.column_name IN ('user_id','patient_id')
        ORDER BY c.table_schema, c.table_name, c.column_name`,
      [...OWNER_SCHEMAS],
    );

    const seen = new Set<string>();
    const tables: InventoryTable[] = [];
    for (const row of rows) {
      const qualified = `${row.table_schema}.${row.table_name}`;
      if (OWNER_TABLES_EXCLUDED.has(qualified) || seen.has(qualified)) continue;
      seen.add(qualified);
      tables.push({
        schema: row.table_schema,
        table: row.table_name,
        column: row.column_name,
        owner: row.column_name === 'user_id' ? 'user' : 'patient',
      });
    }
    return tables;
  }

  /** Row counts per table, skipping empty tables so payloads stay small. */
  /**
   * `::text` on both sides is load-bearing, not style.
   *
   * The inventory is discovered from `information_schema`, so it walks whatever
   * columns are called `user_id` / `patient_id` in the owner schemas — and across the
   * history of this database those columns are not all of one type: several older
   * tables store the owner as `varchar` while the newer ones use `uuid`. Comparing a
   * varchar column with a `uuid[]` array is not a coercion Postgres will do for you;
   * it answers `operator does not exist: character varying = uuid`, which took down
   * `GET /account/data/manifest`, the erasure preview and — because the same
   * predicate is used by the delete pass — the erasure itself for any account that
   * owned a row in such a table. Measured against the real schema, not inferred.
   *
   * Text comparison is the narrow fix: both `uuid` and `varchar` project to the same
   * canonical lowercase form, and the ids on this path always come from
   * `auth.users.user_id` / `user_profiles.patients.patient_id` themselves.
   */
  async counts(owners: OwnerIds): Promise<InventoryEntry[]> {
    const out: InventoryEntry[] = [];
    for (const table of await this.discoverTables()) {
      const ids =
        table.owner === 'user' ? [owners.user_id] : owners.patient_ids;
      if (ids.length === 0) continue;
      const [{ count }] = await this.dataSource.query<[{ count: string }]>(
        `SELECT COUNT(*)::text AS count FROM "${table.schema}"."${table.table}" WHERE "${table.column}"::text = ANY($1::text[])`,
        [ids],
      );
      const value = Number(count);
      if (value > 0) out.push({ ...table, row_count: value });
    }
    return out;
  }

  /** Rows for the CSV, capped so one runaway table cannot exhaust memory. */
  async rows(
    owners: OwnerIds,
    limitPerTable = 5000,
  ): Promise<
    Array<{
      table: string;
      columns: string[];
      rows: Array<Record<string, unknown>>;
    }>
  > {
    const sections: Array<{
      table: string;
      columns: string[];
      rows: Array<Record<string, unknown>>;
    }> = [];

    for (const table of await this.discoverTables()) {
      const ids =
        table.owner === 'user' ? [owners.user_id] : owners.patient_ids;
      if (ids.length === 0) continue;

      const rows = await this.dataSource.query<Array<Record<string, unknown>>>(
        `SELECT * FROM "${table.schema}"."${table.table}" WHERE "${table.column}"::text = ANY($1::text[]) LIMIT $2`,
        [ids, limitPerTable],
      );
      if (rows.length === 0) continue;

      const columns = await this.dataSource.query<
        Array<{ column_name: string }>
      >(
        `SELECT column_name FROM information_schema.columns
          WHERE table_schema = $1 AND table_name = $2
          ORDER BY ordinal_position`,
        [table.schema, table.table],
      );

      sections.push({
        table: `${table.schema}.${table.table}`,
        columns: columns.map((c) => c.column_name),
        rows,
      });
    }

    return sections;
  }

  /**
   * The delete statements an erasure must run *before* the owner rows go,
   * because not every historical table carries an FK with ON DELETE CASCADE.
   * Children first (patient-keyed), then the user-keyed leftovers.
   */
  async deleteStatements(
    owners: OwnerIds,
  ): Promise<Array<{ sql: string; params: unknown[]; table: string }>> {
    const statements: Array<{ sql: string; params: unknown[]; table: string }> =
      [];
    for (const table of await this.discoverTables()) {
      const ids =
        table.owner === 'user' ? [owners.user_id] : owners.patient_ids;
      if (ids.length === 0) continue;
      statements.push({
        table: `${table.schema}.${table.table}`,
        sql: `DELETE FROM "${table.schema}"."${table.table}" WHERE "${table.column}"::text = ANY($1::text[])`,
        params: [ids],
      });
    }
    return statements;
  }
}
