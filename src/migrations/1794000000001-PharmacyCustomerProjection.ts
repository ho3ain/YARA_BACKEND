import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * OPS-061 — pharmacy↔customer relationship projection (additive only):
 *
 * Seeds the `pharmacy.customer.pii.read` permission. The roadmap names this
 * exact permission but it did NOT exist in `auth.permissions` (verified by
 * query — the registry had no pharmacy.* / customer.* codes). Granted to
 * the `pharmacist` role; membership in a pharmacy organization remains an
 * INDEPENDENT gate enforced in the service — the permission alone never
 * widens scope, it only allows PII fields for the actor's OWN pharmacy
 * customers. Mirrors the support.* seeding pattern (1792000000002).
 *
 * ROADMAP DEVIATION (verified, not invented): the roadmap suggested a
 * composite index `prescriptions (pharmacy_id, patient_id)` (+covering for
 * "new customers since"). Query-plan evidence on Postgres 17 (EXPLAIN with
 * 6k and 120k-row fixtures across 61 pharmacies, before/after in the same
 * transaction) shows the planner ALWAYS picks the existing standalone
 * `pharmacy_id` bitmap index for the customer-projection workload
 * (`WHERE pharmacy_id = $1 GROUP BY patient_id ORDER BY MAX(created_at)
 * DESC`) — the composite never won the plan at either scale, so it is NOT
 * added (no unjustified write cost). Recorded in the OPS-061 report;
 * revisit only with production-scale evidence.
 */
export class PharmacyCustomerProjection1794000000001 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `INSERT INTO auth.permissions (code, description)
       VALUES ('pharmacy.customer.pii.read',
               'Read customer identity (name) for the actor''s OWN pharmacy customers (membership still enforced server-side)')
       ON CONFLICT (code) DO NOTHING`,
    );
    await queryRunner.query(
      `INSERT INTO auth.role_permissions (role, permission_id)
       SELECT 'pharmacist', permission_id FROM auth.permissions
       WHERE code = 'pharmacy.customer.pii.read'
       ON CONFLICT DO NOTHING`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM auth.role_permissions
       WHERE permission_id = (SELECT permission_id FROM auth.permissions WHERE code = 'pharmacy.customer.pii.read')
         AND role = 'pharmacist'`,
    );
    await queryRunner.query(
      `DELETE FROM auth.permissions WHERE code = 'pharmacy.customer.pii.read'`,
    );
  }
}
