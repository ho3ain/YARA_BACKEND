import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Indexes for the seeded symptom catalog.
 *
 * The catalog now ships 18 categories, 502 symptoms and 195 aliases, and the
 * entry screen filters by category and loads aliases for every matched
 * symptom. PostgreSQL does not index foreign-key columns automatically, so
 * both lookups were sequential scans:
 *
 *   - `symptoms."categoryId"` backs filtering by category
 *     (`GET /symptoms/catalog?category_id=...`).
 *   - `symptom_aliases."symptomId"` backs the alias relation, including the
 *     cascade delete when a symptom is removed.
 *
 * No table, row, or constraint is dropped or rewritten; both statements are
 * idempotent and the down migration only removes the indexes it added.
 */
export class AddSymptomCatalogIndexes1798800000000
  implements MigrationInterface
{
  name = 'AddSymptomCatalogIndexes1798800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_symptoms_category_id" ON public.symptoms USING btree ("categoryId")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_symptom_aliases_symptom_id" ON public.symptom_aliases USING btree ("symptomId")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS public."IDX_symptom_aliases_symptom_id"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS public."IDX_symptoms_category_id"`,
    );
  }
}
