import { MigrationInterface, QueryRunner } from 'typeorm';

/** Schema compatibility only. No legal approval, purpose, wording or scope is
 * created. Product approval never substitutes for legal consent approval. */
export class ConsentPolicyApprovalCompatibility1799900002012 implements MigrationInterface {
  name = 'ConsentPolicyApprovalCompatibility1799900002012';
  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE service_case.service_policies
      DROP CONSTRAINT chk_service_policies_approval_status`);
    await q.query(`ALTER TABLE service_case.service_policies
      ADD CONSTRAINT chk_service_policies_approval_status CHECK (
        approval_status IN ('awaiting_product_approval','engineering_validated','product_approved','rejected')
        OR (key='consent' AND approval_status IN ('awaiting_legal_approval','legal_approved'))
      )`);
  }
  async down(q: QueryRunner): Promise<void> {
    // Never rewrite genuine later approval evidence to make a rollback pass.
    const rows = (await q.query(`SELECT count(*)::int AS count
      FROM service_case.service_policies WHERE approval_status IN ('awaiting_legal_approval','legal_approved')`)) as {
      count: number;
    }[];
    if (rows[0].count > 0)
      throw new Error(
        'CONSENT_LEGAL_STATUS_REQUIRES_EXPLICIT_ROLLBACK_RECONCILIATION',
      );
    await q.query(
      `ALTER TABLE service_case.service_policies DROP CONSTRAINT chk_service_policies_approval_status`,
    );
    await q.query(`ALTER TABLE service_case.service_policies ADD CONSTRAINT chk_service_policies_approval_status
      CHECK (approval_status IN ('awaiting_product_approval','engineering_validated','product_approved','rejected'))`);
  }
}
