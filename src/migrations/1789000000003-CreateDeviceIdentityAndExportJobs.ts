/**
 * GUEST-001 / EXPORT-001 / SEC-001.
 *
 * auth.user_security_settings
 *   1:1 with the account: whether an app lock is expected, the failure counter
 *   and cooldown the account carries across devices, and the single-use PIN
 *   recovery challenge. No PIN, and nothing it was derived from, is stored here.
 *
 * auth.device_principals
 *   Installation identity for an unregistered device. Only the SHA-256 of the
 *   client-held secret is stored, so a leaked table cannot be replayed.
 *
 * auth.data_export_jobs
 *   The export request itself, and the source of truth for the free-allowance
 *   quota (counted from these rows, never from a client-supplied number).
 */
import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateDeviceIdentityAndExportJobs1789000000003
  implements MigrationInterface
{
  name = 'CreateDeviceIdentityAndExportJobs1789000000003';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS auth.user_security_settings (
        security_id          uuid NOT NULL DEFAULT uuid_generate_v4(),
        user_id              uuid NOT NULL,
        pin_enabled          boolean NOT NULL DEFAULT false,
        pin_scheme           varchar(32) NOT NULL DEFAULT 'local-hash-v1',
        biometric_enabled    boolean NOT NULL DEFAULT false,
        pin_set_at           timestamptz,
        consecutive_failures integer NOT NULL DEFAULT 0,
        locked_until         timestamptz,
        recovery_token_hash  varchar(100),
        recovery_expires_at  timestamptz,
        recovery_channel     varchar(16),
        created_at           timestamptz NOT NULL DEFAULT now(),
        updated_at           timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT PK_user_security_settings PRIMARY KEY (security_id),
        CONSTRAINT UQ_user_security_settings_user UNIQUE (user_id),
        CONSTRAINT FK_user_security_settings_user
          FOREIGN KEY (user_id) REFERENCES auth.users(user_id) ON DELETE CASCADE,
        CONSTRAINT CHK_user_security_failures CHECK (consecutive_failures >= 0)
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS auth.device_principals (
        principal_id     uuid NOT NULL DEFAULT uuid_generate_v4(),
        secret_hash      varchar(64) NOT NULL,
        platform         varchar(16) NOT NULL,
        app_version      varchar(24),
        linked_user_id   uuid,
        linked_at        timestamptz,
        last_seen_at     timestamptz,
        ip               inet,
        created_at       timestamptz NOT NULL DEFAULT now(),
        updated_at       timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT PK_device_principals PRIMARY KEY (principal_id),
        CONSTRAINT UQ_device_principals_secret_hash UNIQUE (secret_hash),
        CONSTRAINT FK_device_principals_user
          FOREIGN KEY (linked_user_id) REFERENCES auth.users(user_id) ON DELETE SET NULL,
        CONSTRAINT CHK_device_principals_platform
          CHECK (platform IN ('ios','android','web'))
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_device_principals_linked_user
        ON auth.device_principals (linked_user_id)
        WHERE linked_user_id IS NOT NULL
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS auth.data_export_jobs (
        export_id       uuid NOT NULL DEFAULT uuid_generate_v4(),
        user_id         uuid,
        principal_id    uuid,
        recipient_email varchar(320) NOT NULL,
        format          varchar(16) NOT NULL DEFAULT 'csv',
        status          varchar(16) NOT NULL DEFAULT 'pending',
        error_code      varchar(64),
        row_count       integer,
        request_ip      varchar(45),
        completed_at    timestamptz,
        created_at      timestamptz NOT NULL DEFAULT now(),
        updated_at      timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT PK_data_export_jobs PRIMARY KEY (export_id),
        CONSTRAINT FK_data_export_jobs_user
          FOREIGN KEY (user_id) REFERENCES auth.users(user_id) ON DELETE CASCADE,
        CONSTRAINT FK_data_export_jobs_principal
          FOREIGN KEY (principal_id) REFERENCES auth.device_principals(principal_id) ON DELETE CASCADE,
        CONSTRAINT CHK_data_export_jobs_status
          CHECK (status IN ('pending','sent','failed')),
        /* One of the two identities must own the request: there is no
           "anonymous, unattributable export". */
        CONSTRAINT CHK_data_export_jobs_owner
          CHECK (user_id IS NOT NULL OR principal_id IS NOT NULL)
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_data_export_jobs_user_created
        ON auth.data_export_jobs (user_id, created_at DESC)
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_data_export_jobs_principal_created
        ON auth.data_export_jobs (principal_id, created_at DESC)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS auth.data_export_jobs`);
    await queryRunner.query(`DROP TABLE IF EXISTS auth.device_principals`);
    await queryRunner.query(`DROP TABLE IF EXISTS auth.user_security_settings`);
  }
}
