import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Copy active legacy relationships only when NO historical Connection exists.
 * This does not fabricate consent: each migrated relationship stays locked until
 * its subject explicitly reviews and grants the current version/snapshot.
 */
export class RelationshipConsentAndLegacyBridge1799300000002 implements MigrationInterface {
  name = 'RelationshipConsentAndLegacyBridge1799300000002';

  async up(queryRunner: QueryRunner): Promise<void> {
    // The entity already declared this optional UI hint, but the preceding
    // Care Circle changes did not provide a database column for it.
    await queryRunner.query(`
      ALTER TABLE connections ADD COLUMN IF NOT EXISTS relationship_type varchar(50)
    `);
    // Never guess which duplicate active connection to keep. An operator must
    // reconcile duplicates before migration; no existing grants are overwritten.
    await queryRunner.query(`
      DO $$ BEGIN
        IF EXISTS (
          SELECT 1 FROM connections WHERE connection_type = 'caregiver' AND status = 'active'
          GROUP BY target_person_id, acceptor_account_id HAVING count(*) > 1
        ) THEN
          RAISE EXCEPTION 'Duplicate active caregiver connections require reconciliation';
        END IF;
      END $$
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_caregiver_active_subject_actor"
      ON connections (target_person_id, acceptor_account_id)
      WHERE connection_type = 'caregiver' AND status = 'active'
    `);
    await queryRunner.query(`
      INSERT INTO connections (
        requester_person_id, acceptor_account_id, acceptor_person_id, target_person_id,
        connection_type, relationship_type, permissions, status, created_at, revoked_at
      )
      SELECT pc.patient_id, c.user_id, pc.caregiver_id, pc.patient_id,
             'caregiver', 'legacy_migration', COALESCE(array_to_string(pc.permissions, ','), ''),
             'active', pc.created_at, NULL
        FROM user_profiles.patient_caregivers pc
        JOIN user_profiles.caregivers c ON c.caregiver_id = pc.caregiver_id
        JOIN user_profiles.patients p ON p.patient_id = pc.patient_id
       WHERE pc.deleted_at IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM connections conn
            WHERE conn.connection_type = 'caregiver'
              AND conn.acceptor_account_id = c.user_id
              AND (conn.target_person_id = pc.patient_id OR conn.requester_person_id = pc.patient_id
                   OR conn.target_person_id = p.user_id OR conn.requester_person_id = p.user_id)
         )
    `);
    await queryRunner.query(`
      CREATE TABLE user_profiles.relationship_consents (
        id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        relationship_id uuid NOT NULL REFERENCES connections(id) ON DELETE RESTRICT,
        subject_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        actor_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        revision integer NOT NULL CHECK (revision > 0),
        policy_version varchar(32) NOT NULL,
        permission_snapshot text[] NOT NULL,
        status varchar(16) NOT NULL CHECK (status IN ('granted', 'withdrawn', 'superseded')),
        granted_at timestamptz NOT NULL,
        revoked_at timestamptz,
        granted_by uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        revoked_by uuid REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_relationship_consent_revision" UNIQUE (relationship_id, revision),
        CONSTRAINT "CHK_relationship_consent_state" CHECK (
          (status = 'granted' AND revoked_at IS NULL AND revoked_by IS NULL)
          OR (status <> 'granted' AND revoked_at IS NOT NULL AND revoked_by IS NOT NULL)
        )
      )
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX "UQ_relationship_consent_current"
      ON user_profiles.relationship_consents (relationship_id) WHERE status = 'granted'
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    // Consent is evidence. A blind rollback must not erase it.
    await queryRunner.query(`
      DO $$ BEGIN
        IF EXISTS (SELECT 1 FROM user_profiles.relationship_consents) THEN
          RAISE EXCEPTION 'Refusing to drop recorded relationship consent evidence';
        END IF;
      END $$
    `);
    await queryRunner.query(`DROP TABLE user_profiles.relationship_consents`);
    await queryRunner.query(
      `DROP INDEX IF EXISTS "UQ_caregiver_active_subject_actor"`,
    );
    // Migrated Connections are intentionally retained: deleting live relationships
    // on rollback would be destructive and is not safely reversible.
  }
}
