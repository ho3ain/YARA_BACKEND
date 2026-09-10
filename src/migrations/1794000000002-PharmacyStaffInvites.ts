import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * OPS-062 — pharmacy staff invites (mirror of the caregiver-invite pattern,
 * REUSING the existing connection_requests code/expiry machinery — NOT a
 * third token mechanism):
 *
 *  - token: opaque 16-byte base64url (ConnectionCodeService.generateQrRef),
 *    stored ONLY as SHA-256 (ConnectionCodeService.hash) — non-guessable,
 *    single-use (status flip gated on 'pending'), expiring.
 *  - `owner` is deliberately NOT invitable — ownership transfers through the
 *    OPS-012 governed path, never through a self-serve invite token.
 *  - Permission `pharmacy.staff.manage` seeded to the `pharmacist` role
 *    (additive, disclosed). The pharmacist's OWN active membership remains
 *    an independent server-side gate — the permission never widens scope
 *    beyond the actor's own organization.
 */
export class PharmacyStaffInvites1794000000002 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS organization.staff_invites (
         invite_id     uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
         organization_id uuid NOT NULL REFERENCES organization.organization(org_id) ON DELETE CASCADE,
         email         varchar(255) NOT NULL,
         token_hash    varchar(64) NOT NULL UNIQUE,
         role_in_org   varchar(30) NOT NULL,
         status        varchar(30) NOT NULL DEFAULT 'pending',
         invited_by    uuid NOT NULL,
         expires_at    timestamptz NOT NULL,
         accepted_at   timestamptz,
         accepted_by   uuid,
         created_at    timestamptz NOT NULL DEFAULT now(),
         updated_at    timestamptz NOT NULL DEFAULT now(),
         CONSTRAINT CHK_staff_invites_role
           CHECK ("role_in_org" IN ('pharmacist', 'staff')),
         CONSTRAINT CHK_staff_invites_status
           CHECK ("status" IN ('pending', 'accepted', 'revoked', 'expired'))
       )`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS IX_staff_invites_org_status
         ON organization.staff_invites ("organization_id", "status")`,
    );
    await queryRunner.query(
      `INSERT INTO auth.permissions (code, description)
       VALUES ('pharmacy.staff.manage',
               'Manage staff invites and membership for the actor''s OWN pharmacy organization (membership scope still enforced server-side)')
       ON CONFLICT (code) DO NOTHING`,
    );
    await queryRunner.query(
      `INSERT INTO auth.role_permissions (role, permission_id)
       SELECT 'pharmacist', permission_id FROM auth.permissions
       WHERE code = 'pharmacy.staff.manage'
       ON CONFLICT DO NOTHING`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM auth.role_permissions
       WHERE permission_id = (SELECT permission_id FROM auth.permissions WHERE code = 'pharmacy.staff.manage')
         AND role = 'pharmacist'`,
    );
    await queryRunner.query(
      `DELETE FROM auth.permissions WHERE code = 'pharmacy.staff.manage'`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS organization.staff_invites`);
  }
}
