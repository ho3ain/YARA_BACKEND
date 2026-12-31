import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Booking slot identity and catalog approval guard.
 *
 * Migration 1799900002048 seeded canonical rows as engineering_validated,
 * while booking/pricing/scheduling reads require product_approved. Those rows
 * are technical seeds, not authorization to charge or generate appointments.
 * This migration makes that distinction explicit without rewriting migration
 * history or approving any commercial values on the product's behalf.
 */
export class BookingSlotIdentityAndCatalogApprovalGuard1799900002051
  implements MigrationInterface
{
  name = 'BookingSlotIdentityAndCatalogApprovalGuard1799900002051';

  async up(queryRunner: QueryRunner): Promise<void> {
    // Booking availability is service-specific. Keep these columns nullable so
    // legacy/care-matching rows remain readable, but booking reads and writes
    // must require an exact service key instead of guessing from modality.
    await queryRunner.query(`
      ALTER TABLE care_matching.provider_availability_slots
        ADD COLUMN IF NOT EXISTS service_type_key varchar(80),
        ADD COLUMN IF NOT EXISTS location_id uuid
          REFERENCES booking.provider_locations(location_id) ON DELETE SET NULL
    `);
    await queryRunner.query(`
      ALTER TABLE care_matching.provider_availability_windows
        ADD COLUMN IF NOT EXISTS location_id uuid
          REFERENCES booking.provider_locations(location_id) ON DELETE SET NULL
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS ix_provider_slots_service
      ON care_matching.provider_availability_slots (provider_user_id, service_type_key, starts_at)
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS ix_provider_slots_location
      ON care_matching.provider_availability_slots (provider_user_id, location_id)
    `);

    // Do not silently delete or merge existing appointment capacity. A duplicate
    // identity needs an explicit data review before the constraint can be added.
    await queryRunner.query(`
      DO $$
      BEGIN
        IF EXISTS (
          SELECT 1
          FROM care_matching.provider_availability_slots
          GROUP BY provider_user_id, starts_at, ends_at
          HAVING count(*) > 1
        ) THEN
          RAISE EXCEPTION 'PROVIDER_SLOT_DUPLICATES_REQUIRE_REVIEW';
        END IF;
      END
      $$;
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_provider_availability_slots_identity
      ON care_matching.provider_availability_slots
        (provider_user_id, starts_at, ends_at)
    `);

    const canonicalKeys = [
      'in_person_visit',
      'in_person',
      'doctor_consultation',
      'specialist_review',
      'text_consultation',
    ];

    // Engineering validation is not product approval. Only rows left in that
    // exact state by the seed are returned to pending; approved/rejected rows
    // and all non-canonical catalog entries are left untouched.
    await queryRunner.query(
      `UPDATE service_case.service_types
       SET active = false,
           approval_status = 'awaiting_product_approval',
           validation_status = 'pending',
           effective_from = NULL,
           updated_at = now()
       WHERE key = ANY($1::text[])
         AND approval_status = 'engineering_validated'`,
      [canonicalKeys],
    );
    await queryRunner.query(
      `UPDATE service_case.pricing_configs pc
       SET active = false,
           approval_status = 'awaiting_product_approval',
           validation_status = 'pending',
           effective_from = NULL
       FROM service_case.service_types st
       WHERE st.service_type_id = pc.service_type_id
         AND st.key = ANY($1::text[])
         AND pc.approval_status = 'engineering_validated'`,
      [canonicalKeys],
    );
    await queryRunner.query(
      `UPDATE booking.service_scheduling_policies sp
       SET active = false,
           approval_status = 'awaiting_product_approval',
           validation_status = 'pending',
           effective_from = NULL,
           updated_at = now()
       FROM service_case.service_types st
       WHERE st.service_type_id = sp.service_type_id
         AND st.key = ANY($1::text[])
         AND sp.approval_status = 'engineering_validated'`,
      [canonicalKeys],
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    // Approval states cannot be reconstructed safely. Only remove the new
    // indexes/columns; never reactivate or re-approve catalog/commercial rows.
    await queryRunner.query(
      `DROP INDEX IF EXISTS care_matching.ix_provider_slots_service`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS care_matching.ix_provider_slots_location`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS care_matching.uq_provider_availability_slots_identity`,
    );
    await queryRunner.query(`
      ALTER TABLE care_matching.provider_availability_windows
        DROP COLUMN IF EXISTS location_id
    `);
    await queryRunner.query(`
      ALTER TABLE care_matching.provider_availability_slots
        DROP COLUMN IF EXISTS location_id,
        DROP COLUMN IF EXISTS service_type_key
    `);
  }
}
