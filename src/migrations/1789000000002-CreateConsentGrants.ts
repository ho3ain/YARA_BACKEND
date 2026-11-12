/**
 * SET-013: per-purpose consent state.
 *
 * `auth.users.terms_*` keeps describing the single terms acceptance (it is read
 * by onboarding and must keep working). This table adds what it cannot express:
 * four independently grantable purposes, each with the policy text version the
 * user acted on, when it changed, and where the change came from.
 *
 * No back-fill of HEALTH_DATA/ANALYTICS/SURVEY rows: an absent row means
 * "never granted" and the client renders that as OFF, which is the honest state
 * for a user who was never asked. ESSENTIAL rows are not inserted either — the
 * service returns it as a permanently granted, locked entry rather than
 * storing a fact that can never change.
 */
import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateConsentGrants1789000000002 implements MigrationInterface {
  name = 'CreateConsentGrants1789000000002';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS user_profiles.consent_grants (
        consent_id     uuid NOT NULL DEFAULT uuid_generate_v4(),
        user_id        uuid NOT NULL,
        purpose        varchar(32) NOT NULL,
        granted        boolean NOT NULL DEFAULT false,
        policy_version varchar(32) NOT NULL,
        source         varchar(24) NOT NULL,
        granted_at     timestamptz,
        withdrawn_at   timestamptz,
        created_at     timestamptz NOT NULL DEFAULT now(),
        updated_at     timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT PK_consent_grants PRIMARY KEY (consent_id),
        CONSTRAINT UQ_consent_grants_user_purpose UNIQUE (user_id, purpose),
        CONSTRAINT FK_consent_grants_user
          FOREIGN KEY (user_id) REFERENCES auth.users(user_id) ON DELETE CASCADE,
        CONSTRAINT CHK_consent_grants_purpose
          CHECK (purpose IN ('essential','analytics','survey','health_data')),
        CONSTRAINT CHK_consent_grants_source
          CHECK (source IN ('settings','onboarding','system_migration'))
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_consent_grants_user
        ON user_profiles.consent_grants (user_id)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP TABLE IF EXISTS user_profiles.consent_grants`,
    );
  }
}
