import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migration: Explore Shelves, Curated Collections, Taxonomy Relationships,
 * Version Snapshots, Audit History & User Onboarding State Machine.
 *
 * Implements:
 * 1. community.community_explore_shelves — Dynamic, remote-configurable explore page layout
 * 2. community.community_explore_shelf_items — Items inside shelves (Topics, Posts, Doctors, Collections)
 * 3. community.community_topic_relationships — Semantic and clinical relations (RELATED, PREREQUISITE, CO_OCCURRING)
 * 4. community.community_taxonomy_versions — Full taxonomy snapshot versioning with rollback support
 * 5. community.community_taxonomy_audit_logs — Fine-grained audit log of every admin mutation with before/after state
 * 6. community.community_user_onboarding_states — Explicit onboarding state machine, versioning & privacy toggle
 * 7. Alters community_topics with scheduling & temporary deactivation fields
 * 8. Enforces FORCE Row Level Security on all new tables
 * 9. Seeds default explore shelves and permissions
 */
export class ExploreShelvesTaxonomyGovernance1799900002043
  implements MigrationInterface
{
  name = 'ExploreShelvesTaxonomyGovernance1799900002043';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;

    // ── 1. Alter Topics Table for Publishing Schedule & Deactivation ──
    await q.query(`
      ALTER TABLE community.community_topics
      ADD COLUMN IF NOT EXISTS publish_at timestamptz,
      ADD COLUMN IF NOT EXISTS unpublish_at timestamptz,
      ADD COLUMN IF NOT EXISTS is_temporary_deactivated boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS deactivation_reason text,
      ADD COLUMN IF NOT EXISTS canonical_topic_id uuid REFERENCES community.community_topics(topic_id) ON DELETE SET NULL;
    `);

    // ── 2. Create Topic Semantic Relationships Table ──────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_topic_relationships (
        relationship_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        source_topic_id uuid NOT NULL REFERENCES community.community_topics(topic_id) ON DELETE CASCADE,
        target_topic_id uuid NOT NULL REFERENCES community.community_topics(topic_id) ON DELETE CASCADE,
        relationship_type varchar(40) NOT NULL DEFAULT 'RELATED'
          CHECK (relationship_type IN ('RELATED', 'PREREQUISITE', 'SUB_DISCIPLINE', 'CO_OCCURRING', 'SYMPTOM_CAUSE')),
        strength_score numeric(3,2) NOT NULL DEFAULT 0.50 CHECK (strength_score >= 0.0 AND strength_score <= 1.0),
        is_bidirectional boolean NOT NULL DEFAULT true,
        notes text,
        created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (source_topic_id, target_topic_id, relationship_type)
      )
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_topic_rel_source
      ON community.community_topic_relationships (source_topic_id, relationship_type);
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_topic_rel_target
      ON community.community_topic_relationships (target_topic_id, relationship_type);
    `);

    // ── 3. Create Explore Shelves Table ─────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_explore_shelves (
        shelf_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        code varchar(100) UNIQUE NOT NULL,
        title varchar(150) NOT NULL,
        subtitle varchar(255),
        translations jsonb NOT NULL DEFAULT '{}'::jsonb,
        shelf_type varchar(40) NOT NULL DEFAULT 'TOPIC_CAROUSEL'
          CHECK (shelf_type IN (
            'TOPIC_CAROUSEL', 'POST_GRID', 'DOCTOR_SPOTLIGHT',
            'CURATED_COLLECTION', 'BANNER_PROMO', 'SCIENTIFIC_REVIEWED_FEED'
          )),
        display_order int NOT NULL DEFAULT 0,
        is_active boolean NOT NULL DEFAULT true,
        start_at timestamptz,
        end_at timestamptz,
        target_audience_rules jsonb NOT NULL DEFAULT '{}'::jsonb,
        query_config jsonb NOT NULL DEFAULT '{}'::jsonb,
        metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        created_by uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        updated_by uuid REFERENCES auth.users(user_id) ON DELETE SET NULL
      )
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_explore_shelves_active_order
      ON community.community_explore_shelves (is_active, display_order);
    `);

    // ── 4. Create Explore Shelf Items Table ─────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_explore_shelf_items (
        item_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        shelf_id uuid NOT NULL REFERENCES community.community_explore_shelves(shelf_id) ON DELETE CASCADE,
        item_type varchar(30) NOT NULL DEFAULT 'TOPIC'
          CHECK (item_type IN ('TOPIC', 'POST', 'DOCTOR', 'ARTICLE', 'COLLECTION', 'CUSTOM_BANNER')),
        item_reference_id varchar(100),
        custom_title varchar(200),
        custom_subtitle varchar(300),
        custom_media_url text,
        custom_cta_label varchar(100),
        custom_cta_url text,
        display_order int NOT NULL DEFAULT 0,
        is_active boolean NOT NULL DEFAULT true,
        start_at timestamptz,
        end_at timestamptz,
        metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_shelf_items_shelf_order
      ON community.community_explore_shelf_items (shelf_id, display_order, is_active);
    `);

    // ── 5. Create Taxonomy Version Snapshots Table ─────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_taxonomy_versions (
        version_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        version_number int NOT NULL UNIQUE,
        summary varchar(255) NOT NULL,
        snapshot_data jsonb NOT NULL,
        total_topics_count int NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now(),
        created_by uuid REFERENCES auth.users(user_id) ON DELETE SET NULL
      )
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_taxonomy_versions_num
      ON community.community_taxonomy_versions (version_number DESC);
    `);

    // ── 6. Create Taxonomy Audit Logs Table ────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_taxonomy_audit_logs (
        log_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        action_type varchar(40) NOT NULL
          CHECK (action_type IN (
            'CREATE', 'UPDATE', 'MOVE', 'MERGE', 'ARCHIVE',
            'ALIAS_ADD', 'ALIAS_REMOVE', 'RELATION_ADD', 'RELATION_REMOVE',
            'RESTORE_VERSION', 'BULK_IMPORT', 'BULK_EXPORT'
          )),
        topic_id uuid,
        topic_name varchar(150),
        before_state jsonb,
        after_state jsonb,
        diff_summary text,
        actor_user_id uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_taxonomy_audit_topic_time
      ON community.community_taxonomy_audit_logs (topic_id, created_at DESC);
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_taxonomy_audit_actor_time
      ON community.community_taxonomy_audit_logs (actor_user_id, created_at DESC);
    `);

    // ── 7. Create User Onboarding States Table ──────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_user_onboarding_states (
        user_id uuid PRIMARY KEY REFERENCES auth.users(user_id) ON DELETE CASCADE,
        onboarding_version int NOT NULL DEFAULT 1,
        is_completed boolean NOT NULL DEFAULT false,
        is_skipped boolean NOT NULL DEFAULT false,
        completed_at timestamptz,
        skipped_at timestamptz,
        selected_topic_ids uuid[] NOT NULL DEFAULT '{}',
        selected_subtopic_ids uuid[] NOT NULL DEFAULT '{}',
        personalization_enabled boolean NOT NULL DEFAULT true,
        reset_count int NOT NULL DEFAULT 0,
        last_reset_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_user_onboarding_completed
      ON community.community_user_onboarding_states (is_completed, personalization_enabled);
    `);

    // ── 8. Row Level Security on New Tables ─────────────────────────────
    const tables = [
      'community_topic_relationships',
      'community_explore_shelves',
      'community_explore_shelf_items',
      'community_taxonomy_versions',
      'community_taxonomy_audit_logs',
      'community_user_onboarding_states',
    ];

    for (const t of tables) {
      await q.query(`ALTER TABLE community.${t} ENABLE ROW LEVEL SECURITY`);
      await q.query(`ALTER TABLE community.${t} FORCE ROW LEVEL SECURITY`);
      await q.query(`
        CREATE POLICY ${t}_read_v1 ON community.${t}
        FOR SELECT USING (
          NULLIF(current_setting('app.rls_service', true), '') IN ('community-ops', 'consultation-lifecycle-ops')
        )
      `);
      await q.query(`
        CREATE POLICY ${t}_write_v1 ON community.${t}
        FOR ALL USING (
          NULLIF(current_setting('app.rls_service', true), '') IN ('community-ops', 'consultation-lifecycle-ops')
        ) WITH CHECK (
          NULLIF(current_setting('app.rls_service', true), '') IN ('community-ops', 'consultation-lifecycle-ops')
        )
      `);
    }

    // ── 9. Seed Default Shelves for Remote Layout Governance ───────────
    await q.query(`
      INSERT INTO community.community_explore_shelves (
        code, title, subtitle, shelf_type, display_order, is_active, query_config
      ) VALUES
        ('featured_topics_carousel', 'موضوعات منتخب سلامت', 'دسته‌بندی‌های پیشنهادی برای بررسی و پایش سلامت', 'TOPIC_CAROUSEL', 1, true, '{"limit": 8, "featured_only": true}'::jsonb),
        ('peer_reviewed_spotlight', 'منتخب مقالات داوری‌شده علمی', 'پاسخ‌ها و مقالات ارزیابی‌شده توسط پزشکان متخصص یارا', 'SCIENTIFIC_REVIEWED_FEED', 2, true, '{"limit": 5, "require_peer_review": true}'::jsonb),
        ('curated_health_collections', 'مجموعه‌های برگزیده سلامت', 'پرونده‌های جامع در حوزه بیماری‌های مزمن و سبک زندگی', 'CURATED_COLLECTION', 3, true, '{"limit": 4}'::jsonb),
        ('specialist_doctors_spotlight', 'پزشکان و متخصصان برتر', 'متخصصان فعال در گفتگوها و مقالات بالینی', 'DOCTOR_SPOTLIGHT', 4, true, '{"limit": 6}'::jsonb)
      ON CONFLICT (code) DO NOTHING;
    `);

    // ── 10. Seed Governance & Shelf Permissions ─────────────────────────
    await q.query(`
      INSERT INTO auth.permissions (code, description)
      VALUES
        ('community.shelves.manage', 'Create, update, reorder and configure explore page shelves and layouts'),
        ('community.shelves.read', 'View explore page shelves configuration'),
        ('community.taxonomy.history', 'View taxonomy audit logs, diffs, and restore historical snapshots'),
        ('community.taxonomy.export_import', 'Bulk export and import taxonomy with cycle validation'),
        ('community.taxonomy.relations', 'Manage semantic topic relationships and prerequisites')
      ON CONFLICT (code) DO NOTHING;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;
    await q.query(`DROP TABLE IF EXISTS community.community_user_onboarding_states CASCADE;`);
    await q.query(`DROP TABLE IF EXISTS community.community_taxonomy_audit_logs CASCADE;`);
    await q.query(`DROP TABLE IF EXISTS community.community_taxonomy_versions CASCADE;`);
    await q.query(`DROP TABLE IF EXISTS community.community_explore_shelf_items CASCADE;`);
    await q.query(`DROP TABLE IF EXISTS community.community_explore_shelves CASCADE;`);
    await q.query(`DROP TABLE IF EXISTS community.community_topic_relationships CASCADE;`);
  }
}
