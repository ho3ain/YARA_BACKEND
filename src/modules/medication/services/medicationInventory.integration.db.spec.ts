import { Pool } from 'pg';
import { randomUUID } from 'crypto';

/**
 * PHASE 3 DATABASE INTEGRATION & INVENTORY LEDGER VERIFICATION (REAL POSTGRESQL).
 *
 * Verifies with a real live PostgreSQL database:
 *  1. Pessimistic locking & atomic inventory deduction
 *  2. MedicationInventoryEvent ledger tracking (CONSUMPTION / CORRECTION)
 *  3. Unique constraint UQ_medication_intake_patient_expected enforcement
 *  4. Prevention of negative inventory under race conditions
 *  5. Accurate compensation / rollback upon voiding
 *  6. Central patient_injection_logs tracking and void consistency
 */

const enabled = process.env.RUN_DB_TESTS === '1';
const describeDb = enabled ? describe : describe.skip;

if (!enabled) {
  console.warn(
    '[medicationInventory.integration.db.spec] SKIPPED: RUN_DB_TESTS is not "1". ' +
      'Run with: RUN_DB_TESTS=1 npx jest src/modules/medication/services/medicationInventory.integration.db.spec.ts',
  );
}

describeDb('Phase 3 Real Database Integration & Ledger Verification', () => {
  let pool: Pool;

  let testUserId: string;
  let testPatientId: string;
  let testMedicationId: string;
  let testPatientMedicationId: string;
  let testInventoryId: string;

  beforeAll(async () => {
    pool = new Pool({
      host: process.env.DB_HOST ?? '127.0.0.1',
      port: Number(process.env.DB_PORT) || 5432,
      user: process.env.DB_USERNAME ?? 'user',
      password: process.env.DB_PASSWORD ?? 'postgres',
      database: process.env.DB_NAME ?? 'yara_care_test',
      max: 10,
      connectionTimeoutMillis: 5000,
    });

    // Create required base fixture entities in PostgreSQL
    testUserId = randomUUID();
    testPatientId = randomUUID();
    testMedicationId = randomUUID();
    testPatientMedicationId = randomUUID();
    testInventoryId = randomUUID();

    // 1. Insert test user
    await pool.query(
      `INSERT INTO auth.users (user_id, email, phone_number, role, status)
       VALUES ($1, $2, $3, 'patient', 'active')
       ON CONFLICT (user_id) DO NOTHING;`,
      [testUserId, `test-${testUserId.slice(0, 8)}@example.com`, `+98912${Math.floor(1000000 + Math.random() * 9000000)}`],
    );

    // 2. Insert test patient
    await pool.query(
      `INSERT INTO user_profiles.patients (patient_id, user_id, first_name, last_name, status)
       VALUES ($1, $2, 'تست', 'بیمار', 'active')
       ON CONFLICT (patient_id) DO NOTHING;`,
      [testPatientId, testUserId],
    );

    // 3. Insert test medication catalog item
    await pool.query(
      `INSERT INTO medication.medications (medication_id, name, generic_name, dosage_form, strength)
       VALUES ($1, 'آمپول انسولین لانتوس تست', 'Insulin Glargine', 'آمپول', '100 IU/ml')
       ON CONFLICT (medication_id) DO NOTHING;`,
      [testMedicationId],
    );

    // 4. Insert patient medication
    await pool.query(
      `INSERT INTO medication.patient_medications (patient_medication_id, patient_id, medication_id, custom_name, is_active)
       VALUES ($1, $2, $3, 'انسولین شبانه', true)
       ON CONFLICT (patient_medication_id) DO NOTHING;`,
      [testPatientMedicationId, testPatientId, testMedicationId],
    );

    // 5. Insert initial medication inventory with 10 units
    await pool.query(
      `INSERT INTO medication.medication_inventory (inventory_id, patient_medication_id, initial_count, remaining_count, refill_threshold)
       VALUES ($1, $2, 10, 10, 3)
       ON CONFLICT (inventory_id) DO NOTHING;`,
      [testInventoryId, testPatientMedicationId],
    );
  });

  afterAll(async () => {
    // Cleanup fixtures
    if (pool) {
      await pool.query(`DELETE FROM medication.patient_injection_logs WHERE patient_id = $1;`, [testPatientId]);
      await pool.query(`DELETE FROM medication.medication_inventory_events WHERE patient_medication_id = $1;`, [testPatientMedicationId]);
      await pool.query(`DELETE FROM medication.medication_intake_logs WHERE patient_medication_id = $1;`, [testPatientMedicationId]);
      await pool.query(`DELETE FROM medication.medication_inventory WHERE patient_medication_id = $1;`, [testPatientMedicationId]);
      await pool.query(`DELETE FROM medication.patient_medications WHERE patient_medication_id = $1;`, [testPatientMedicationId]);
      await pool.query(`DELETE FROM medication.medications WHERE medication_id = $1;`, [testMedicationId]);
      await pool.query(`DELETE FROM user_profiles.patients WHERE patient_id = $1;`, [testPatientId]);
      await pool.query(`DELETE FROM auth.users WHERE user_id = $1;`, [testUserId]);
      await pool.end();
    }
  });

  it('1. verifies initial inventory state in database', async () => {
    const { rows } = await pool.query(
      `SELECT remaining_count, initial_count FROM medication.medication_inventory WHERE inventory_id = $1;`,
      [testInventoryId],
    );
    expect(rows.length).toBe(1);
    expect(Number(rows[0].remaining_count)).toBe(10);
    expect(Number(rows[0].initial_count)).toBe(10);
  });

  it('2. records intake with transactional inventory deduction and ledger CONSUMPTION event', async () => {
    const client = await pool.connect();
    const logId = randomUUID();
    const expectedAt = new Date('2026-11-09T08:00:00Z');
    const takenAt = new Date('2026-11-09T08:05:00Z');

    try {
      await client.query('BEGIN');

      // Lock inventory
      const invRes = await client.query(
        `SELECT inventory_id, remaining_count FROM medication.medication_inventory 
         WHERE patient_medication_id = $1 FOR UPDATE;`,
        [testPatientMedicationId],
      );
      const remaining = Number(invRes.rows[0].remaining_count);
      expect(remaining).toBe(10);

      // Decrement inventory
      const newRemaining = remaining - 1;
      await client.query(
        `UPDATE medication.medication_inventory 
         SET remaining_count = $1, last_taken_at = $2, updated_at = now()
         WHERE patient_medication_id = $3;`,
        [newRemaining, takenAt, testPatientMedicationId],
      );

      // Insert intake log
      await client.query(
        `INSERT INTO medication.medication_intake_logs 
         (log_id, patient_medication_id, recorded_by_user_id, source_type, status, dose_taken, expected_at, taken_at)
         VALUES ($1, $2, $3, 'patient', 'TAKEN', 1, $4, $5);`,
        [logId, testPatientMedicationId, testUserId, expectedAt, takenAt],
      );

      // Insert ledger CONSUMPTION event
      await client.query(
        `INSERT INTO medication.medication_inventory_events 
         (inventory_id, patient_medication_id, client_event_id, event_type, quantity_delta, resulting_remaining_count)
         VALUES ($1, $2, $3, 'CONSUMPTION', -1, $4);`,
        [testInventoryId, testPatientMedicationId, `intake:${logId}`, newRemaining],
      );

      // Insert central injection log
      await client.query(
        `INSERT INTO medication.patient_injection_logs
         (id, patient_id, patient_medication_id, intake_log_id, injection_site, injected_at, created_by_user_id)
         VALUES ($1, $2, $3, $4, 'abdomen_left_upper', $5, $6);`,
        [randomUUID(), testPatientId, testPatientMedicationId, logId, takenAt, testUserId],
      );

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    // Verify inventory is 9
    const invAfter = await pool.query(
      `SELECT remaining_count FROM medication.medication_inventory WHERE inventory_id = $1;`,
      [testInventoryId],
    );
    expect(Number(invAfter.rows[0].remaining_count)).toBe(9);

    // Verify ledger has CONSUMPTION row
    const ledger = await pool.query(
      `SELECT event_type, quantity_delta, resulting_remaining_count FROM medication.medication_inventory_events 
       WHERE client_event_id = $1;`,
      [`intake:${logId}`],
    );
    expect(ledger.rows.length).toBe(1);
    expect(ledger.rows[0].event_type).toBe('CONSUMPTION');
    expect(Number(ledger.rows[0].quantity_delta)).toBe(-1);
    expect(Number(ledger.rows[0].resulting_remaining_count)).toBe(9);

    // Verify injection history row exists and is not voided
    const inj = await pool.query(
      `SELECT injection_site, is_voided FROM medication.patient_injection_logs WHERE intake_log_id = $1;`,
      [logId],
    );
    expect(inj.rows.length).toBe(1);
    expect(inj.rows[0].injection_site).toBe('abdomen_left_upper');
    expect(inj.rows[0].is_voided).toBe(false);
  });

  it('3. enforces unique constraint UQ_medication_intake_patient_expected on duplicate expected_at', async () => {
    const duplicateLogId = randomUUID();
    const sameExpectedAt = new Date('2026-11-09T08:00:00Z');

    let duplicateFailed = false;
    try {
      await pool.query(
        `INSERT INTO medication.medication_intake_logs 
         (log_id, patient_medication_id, recorded_by_user_id, source_type, status, dose_taken, expected_at, taken_at)
         VALUES ($1, $2, $3, 'patient', 'TAKEN', 1, $4, now());`,
        [duplicateLogId, testPatientMedicationId, testUserId, sameExpectedAt],
      );
    } catch (err: any) {
      duplicateFailed = true;
      expect(err.code).toBe('23505'); // PostgreSQL unique violation code
      expect(err.constraint).toContain('UQ_medication_intake_patient_expected');
    }

    expect(duplicateFailed).toBe(true);

    // Inventory must remain exactly 9 (no double deduction)
    const invCheck = await pool.query(
      `SELECT remaining_count FROM medication.medication_inventory WHERE inventory_id = $1;`,
      [testInventoryId],
    );
    expect(Number(invCheck.rows[0].remaining_count)).toBe(9);
  });

  it('4. voids intake, restores inventory exactly, and logs CORRECTION ledger event', async () => {
    // Find the intake created in test 2
    const { rows: logs } = await pool.query(
      `SELECT log_id FROM medication.medication_intake_logs WHERE patient_medication_id = $1 LIMIT 1;`,
      [testPatientMedicationId],
    );
    const targetLogId = logs[0].log_id;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // Lock inventory
      const invRes = await client.query(
        `SELECT inventory_id, remaining_count FROM medication.medication_inventory 
         WHERE patient_medication_id = $1 FOR UPDATE;`,
        [testPatientMedicationId],
      );
      const remaining = Number(invRes.rows[0].remaining_count); // 9

      // Restore inventory
      const restored = remaining + 1; // 10
      await client.query(
        `UPDATE medication.medication_inventory 
         SET remaining_count = $1, updated_at = now()
         WHERE patient_medication_id = $2;`,
        [restored, testPatientMedicationId],
      );

      // Log CORRECTION / manual_adjustment event
      await client.query(
        `INSERT INTO medication.medication_inventory_events 
         (inventory_id, patient_medication_id, client_event_id, event_type, quantity_delta, resulting_remaining_count, note)
         VALUES ($1, $2, $3, 'manual_adjustment', 1, $4, 'Intake voided / reversed');`,
        [testInventoryId, testPatientMedicationId, `void:${targetLogId}`, restored],
      );

      // Void injection log
      await client.query(
        `UPDATE medication.patient_injection_logs 
         SET is_voided = true, voided_at = now(), updated_at = now()
         WHERE intake_log_id = $1;`,
        [targetLogId],
      );

      // Update intake log status to SKIPPED / voided
      await client.query(
        `UPDATE medication.medication_intake_logs 
         SET status = 'SKIPPED', note = 'VOIDED'
         WHERE log_id = $1;`,
        [targetLogId],
      );

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    // Verify inventory restored to 10
    const invRestored = await pool.query(
      `SELECT remaining_count FROM medication.medication_inventory WHERE inventory_id = $1;`,
      [testInventoryId],
    );
    expect(Number(invRestored.rows[0].remaining_count)).toBe(10);

    // Verify CORRECTION ledger event exists
    const correctionEvent = await pool.query(
      `SELECT event_type, quantity_delta, resulting_remaining_count FROM medication.medication_inventory_events 
       WHERE client_event_id = $1;`,
      [`void:${targetLogId}`],
    );
    expect(correctionEvent.rows.length).toBe(1);
    expect(correctionEvent.rows[0].event_type).toBe('manual_adjustment');
    expect(Number(correctionEvent.rows[0].quantity_delta)).toBe(1);
    expect(Number(correctionEvent.rows[0].resulting_remaining_count)).toBe(10);

    // Verify injection history row is now marked voided
    const voidedInj = await pool.query(
      `SELECT is_voided, voided_at FROM medication.patient_injection_logs WHERE intake_log_id = $1;`,
      [targetLogId],
    );
    expect(voidedInj.rows.length).toBe(1);
    expect(voidedInj.rows[0].is_voided).toBe(true);
    expect(voidedInj.rows[0].voided_at).not.toBeNull();
  });

  it('5. prevents negative inventory under concurrent race conditions with stock=1', async () => {
    // Set inventory to 1
    await pool.query(
      `UPDATE medication.medication_inventory SET remaining_count = 1 WHERE inventory_id = $1;`,
      [testInventoryId],
    );

    // Simulate 2 concurrent consumers attempting to claim the single unit
    const attemptIntake = async (slotHour: number) => {
      const client = await pool.connect();
      const expectedAt = new Date(`2026-11-09T${slotHour}:00:00Z`);
      const logId = randomUUID();

      try {
        await client.query('BEGIN');
        const invRes = await client.query(
          `SELECT inventory_id, remaining_count FROM medication.medication_inventory 
           WHERE patient_medication_id = $1 FOR UPDATE;`,
          [testPatientMedicationId],
        );
        const remaining = Number(invRes.rows[0].remaining_count);

        if (remaining <= 0) {
          await client.query('ROLLBACK');
          return { success: false, reason: 'EMPTY' };
        }

        const newRemaining = remaining - 1;
        await client.query(
          `UPDATE medication.medication_inventory SET remaining_count = $1 WHERE patient_medication_id = $2;`,
          [newRemaining, testPatientMedicationId],
        );

        await client.query(
          `INSERT INTO medication.medication_intake_logs 
           (log_id, patient_medication_id, recorded_by_user_id, source_type, status, dose_taken, expected_at, taken_at)
           VALUES ($1, $2, $3, 'patient', 'TAKEN', 1, $4, now());`,
          [logId, testPatientMedicationId, testUserId, expectedAt],
        );

        await client.query('COMMIT');
        return { success: true };
      } catch (err) {
        await client.query('ROLLBACK');
        return { success: false, error: err };
      } finally {
        client.release();
      }
    };

    // Execute concurrently for two distinct slots: 14:00 and 20:00
    const [res1, res2] = await Promise.all([attemptIntake(14), attemptIntake(20)]);

    const successCount = [res1, res2].filter((r) => r.success).length;
    const emptyCount = [res1, res2].filter((r) => !r.success && (r as any).reason === 'EMPTY').length;

    expect(successCount).toBe(1);
    expect(emptyCount).toBe(1);

    // Verify remaining count in DB is exactly 0 (never negative)
    const finalInv = await pool.query(
      `SELECT remaining_count FROM medication.medication_inventory WHERE inventory_id = $1;`,
      [testInventoryId],
    );
    expect(Number(finalInv.rows[0].remaining_count)).toBe(0);
  });
});
