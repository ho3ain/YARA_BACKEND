import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * BOOT-SWEEP-001/002 — system-driven workflow transitions must not violate
 * `workflow_transitions_actor_user_id_fkey`.
 *
 * `service_case.workflow_transitions.actor_user_id` was NOT NULL with a FK to
 * `auth.users`, but every system-driven lifecycle transition (acceptance
 * expiry, provider SLA breach, chat auto-close) uses the synthetic
 * SYSTEM_ACTOR UUID `00000000-0000-0000-0000-000000000001`, which is
 * deliberately NOT an auth.users row. Persisting it produced:
 *
 *   QueryFailedError: insert or update on table "workflow_transitions"
 *   violates foreign key constraint "workflow_transitions_actor_user_id_fkey"
 *
 * → HTTP 500 from `POST /consultation-lifecycle/admin/sweep`, an ERROR-level
 * "consultation lifecycle sweep failed; state left unchanged" line, and a
 * rolled-back sweep (no case could ever be auto-cancelled).
 *
 * A system action has NO human actor. This migration makes the column
 * nullable; the workflow service writes NULL for `actorKind === 'system'` and
 * keeps the verified actor id for patient/provider/admin transitions. The FK
 * is preserved, so any non-NULL actor_user_id is still guaranteed to be a
 * real user. No product/legal/provider value is invented.
 */
export class SystemActorAuditIntegrity1799900002006 implements MigrationInterface {
  private readonly table = 'service_case.workflow_transitions';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE ${this.table} ALTER COLUMN actor_user_id DROP NOT NULL`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Restoring NOT NULL needs a real user id on every row. For system rows use
    // the case owner (a real auth.users row, guaranteed by the case FK).
    // Orphan rows (case already removed) cannot satisfy the FK and are
    // dropped — they are audit rows for a case that no longer exists.
    await queryRunner.query(`
      UPDATE service_case.workflow_transitions wt
         SET actor_user_id = sc.owner_user_id
        FROM service_case.service_cases sc
       WHERE wt.case_id = sc.case_id AND wt.actor_user_id IS NULL
    `);
    await queryRunner.query(
      `DELETE FROM service_case.workflow_transitions WHERE actor_user_id IS NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE ${this.table} ALTER COLUMN actor_user_id SET NOT NULL`,
    );
  }
}
