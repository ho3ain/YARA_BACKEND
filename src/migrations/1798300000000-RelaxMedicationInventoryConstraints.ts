/**
 * Medication inventory constraint hardening (verification follow-up).
 *
 * 1. Zero stock is a real state: tracking may start while the patient is
 *    out of stock. The frozen wizard validation has always allowed
 *    quantity >= 0, but the baseline CHECK required initial_count >= 1,
 *    so a wizard-valid medication created offline with 0 units could
 *    never synchronize its inventory. The CHECK now requires >= 0.
 *
 * 2. refill_threshold is a warning level in whole units, not a subset of
 *    the stock registered so far ("warn at 30" while 10 are on hand is a
 *    legitimate configuration). The <= initial_count bound is removed;
 *    remaining_count keeps its <= initial_count bound because remaining
 *    units are by definition a subset of the units ever registered.
 *
 * 3. Backfill: inventories created before the event ledger existed
 *    (migration 1798200000000) have no events, so their patient-visible
 *    history cannot explain the current balance. One opening-balance
 *    `initial_setup` event is inserted per such inventory with
 *    delta = resulting = remaining_count at backfill time, tagged with a
 *    stable client_event_id so the migration is idempotent and the
 *    backfill is exactly reversible. Rows with zero remaining are
 *    skipped (a zero-delta event would violate the ledger CHECK and
 *    would add no information). No stock is double-counted: the event
 *    only records the already-existing balance; `remaining_count` on
 *    the inventory row is untouched.
 */
import { MigrationInterface, QueryRunner } from 'typeorm';

export class RelaxMedicationInventoryConstraints1798300000000
  implements MigrationInterface
{
  name = 'RelaxMedicationInventoryConstraints1798300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE medication.medication_inventory DROP CONSTRAINT IF EXISTS "CHK_medication_inventory_initial_positive"`,
    );
    await queryRunner.query(
      `ALTER TABLE medication.medication_inventory ADD CONSTRAINT "CHK_medication_inventory_initial_nonnegative" CHECK (initial_count >= 0)`,
    );
    await queryRunner.query(
      `ALTER TABLE medication.medication_inventory DROP CONSTRAINT IF EXISTS "CHK_medication_inventory_threshold_range"`,
    );
    await queryRunner.query(
      `ALTER TABLE medication.medication_inventory ADD CONSTRAINT "CHK_medication_inventory_threshold_range" CHECK (refill_threshold >= 0)`,
    );

    await queryRunner.query(`
      INSERT INTO medication.medication_inventory_events (
        inventory_id,
        patient_medication_id,
        client_event_id,
        event_type,
        quantity_delta,
        resulting_remaining_count,
        note
      )
      SELECT
        inv.inventory_id,
        inv.patient_medication_id,
        'backfill:1798300000000',
        'initial_setup',
        inv.remaining_count,
        inv.remaining_count,
        'Opening balance for inventory created before the event ledger existed'
      FROM medication.medication_inventory inv
      WHERE inv.remaining_count > 0
        AND NOT EXISTS (
          SELECT 1
          FROM medication.medication_inventory_events e
          WHERE e.inventory_id = inv.inventory_id
        )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM medication.medication_inventory_events WHERE client_event_id = 'backfill:1798300000000'`,
    );
    // Restoring the stricter CHECKs fails if relaxed data (zero initial
    // stock or a threshold above initial_count) was written in the
    // meantime; resolve such rows before downgrading.
    await queryRunner.query(
      `ALTER TABLE medication.medication_inventory DROP CONSTRAINT IF EXISTS "CHK_medication_inventory_threshold_range"`,
    );
    await queryRunner.query(
      `ALTER TABLE medication.medication_inventory ADD CONSTRAINT "CHK_medication_inventory_threshold_range" CHECK ((refill_threshold >= 0) AND (refill_threshold <= initial_count))`,
    );
    await queryRunner.query(
      `ALTER TABLE medication.medication_inventory DROP CONSTRAINT IF EXISTS "CHK_medication_inventory_initial_nonnegative"`,
    );
    await queryRunner.query(
      `ALTER TABLE medication.medication_inventory ADD CONSTRAINT "CHK_medication_inventory_initial_positive" CHECK (initial_count >= 1)`,
    );
  }
}
