import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * PHR Phase-3 — race-safe "no duplicate PENDING staff invite" enforcement.
 *
 * The service pre-checks for an existing pending invite, but a pre-check
 * alone cannot stop two concurrent POST /pharmacy/staff/invite calls from
 * both inserting. This ADDITIVE migration creates a partial UNIQUE index on
 * (organization_id, email) WHERE status = 'pending', so the database decides
 * the race; the service maps the unique violation (23505) to the same 409
 * STAFF_INVITE_ALREADY_PENDING the pre-check produces.
 *
 * Non-pending rows (accepted/revoked/expired) are unaffected: a new invite
 * for the same email stays possible after the old one leaves the pending
 * state. No table, column or row is modified or removed.
 */
export class StaffInvitePendingUnique1796000000000
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS UX_staff_invites_org_email_pending
         ON organization.staff_invites (organization_id, email)
         WHERE status = 'pending'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS organization."UX_staff_invites_org_email_pending"`,
    );
  }
}
