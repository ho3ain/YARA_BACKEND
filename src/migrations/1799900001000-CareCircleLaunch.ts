import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Care Circle launch completion: Care Handover table + per-relationship
 * notification mutes. Additive only; down() drops exactly what up() made.
 */
export class CareCircleLaunch1799900001000 implements MigrationInterface {
  name = 'CareCircleLaunch1799900001000';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      DO $$ BEGIN
        CREATE TYPE care_handover_status AS ENUM ('pending','acknowledged','declined');
      EXCEPTION WHEN duplicate_object THEN null; END $$;
    `);
    await runner.query(`
      CREATE TABLE IF NOT EXISTS public.care_handovers (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        patient_id uuid NOT NULL,
        from_user_id uuid NOT NULL,
        to_user_id uuid NOT NULL,
        summary text NOT NULL,
        open_items text NULL,
        status care_handover_status NOT NULL DEFAULT 'pending',
        responded_at timestamptz NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )`);
    await runner.query(
      `CREATE INDEX IF NOT EXISTS idx_care_handovers_patient ON public.care_handovers (patient_id, created_at DESC)`,
    );
    await runner.query(`
      CREATE TABLE IF NOT EXISTS public.care_circle_notification_mutes (
        user_id uuid NOT NULL,
        connection_id uuid NOT NULL,
        muted boolean NOT NULL DEFAULT true,
        updated_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (user_id, connection_id)
      )`);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(
      `DROP TABLE IF EXISTS public.care_circle_notification_mutes`,
    );
    await runner.query(`DROP TABLE IF EXISTS public.care_handovers`);
    await runner.query(`DROP TYPE IF EXISTS care_handover_status`);
  }
}
