/**
 * QUICK PRESCRIPTION — pharmacist-owned productivity storage (additive).
 *
 * Two new tables in the EXISTING `prescription` schema. Nothing here touches
 * `prescriptions`, `prescription_items`, refill rows, connections or consent:
 * a template is a reusable configuration, never a prescription, and applying
 * one copies its lines into a new draft (§11, §12). Submitted prescriptions
 * stay immutable and keep no reference to a template, so editing or archiving
 * a template can never rewrite history (§17, §53).
 *
 * WHY the shape is what it is:
 *  - `pharmacist_id` is the owner and the ONLY read scope. This product has no
 *    team-sharing model, so templates stay private (§39) and one pharmacist
 *    can never see another's rows. `pharmacy_id` records where the template was
 *    created (audit/scope parity with prescriptions) — it is not a share grant.
 *  - `items` is jsonb, matching the existing convention for structured
 *    configuration payloads (activity_plan.frequency_config, support taxonomy,
 *    measurement plans). The line shape mirrors exactly what
 *    `prescription_items` persists (medication_id, quantity, dosage, duration,
 *    instructions); the DTO-only fields with no column (frequency_per_day,
 *    suggested_times) are NOT stored, so a template can never promise a field
 *    the prescription contract cannot save.
 *  - `archived_at` is a soft delete (§40): archiving hides a template from
 *    normal selection without destroying a pharmacist's work.
 *  - `UNIQUE (pharmacist_id, name) WHERE archived_at IS NULL` makes "save as
 *    template" honest — a duplicate live name is a 409 the UI can explain,
 *    instead of two identical entries the pharmacist cannot tell apart. Archived
 *    rows are excluded so a name can be reused after archiving.
 *  - favorite medications use the pair as the primary key, which makes starring
 *    idempotent (a double-click inserts nothing new) and keeps every row
 *    owner-scoped by construction.
 *
 * No foreign keys are declared, matching `prescription.prescriptions` in the
 * schema baseline (plain uuid columns, ownership and existence validated in the
 * service layer against the real catalog/pharmacist rows).
 */
import { MigrationInterface, QueryRunner } from 'typeorm';

export class PrescriptionProductivity1798000000000 implements MigrationInterface {
  name = 'PrescriptionProductivity1798000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE SCHEMA IF NOT EXISTS prescription`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS prescription.prescription_templates (
        template_id    uuid NOT NULL DEFAULT public.uuid_generate_v4(),
        pharmacist_id  uuid NOT NULL,
        pharmacy_id    uuid NOT NULL,
        name           character varying(120) NOT NULL,
        items          jsonb NOT NULL DEFAULT '[]'::jsonb,
        is_favorite    boolean NOT NULL DEFAULT false,
        archived_at    timestamp with time zone,
        last_used_at   timestamp with time zone,
        use_count      integer NOT NULL DEFAULT 0,
        created_at     timestamp with time zone NOT NULL DEFAULT now(),
        updated_at     timestamp with time zone NOT NULL DEFAULT now(),
        CONSTRAINT "PK_prescription_templates" PRIMARY KEY (template_id),
        CONSTRAINT "CHK_prescription_template_name_not_blank"
          CHECK (btrim(name) <> ''),
        CONSTRAINT "CHK_prescription_template_items_array"
          CHECK (jsonb_typeof(items) = 'array'),
        CONSTRAINT "CHK_prescription_template_use_count_nonneg"
          CHECK (use_count >= 0)
      )
    `);

    // A LIVE template's name is unique per owner. This is a partial unique
    // index rather than a table-level UNIQUE so archived rows drop out of the
    // constraint: after archiving "Cold / Adult", the pharmacist can create a
    // new template with the same name instead of hitting a ghost conflict.
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS
        "UQ_prescription_template_owner_live_name"
        ON prescription.prescription_templates (pharmacist_id, name)
        WHERE archived_at IS NULL
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_prescription_templates_pharmacist"
        ON prescription.prescription_templates (pharmacist_id)
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_prescription_templates_pharmacy"
        ON prescription.prescription_templates (pharmacy_id)
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_prescription_templates_owner_live"
        ON prescription.prescription_templates (pharmacist_id, archived_at, last_used_at DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_prescription_templates_owner_favorite"
        ON prescription.prescription_templates (pharmacist_id, is_favorite)
        WHERE archived_at IS NULL
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS prescription.pharmacist_favorite_medications (
        pharmacist_id  uuid NOT NULL,
        medication_id  uuid NOT NULL,
        created_at     timestamp with time zone NOT NULL DEFAULT now(),
        CONSTRAINT "PK_pharmacist_favorite_medications"
          PRIMARY KEY (pharmacist_id, medication_id)
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_pharmacist_favorite_medications_owner"
        ON prescription.pharmacist_favorite_medications (pharmacist_id, created_at DESC)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP TABLE IF EXISTS prescription.pharmacist_favorite_medications`,
    );
    await queryRunner.query(
      `DROP TABLE IF EXISTS prescription.prescription_templates`,
    );
  }
}
