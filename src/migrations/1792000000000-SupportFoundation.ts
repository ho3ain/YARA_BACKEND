import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * OPS-040 — Support data model on the EXISTING communication schema
 * (no parallel support platform; the only new tables are the two the
 * roadmap prescribes: support_categories + support_ticket_events).
 *
 * Backfill (general + honest): pre-existing conversations predate the
 * ticket model — they are stamped status='OPEN' (an existing thread is an
 * open thread; NEW would fake a triage state that never happened) and
 * messages keep visibility='CUSTOMER' (the column default). Rows unable to
 * be safely backfilled: none — every legacy row has a type/sender (both
 * were NOT NULL before this migration). This development database had 0
 * legacy rows (verified pre-migration); the UPDATEs are written to remain
 * correct for any environment that does carry legacy rows.
 *
 * No destructive change: only additive columns/tables/constraints/indexes.
 */
export class SupportFoundation1792000000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    // 1) support_categories (first — conversations reference it)
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS communication.support_categories (
        id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
        slug character varying(80) NOT NULL,
        name_fa character varying(200) NOT NULL,
        parent_id uuid,
        enabled boolean DEFAULT true NOT NULL,
        created_at timestamp with time zone DEFAULT now() NOT NULL,
        updated_at timestamp with time zone DEFAULT now() NOT NULL,
        CONSTRAINT "PK_support_categories" PRIMARY KEY (id),
        CONSTRAINT "UQ_support_categories_slug" UNIQUE (slug),
        CONSTRAINT "CHK_support_category_slug_nonempty" CHECK (LENGTH((slug)::text) > 0),
        CONSTRAINT "CHK_support_category_name_nonempty" CHECK (LENGTH((name_fa)::text) > 0)
      );
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IX_support_categories_parent"
        ON communication.support_categories (parent_id);
    `);
    await queryRunner.query(`
      ALTER TABLE ONLY communication.support_categories
        ADD CONSTRAINT "FK_support_categories_parent"
        FOREIGN KEY (parent_id) REFERENCES communication.support_categories(id) ON DELETE SET NULL;
    `);

    // 2) chat_conversations → ticket fields (additive; type becomes CHECK-controlled)
    await queryRunner.query(`
      ALTER TABLE communication.chat_conversations
        ADD COLUMN IF NOT EXISTS subject character varying(200),
        ADD COLUMN IF NOT EXISTS status character varying(30) DEFAULT 'NEW' NOT NULL,
        ADD COLUMN IF NOT EXISTS priority character varying(30) DEFAULT 'NORMAL' NOT NULL,
        ADD COLUMN IF NOT EXISTS category_id uuid,
        ADD COLUMN IF NOT EXISTS organization_id uuid,
        ADD COLUMN IF NOT EXISTS opened_by uuid,
        ADD COLUMN IF NOT EXISTS assignee_id uuid,
        ADD COLUMN IF NOT EXISTS first_response_at timestamp with time zone,
        ADD COLUMN IF NOT EXISTS resolved_at timestamp with time zone,
        ADD COLUMN IF NOT EXISTS closed_at timestamp with time zone,
        ADD COLUMN IF NOT EXISTS updated_at timestamp with time zone DEFAULT now() NOT NULL,
        ADD COLUMN IF NOT EXISTS escalated boolean DEFAULT false NOT NULL,
        ADD COLUMN IF NOT EXISTS deleted_at timestamp with time zone;
    `);
    await queryRunner.query(`
      ALTER TABLE communication.chat_conversations
        ALTER COLUMN type SET DEFAULT 'support_ticket';
    `);
    await queryRunner.query(`
      ALTER TABLE communication.chat_conversations
        DROP CONSTRAINT IF EXISTS "CHK_support_conversation_type";
    `);
    await queryRunner.query(`
      ALTER TABLE communication.chat_conversations
        ADD CONSTRAINT "CHK_support_conversation_type"
          CHECK (type::text IN ('support_ticket'));
    `);
    await queryRunner.query(`
      ALTER TABLE communication.chat_conversations
        DROP CONSTRAINT IF EXISTS "CHK_support_ticket_status";
    `);
    await queryRunner.query(`
      ALTER TABLE communication.chat_conversations
        ADD CONSTRAINT "CHK_support_ticket_status"
          CHECK (status::text IN ('NEW', 'OPEN', 'IN_PROGRESS', 'WAITING_USER', 'RESOLVED', 'CLOSED'));
    `);
    await queryRunner.query(`
      ALTER TABLE communication.chat_conversations
        DROP CONSTRAINT IF EXISTS "CHK_support_ticket_priority";
    `);
    await queryRunner.query(`
      ALTER TABLE communication.chat_conversations
        ADD CONSTRAINT "CHK_support_ticket_priority"
          CHECK (priority::text IN ('LOW', 'NORMAL', 'HIGH', 'URGENT'));
    `);
    // Backfill: every legacy conversation becomes an OPEN ticket thread
    // (statuses were introduced by THIS migration; all rows are legacy).
    await queryRunner.query(`
      UPDATE communication.chat_conversations SET status = 'OPEN';
    `);
    await queryRunner.query(`
      ALTER TABLE ONLY communication.chat_conversations
        ADD CONSTRAINT "FK_support_conversations_category"
        FOREIGN KEY (category_id) REFERENCES communication.support_categories(id) ON DELETE SET NULL;
    `);
    await queryRunner.query(`
      ALTER TABLE ONLY communication.chat_conversations
        ADD CONSTRAINT "FK_support_conversations_organization"
        FOREIGN KEY (organization_id) REFERENCES organization.organization(org_id);
    `);
    // opened_by/assignee are SET NULL: the ticket skeleton survives account
    // erasure (OPS-004 #15 anonymize decision).
    await queryRunner.query(`
      ALTER TABLE ONLY communication.chat_conversations
        ADD CONSTRAINT "FK_support_conversations_opened_by"
        FOREIGN KEY (opened_by) REFERENCES auth.users(user_id) ON DELETE SET NULL;
    `);
    await queryRunner.query(`
      ALTER TABLE ONLY communication.chat_conversations
        ADD CONSTRAINT "FK_support_conversations_assignee"
        FOREIGN KEY (assignee_id) REFERENCES auth.users(user_id) ON DELETE SET NULL;
    `);

    // 3) roster/status indexes (the PK already covers conversation_id)
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IX_support_conversations_status_updated"
        ON communication.chat_conversations (status, updated_at);
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IX_support_conversations_assignee_status"
        ON communication.chat_conversations (assignee_id, status);
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IX_support_conversations_org_status"
        ON communication.chat_conversations (organization_id, status);
    `);
    // OPS-004 decision #2 — ONE open case per (customer, category).
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_support_one_open_case"
        ON communication.chat_conversations (opened_by, category_id)
        WHERE status IN ('NEW', 'OPEN', 'IN_PROGRESS', 'WAITING_USER')
          AND deleted_at IS NULL;
    `);

    // 4) chat_messages → visibility/authorship/sequence/dedupe/soft-delete
    await queryRunner.query(`
      ALTER TABLE communication.chat_messages
        ADD COLUMN IF NOT EXISTS conversation_seq bigint,
        ADD COLUMN IF NOT EXISTS dedupe_key character varying(64),
        ADD COLUMN IF NOT EXISTS visibility character varying(20) DEFAULT 'CUSTOMER' NOT NULL,
        ADD COLUMN IF NOT EXISTS author_role character varying(20) DEFAULT 'CUSTOMER' NOT NULL,
        ADD COLUMN IF NOT EXISTS edited_at timestamp with time zone,
        ADD COLUMN IF NOT EXISTS deleted_at timestamp with time zone,
        ADD COLUMN IF NOT EXISTS attachment_meta jsonb;
    `);
    await queryRunner.query(`
      ALTER TABLE communication.chat_messages
        DROP CONSTRAINT IF EXISTS "CHK_support_message_visibility";
    `);
    await queryRunner.query(`
      ALTER TABLE communication.chat_messages
        ADD CONSTRAINT "CHK_support_message_visibility"
          CHECK (visibility::text IN ('CUSTOMER', 'INTERNAL', 'SYSTEM'));
    `);
    await queryRunner.query(`
      ALTER TABLE communication.chat_messages
        DROP CONSTRAINT IF EXISTS "CHK_support_message_author_role";
    `);
    await queryRunner.query(`
      ALTER TABLE communication.chat_messages
        ADD CONSTRAINT "CHK_support_message_author_role"
          CHECK (author_role::text IN ('CUSTOMER', 'AGENT', 'SYSTEM'));
    `);
    // retry-safety backstop + per-conversation sequence integrity
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_support_message_dedupe"
        ON communication.chat_messages (conversation_id, dedupe_key)
        WHERE dedupe_key IS NOT NULL;
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "UQ_support_message_seq"
        ON communication.chat_messages (conversation_id, conversation_seq)
        WHERE conversation_seq IS NOT NULL;
    `);
    // The two superseded single-column indexes are dropped: the composite
    // (conversation_id, sent_at) serves every prefix need (ORDER BY sent_at
    // DESC scans it backwards), so keeping them would be redundant duplicates.
    await queryRunner.query(`
      DROP INDEX IF EXISTS communication."IDX_3d623662d4ee1219b23cf61e64";
    `);
    await queryRunner.query(`
      DROP INDEX IF EXISTS communication."IDX_a7f41f6eb6b5d2526800d49583";
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IX_support_messages_conversation_sent"
        ON communication.chat_messages USING btree (conversation_id, sent_at);
    `);

    // 5) conversation_participants → role + read state
    await queryRunner.query(`
      ALTER TABLE communication.conversation_participants
        ADD COLUMN IF NOT EXISTS last_read_at timestamp with time zone,
        ADD COLUMN IF NOT EXISTS role character varying(20) DEFAULT 'CUSTOMER' NOT NULL;
    `);
    await queryRunner.query(`
      ALTER TABLE communication.conversation_participants
        DROP CONSTRAINT IF EXISTS "CHK_support_participant_role";
    `);
    await queryRunner.query(`
      ALTER TABLE communication.conversation_participants
        ADD CONSTRAINT "CHK_support_participant_role"
          CHECK (role::text IN ('CUSTOMER', 'AGENT', 'SUPERVISOR'));
    `);

    // 6) support_ticket_events (append-only domain history — NOT the audit)
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS communication.support_ticket_events (
        id uuid DEFAULT public.uuid_generate_v4() NOT NULL,
        ticket_id uuid NOT NULL,
        actor_id uuid NOT NULL,
        action character varying(80) NOT NULL,
        before jsonb,
        after jsonb,
        created_at timestamp with time zone DEFAULT now() NOT NULL,
        CONSTRAINT "PK_support_ticket_events" PRIMARY KEY (id)
      );
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IX_support_ticket_events_ticket"
        ON communication.support_ticket_events (ticket_id, created_at);
    `);
    await queryRunner.query(`
      ALTER TABLE ONLY communication.support_ticket_events
        ADD CONSTRAINT "FK_support_ticket_events_ticket"
        FOREIGN KEY (ticket_id) REFERENCES communication.chat_conversations(conversation_id) ON DELETE CASCADE;
    `);
    await queryRunner.query(`
      ALTER TABLE ONLY communication.support_ticket_events
        ADD CONSTRAINT "FK_support_ticket_events_actor"
        FOREIGN KEY (actor_id) REFERENCES auth.users(user_id) ON DELETE CASCADE;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Reverse in dependency order; this drops ONLY structures this migration
    // added (legacy conversations/messages/participants return to their
    // pre-migration shape — no legacy data was removed by up()).
    await queryRunner.query(
      `DROP TABLE IF EXISTS communication.support_ticket_events;`,
    );
    await queryRunner.query(`
      ALTER TABLE communication.conversation_participants
        DROP CONSTRAINT IF EXISTS "CHK_support_participant_role";
    `);
    await queryRunner.query(`
      ALTER TABLE communication.conversation_participants
        DROP COLUMN IF EXISTS role, DROP COLUMN IF EXISTS last_read_at;
    `);
    await queryRunner.query(`
      DROP INDEX IF EXISTS communication."IX_support_messages_conversation_sent";
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_3d623662d4ee1219b23cf61e64"
        ON communication.chat_messages USING btree (conversation_id);
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_a7f41f6eb6b5d2526800d49583"
        ON communication.chat_messages USING btree (sent_at);
    `);
    await queryRunner.query(`
      DROP INDEX IF EXISTS communication."UQ_support_message_seq";
    `);
    await queryRunner.query(`
      DROP INDEX IF EXISTS communication."UQ_support_message_dedupe";
    `);
    await queryRunner.query(`
      ALTER TABLE communication.chat_messages
        DROP CONSTRAINT IF EXISTS "CHK_support_message_author_role";
    `);
    await queryRunner.query(`
      ALTER TABLE communication.chat_messages
        DROP CONSTRAINT IF EXISTS "CHK_support_message_visibility";
    `);
    await queryRunner.query(`
      ALTER TABLE communication.chat_messages
        DROP COLUMN IF EXISTS conversation_seq, DROP COLUMN IF EXISTS dedupe_key,
        DROP COLUMN IF EXISTS visibility, DROP COLUMN IF EXISTS author_role,
        DROP COLUMN IF EXISTS edited_at, DROP COLUMN IF EXISTS deleted_at,
        DROP COLUMN IF EXISTS attachment_meta;
    `);
    await queryRunner.query(
      `DROP INDEX IF EXISTS communication."UQ_support_one_open_case";`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS communication."IX_support_conversations_org_status";`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS communication."IX_support_conversations_assignee_status";`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS communication."IX_support_conversations_status_updated";`,
    );
    await queryRunner.query(`
      ALTER TABLE communication.chat_conversations
        DROP CONSTRAINT IF EXISTS "FK_support_conversations_assignee",
        DROP CONSTRAINT IF EXISTS "FK_support_conversations_opened_by",
        DROP CONSTRAINT IF EXISTS "FK_support_conversations_organization",
        DROP CONSTRAINT IF EXISTS "FK_support_conversations_category";
    `);
    await queryRunner.query(`
      ALTER TABLE communication.chat_conversations
        DROP CONSTRAINT IF EXISTS "CHK_support_ticket_priority",
        DROP CONSTRAINT IF EXISTS "CHK_support_ticket_status",
        DROP CONSTRAINT IF EXISTS "CHK_support_conversation_type";
    `);
    await queryRunner.query(`
      ALTER TABLE communication.chat_conversations
        ALTER COLUMN type DROP DEFAULT;
    `);
    await queryRunner.query(`
      ALTER TABLE communication.chat_conversations
        DROP COLUMN IF EXISTS subject, DROP COLUMN IF EXISTS status, DROP COLUMN IF EXISTS priority,
        DROP COLUMN IF EXISTS category_id, DROP COLUMN IF EXISTS organization_id, DROP COLUMN IF EXISTS opened_by,
        DROP COLUMN IF EXISTS assignee_id, DROP COLUMN IF EXISTS first_response_at, DROP COLUMN IF EXISTS resolved_at,
        DROP COLUMN IF EXISTS closed_at, DROP COLUMN IF EXISTS updated_at, DROP COLUMN IF EXISTS escalated,
        DROP COLUMN IF EXISTS deleted_at;
    `);
    await queryRunner.query(
      `DROP TABLE IF EXISTS communication.support_categories;`,
    );
  }
}
