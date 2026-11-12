/**
 * OPS-012 — Organization + membership foundation.
 *
 * The authorization boundary becomes expressible in data: an organization is
 * the tenant scope, membership is the actor→tenant relation. Three tables in
 * a dedicated `organization` schema:
 *
 *   organization          — kind pharmacy | support_team | clinic
 *   organization_member   — UNIQUE(organization_id, user_id), role_in_org,
 *                           status active|suspended, invited_by, joined_at,
 *                           ended_at (set on removal; the row is history)
 *   organization_unit     — the branch placeholder for future scoping
 *
 * Backfill (the roadmap-mandated mirror of today's single-owner world):
 *   - every pharmacy row gets an organization (org_id reused from the
 *     pharmacy's own uuid ONLY for the backfill — deterministic, idempotent,
 *     and 1:1 by construction; organizations created through the API mint
 *     their own ids);
 *   - every pharmacy owner becomes an active `owner` member via
 *     pharmacists.user_id (owner_pharmacist_id points at pharmacist_id, and
 *     membership speaks user identity);
 *   - `pharmacies.organization_id` is set and kept NULL-able + UNIQUE — the
 *     professional profile stays a profile; the org is the authz boundary.
 *   - `Pharmacist.pharmacy_id` and `Pharmacy.owner_pharmacist_id` remain
 *     read-only deprecated compat paths (retired by a later step).
 *
 * Also seeds the step's permission: `org.member.manage` → `admin`.
 */
import { MigrationInterface, QueryRunner } from 'typeorm';

