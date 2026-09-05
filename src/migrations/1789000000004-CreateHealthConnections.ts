/**
 * SET-008: the health-connector state model.
 *
 * A new `health` schema, because neither `user_profiles` (identity) nor
 * `measurement` (what the user typed) is the right home for readings that come
 * from the OS and are only ever as good as the device's permission state.
 *
 * Ownership and duplicate-prevention are enforced in the schema, not in the
 * service: every row carries the owning `user_id` (so the account's erasure and
 * access checks reach it), and `UNIQUE (connector_id, native_id)` is what makes
 * a retried sync batch insert nothing instead of counting yesterday's steps
 * twice. `ON DELETE CASCADE` means disconnection and account erasure take the
 * samples with them.
 */
import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateHealthConnections1789000000004 implements MigrationInterface {
  name = 'CreateHealthConnections1789000000004';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE SCHEMA IF NOT EXISTS health`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS health.health_connectors (
        connector_id      uuid NOT NULL DEFAULT uuid_generate_v4(),
        user_id           uuid NOT NULL,
        provider          varchar(24) NOT NULL,
        status            varchar(32) NOT NULL DEFAULT 'disconnected',
        requested_types   jsonb NOT NULL DEFAULT '[]'::jsonb,
        granted_types     jsonb NOT NULL DEFAULT '[]'::jsonb,
        last_sync_at      timestamptz,
        observation_count integer NOT NULL DEFAULT 0,
        last_error_code   varchar(64),
        device_timezone   varchar(24),
        created_at        timestamptz NOT NULL DEFAULT now(),
        updated_at        timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT PK_health_connectors PRIMARY KEY (connector_id),
        CONSTRAINT UQ_health_connectors_user_provider UNIQUE (user_id, provider),
        CONSTRAINT FK_health_connectors_user
          FOREIGN KEY (user_id) REFERENCES auth.users(user_id) ON DELETE CASCADE,
        CONSTRAINT CHK_health_connectors_provider
          CHECK (provider IN ('health_connect','apple_health')),
        CONSTRAINT CHK_health_connectors_status CHECK (
          status IN ('disconnected','needs_permission','connected','syncing','error','unavailable_on_build')
        )
      )
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS health.health_observations (
        observation_id  uuid NOT NULL DEFAULT uuid_generate_v4(),
        user_id         uuid NOT NULL,
        connector_id    uuid NOT NULL,
        data_type       varchar(32) NOT NULL,
        recorded_at     timestamptz NOT NULL,
        source_timezone varchar(64) NOT NULL,
        payload         jsonb NOT NULL,
        source_unit     varchar(16),
        native_id       varchar(190) NOT NULL,
        created_at      timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT PK_health_observations PRIMARY KEY (observation_id),
        CONSTRAINT UQ_health_observations_connector_native
          UNIQUE (connector_id, native_id),
        CONSTRAINT FK_health_observations_connector
          FOREIGN KEY (connector_id) REFERENCES health.health_connectors(connector_id) ON DELETE CASCADE,
        CONSTRAINT FK_health_observations_user
          FOREIGN KEY (user_id) REFERENCES auth.users(user_id) ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_health_observations_user_type_time
        ON health.health_observations (user_id, data_type, recorded_at DESC)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS health.health_observations`);
    await queryRunner.query(`DROP TABLE IF EXISTS health.health_connectors`);
    await queryRunner.query(`DROP SCHEMA IF EXISTS health`);
  }
}
