import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migration 1799900002038: Add Custom Alias and Theme Color to Connections.
 * Allows patients to assign personalized nicknames (e.g. «مادر»، «همسر»)
 * and appearance theme colors to caregiver and companion relationships.
 */
export class AddConnectionCustomizationAndEscalation1799900002038
  implements MigrationInterface
{
  name = 'AddConnectionCustomizationAndEscalation1799900002038';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;

    await q.query(`
      ALTER TABLE public.connections
      ADD COLUMN IF NOT EXISTS custom_alias varchar(100) DEFAULT NULL,
      ADD COLUMN IF NOT EXISTS theme_color varchar(50) DEFAULT NULL;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;

    await q.query(`
      ALTER TABLE public.connections
      DROP COLUMN IF EXISTS custom_alias,
      DROP COLUMN IF EXISTS theme_color;
    `);
  }
}