export class OrganizationFoundation1790000000002 implements MigrationInterface {
  name = 'OrganizationFoundation1790000000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE SCHEMA IF NOT EXISTS organization`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS organization.organization (
        org_id      uuid NOT NULL DEFAULT uuid_generate_v4(),
        kind        varchar(30) NOT NULL,
        name        varchar(150) NOT NULL,
        status      varchar(30) NOT NULL DEFAULT 'active',
        timezone    varchar(64),
        verified_at timestamptz,
        created_at  timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT PK_organization PRIMARY KEY (org_id),
        CONSTRAINT CHK_organization_kind CHECK (kind IN ('pharmacy', 'support_team', 'clinic')),
        CONSTRAINT CHK_organization_name_nonempty CHECK (LENGTH(name) > 0)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS organization.organization_member (
        member_id       uuid NOT NULL DEFAULT uuid_generate_v4(),
        organization_id uuid NOT NULL,
        user_id         uuid NOT NULL,
        role_in_org     varchar(30) NOT NULL,
        status          varchar(30) NOT NULL DEFAULT 'active',
        invited_by      uuid,
        joined_at       timestamptz NOT NULL DEFAULT now(),
        ended_at        timestamptz,
        CONSTRAINT PK_organization_member PRIMARY KEY (member_id),
        CONSTRAINT UQ_organization_member_org_user UNIQUE (organization_id, user_id),
        CONSTRAINT CHK_organization_member_status CHECK (status IN ('active', 'suspended')),
        CONSTRAINT CHK_organization_member_role CHECK (role_in_org IN ('owner', 'pharmacist', 'staff', 'agent', 'supervisor', 'admin')),
        CONSTRAINT FK_organization_member_org
          FOREIGN KEY (organization_id) REFERENCES organization.organization(org_id) ON DELETE CASCADE,
        CONSTRAINT FK_organization_member_user
          FOREIGN KEY (user_id) REFERENCES auth.users(user_id)
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS IX_organization_member_user_status
        ON organization.organization_member (user_id, status)
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS IX_organization_member_org_role
        ON organization.organization_member (organization_id, role_in_org)
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS organization.organization_unit (
        unit_id         uuid NOT NULL DEFAULT uuid_generate_v4(),
        organization_id uuid NOT NULL,
        name            varchar(150) NOT NULL,
        created_at      timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT PK_organization_unit PRIMARY KEY (unit_id),
        CONSTRAINT CHK_organization_unit_name_nonempty CHECK (LENGTH(name) > 0),
        CONSTRAINT FK_organization_unit_org
          FOREIGN KEY (organization_id) REFERENCES organization.organization(org_id) ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS IX_organization_unit_org
        ON organization.organization_unit (organization_id)
    `);

    // pharmacies ↔ organization link (nullable until backfill; UNIQUE: one org per pharmacy).
    await queryRunner.query(`
      ALTER TABLE pharmacy.pharmacies
        ADD COLUMN IF NOT EXISTS organization_id uuid
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS UQ_pharmacies_organization
        ON pharmacy.pharmacies (organization_id)
    `);
    await queryRunner.query(`
      ALTER TABLE pharmacy.pharmacies
        ADD CONSTRAINT FK_pharmacies_organization
          FOREIGN KEY (organization_id)
          REFERENCES organization.organization(org_id)
    `);

    // Backfill 1: one organization per pharmacy (org_id = pharmacy_id for the
    // backfilled rows — deterministic and idempotent).
    await queryRunner.query(`
      INSERT INTO organization.organization (org_id, kind, name, status)
      SELECT p.pharmacy_id, 'pharmacy', p.name, 'active'
        FROM pharmacy.pharmacies p
       WHERE NOT EXISTS (
         SELECT 1 FROM organization.organization o WHERE o.org_id = p.pharmacy_id
       )
    `);
    await queryRunner.query(`
      UPDATE pharmacy.pharmacies p
         SET organization_id = p.pharmacy_id
       WHERE p.organization_id IS NULL
         AND EXISTS (
           SELECT 1 FROM organization.organization o WHERE o.org_id = p.pharmacy_id
         )
    `);

    // Backfill 2: the owner becomes the founding `owner` member (user identity
    // via pharmacists.user_id — owner_pharmacist_id is a pharmacist_id).
    await queryRunner.query(`
      INSERT INTO organization.organization_member
        (organization_id, user_id, role_in_org, status, invited_by)
      SELECT p.organization_id, ph.user_id, 'owner', 'active', ph.user_id
        FROM pharmacy.pharmacies p
        JOIN user_profiles.pharmacists ph ON ph.pharmacist_id = p.owner_pharmacist_id
       WHERE p.organization_id IS NOT NULL
         AND p.owner_pharmacist_id IS NOT NULL
      ON CONFLICT (organization_id, user_id) DO NOTHING
    `);

    // Seed this step's permission (data migration — the reference grant).
    await queryRunner.query(`
      INSERT INTO auth.permissions (code, description)
      VALUES ('org.member.manage',
              'Manage an organization''s members: add, suspend, remove (admin/organizations surface)')
      ON CONFLICT (code) DO NOTHING
    `);
    await queryRunner.query(`
      INSERT INTO auth.role_permissions (role, permission_id)
      SELECT 'admin', permission_id FROM auth.permissions WHERE code = 'org.member.manage'
      ON CONFLICT (role, permission_id) DO NOTHING
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM auth.role_permissions WHERE permission_id = (SELECT permission_id FROM auth.permissions WHERE code = 'org.member.manage')`,
    );
    await queryRunner.query(
      `DELETE FROM auth.permissions WHERE code = 'org.member.manage'`,
    );
    await queryRunner.query(`DELETE FROM organization.organization_member`);
    await queryRunner.query(`DELETE FROM organization.organization_unit`);
    await queryRunner.query(`DELETE FROM organization.organization`);
    await queryRunner.query(
      `ALTER TABLE pharmacy.pharmacies DROP CONSTRAINT IF EXISTS FK_pharmacies_organization`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS pharmacy.UQ_pharmacies_organization`,
    );
    await queryRunner.query(
      `ALTER TABLE pharmacy.pharmacies DROP COLUMN IF EXISTS organization_id`,
    );
    await queryRunner.query(
      `DROP TABLE IF EXISTS organization.organization_unit`,
    );
    await queryRunner.query(
      `DROP TABLE IF EXISTS organization.organization_member`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS organization.organization`);
    await queryRunner.query(`DROP SCHEMA IF EXISTS organization`);
  }
}
