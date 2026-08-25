/**
 * CreateConnectionTables — V1.1.0 Generic Connection System (additive).
 *
 * Creates 3 new tables:
 *   - connection_requests
 *   - connections
 *   - connection_audits
 *
 * Additive: existing tables (PatientCaregiver, CaregiverInvite) are NOT
 * touched. V1.0.0 clients continue to work.
 */
import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateConnectionTables1716720000000 implements MigrationInterface {
  name = 'CreateConnectionTables1716720000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // connection_requests
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "connection_requests" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "requester_account_id" uuid NOT NULL,
        "requester_person_id" uuid NOT NULL,
        "connection_type" varchar(50) NOT NULL,
        "target_type" varchar(50) NOT NULL,
        "requested_permissions" text NOT NULL,
        "code_hash" varchar(64) NOT NULL,
        "qr_ref_hash" varchar(64) NOT NULL,
        "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL,
        "consumed_at" TIMESTAMP WITH TIME ZONE,
        "status" varchar(20) NOT NULL DEFAULT 'pending',
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_connection_requests" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_connection_request_code"
      ON "connection_requests" ("code_hash")
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_connection_request_qr"
      ON "connection_requests" ("qr_ref_hash")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IX_connection_request_requester"
      ON "connection_requests" ("requester_account_id", "status", "created_at")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IX_connection_request_expires"
      ON "connection_requests" ("expires_at")
    `);

    // connections
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "connections" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "requester_person_id" uuid NOT NULL,
        "acceptor_account_id" uuid NOT NULL,
        "acceptor_person_id" uuid NOT NULL,
        "target_person_id" uuid NOT NULL,
        "connection_type" varchar(50) NOT NULL,
        "permissions" text NOT NULL,
        "status" varchar(20) NOT NULL DEFAULT 'active',
        "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "revoked_at" TIMESTAMP WITH TIME ZONE,
        CONSTRAINT "PK_connections" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IX_connection_target"
      ON "connections" ("target_person_id", "status")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IX_connection_acceptor"
      ON "connections" ("acceptor_account_id", "status")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IX_connection_requester"
      ON "connections" ("requester_person_id", "status")
    `);

    // connection_audits
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "connection_audits" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "event" varchar(100) NOT NULL,
        "connection_request_id" uuid,
        "connection_id" uuid,
        "actor_account_id" uuid NOT NULL,
        "metadata" jsonb,
        "timestamp" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_connection_audits" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IX_connection_audit_event_ts"
      ON "connection_audits" ("event", "timestamp")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IX_connection_audit_request"
      ON "connection_audits" ("connection_request_id")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IX_connection_audit_connection"
      ON "connection_audits" ("connection_id")
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IX_connection_audit_actor"
      ON "connection_audits" ("actor_account_id")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "connection_audits"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "connections"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "connection_requests"`);
  }
}
