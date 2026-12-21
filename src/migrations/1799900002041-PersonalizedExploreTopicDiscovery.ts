import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migration: Personalized Explore & Intelligent Content Discovery (Topic Taxonomy Foundation)
 *
 * Implements:
 * 1. community.community_topics — Hierarchical health topic taxonomy tree
 * 2. community.community_topic_aliases — Topic synonyms, translations, and search terms
 * 3. community.community_post_topics — Multi-topic association with roles (PRIMARY, SECONDARY, RELATED)
 * 4. community.community_user_topic_preferences — Explicit user interests (FOLLOW, INTERESTED, NOT_INTERESTED, MUTED)
 * 5. community.community_discovery_events — Privacy-preserving discovery interaction telemetry
 * 6. community.community_discovery_configs — Versioned ranking & exploration engine configurations
 * 7. Row Level Security (FORCE RLS) on all new tables with community-ops context
 * 8. Seed permissions and default standard medical topics
 */
export class PersonalizedExploreTopicDiscovery1799900002041
  implements MigrationInterface
{
  name = 'PersonalizedExploreTopicDiscovery1799900002041';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;

    // ── 1. Create Topics Table ─────────────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_topics (
        topic_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        parent_id uuid REFERENCES community.community_topics(topic_id) ON DELETE SET NULL,
        name varchar(150) NOT NULL,
        slug varchar(150) UNIQUE NOT NULL,
        description text,
        short_description varchar(300),
        translations jsonb NOT NULL DEFAULT '{}'::jsonb,
        aliases text[] NOT NULL DEFAULT '{}',
        synonyms text[] NOT NULL DEFAULT '{}',
        search_keywords text[] NOT NULL DEFAULT '{}',
        icon varchar(100),
        image text,
        cover_image text,
        status varchar(30) NOT NULL DEFAULT 'ACTIVE'
          CHECK (status IN ('DRAFT', 'ACTIVE', 'INACTIVE', 'ARCHIVED')),
        is_featured boolean NOT NULL DEFAULT false,
        show_in_onboarding boolean NOT NULL DEFAULT true,
        show_in_explore boolean NOT NULL DEFAULT true,
        display_order int NOT NULL DEFAULT 0,
        safety_level varchar(30) NOT NULL DEFAULT 'GENERAL'
          CHECK (safety_level IN ('GENERAL', 'SENSITIVE', 'RESTRICTED')),
        subtopics_count int NOT NULL DEFAULT 0 CHECK (subtopics_count >= 0),
        posts_count int NOT NULL DEFAULT 0 CHECK (posts_count >= 0),
        followers_count int NOT NULL DEFAULT 0 CHECK (followers_count >= 0),
        metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        created_by uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        updated_by uuid REFERENCES auth.users(user_id) ON DELETE SET NULL
      )
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_topics_parent
      ON community.community_topics (parent_id);
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_topics_slug
      ON community.community_topics (slug);
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_topics_status_order
      ON community.community_topics (status, display_order, created_at DESC);
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_topics_onboarding
      ON community.community_topics (show_in_onboarding, is_featured, display_order)
      WHERE status = 'ACTIVE';
    `);

    // ── 2. Create Topic Aliases & Synonyms Table ────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_topic_aliases (
        alias_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        topic_id uuid NOT NULL REFERENCES community.community_topics(topic_id) ON DELETE CASCADE,
        alias_name varchar(150) NOT NULL,
        normalized_name varchar(150) NOT NULL,
        alias_type varchar(30) NOT NULL DEFAULT 'SYNONYM'
          CHECK (alias_type IN ('SYNONYM', 'ACRONYM', 'TRANSLATION', 'MISSPELLING', 'SEARCH_TERM')),
        language varchar(10) NOT NULL DEFAULT 'fa',
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_topic_aliases_norm
      ON community.community_topic_aliases (normalized_name);
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_topic_aliases_topic
      ON community.community_topic_aliases (topic_id);
    `);

    // ── 3. Create Post Topics Association Table ────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_post_topics (
        post_id uuid NOT NULL REFERENCES community.community_posts(post_id) ON DELETE CASCADE,
        topic_id uuid NOT NULL REFERENCES community.community_topics(topic_id) ON DELETE CASCADE,
        role varchar(30) NOT NULL DEFAULT 'SECONDARY'
          CHECK (role IN ('PRIMARY', 'SECONDARY', 'RELATED')),
        assigned_by varchar(30) NOT NULL DEFAULT 'AUTHOR'
          CHECK (assigned_by IN ('AUTHOR', 'ADMIN', 'SYSTEM_AI')),
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (post_id, topic_id)
      )
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_post_topics_topic_role
      ON community.community_post_topics (topic_id, role, created_at DESC);
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_post_topics_post
      ON community.community_post_topics (post_id);
    `);

    // ── 4. Create User Topic Preferences Table ─────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_user_topic_preferences (
        preference_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE CASCADE,
        topic_id uuid NOT NULL REFERENCES community.community_topics(topic_id) ON DELETE CASCADE,
        preference_type varchar(30) NOT NULL DEFAULT 'INTERESTED'
          CHECK (preference_type IN ('FOLLOW', 'INTERESTED', 'NOT_INTERESTED', 'MUTED')),
        source varchar(40) NOT NULL DEFAULT 'ONBOARDING'
          CHECK (source IN ('ONBOARDING', 'DIRECT_SELECTION', 'EXPLORE_FEED', 'PREFERENCES', 'BEHAVIORAL_INFERENCE')),
        priority int NOT NULL DEFAULT 1,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (user_id, topic_id)
      )
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_user_topic_pref_user_type
      ON community.community_user_topic_preferences (user_id, preference_type);
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_user_topic_pref_topic
      ON community.community_user_topic_preferences (topic_id, preference_type);
    `);

    // ── 5. Create Discovery Events Telemetry Table ──────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_discovery_events (
        event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE CASCADE,
        event_type varchar(50) NOT NULL
          CHECK (event_type IN (
            'EXPLORE_OPENED', 'ONBOARDING_STARTED', 'ONBOARDING_COMPLETED', 'ONBOARDING_SKIPPED',
            'TOPIC_SELECTED', 'TOPIC_UNSELECTED', 'TOPIC_FOLLOWED', 'TOPIC_UNFOLLOWED', 'TOPIC_MUTED', 'TOPIC_UNMUTED',
            'CONTENT_IMPRESSION', 'CONTENT_OPENED', 'CONTENT_SAVED', 'CONTENT_LIKED',
            'CONTENT_HIDDEN', 'CONTENT_NOT_INTERESTED', 'DISCOVERY_SEARCHED', 'DISCOVERY_REFRESHED'
          )),
        target_type varchar(30) NOT NULL
          CHECK (target_type IN ('TOPIC', 'POST', 'FEED', 'SEARCH')),
        target_id varchar(100),
        metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
        occurred_at timestamptz NOT NULL DEFAULT now(),
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_discovery_events_user_time
      ON community.community_discovery_events (user_id, occurred_at DESC);
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_discovery_events_type_target
      ON community.community_discovery_events (event_type, target_type, target_id);
    `);

    // ── 6. Create Discovery Configurations Table ───────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_discovery_configs (
        config_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        version int NOT NULL UNIQUE,
        is_active boolean NOT NULL DEFAULT false,
        topic_relevance_weight numeric(4,3) NOT NULL DEFAULT 0.250,
        subtopic_relevance_weight numeric(4,3) NOT NULL DEFAULT 0.150,
        related_topic_weight numeric(4,3) NOT NULL DEFAULT 0.100,
        following_affinity_weight numeric(4,3) NOT NULL DEFAULT 0.150,
        content_quality_weight numeric(4,3) NOT NULL DEFAULT 0.100,
        scientific_review_weight numeric(4,3) NOT NULL DEFAULT 0.100,
        recency_weight numeric(4,3) NOT NULL DEFAULT 0.100,
        exploration_weight numeric(4,3) NOT NULL DEFAULT 0.050,
        time_decay_half_life_hours int NOT NULL DEFAULT 48,
        author_diversity_limit int NOT NULL DEFAULT 2,
        topic_diversity_limit int NOT NULL DEFAULT 3,
        activated_at timestamptz,
        activated_by uuid REFERENCES auth.users(user_id),
        notes text,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    // Insert Default Active Discovery Config
    await q.query(`
      INSERT INTO community.community_discovery_configs (
        version, is_active, topic_relevance_weight, subtopic_relevance_weight,
        related_topic_weight, following_affinity_weight, content_quality_weight,
        scientific_review_weight, recency_weight, exploration_weight,
        time_decay_half_life_hours, author_diversity_limit, topic_diversity_limit,
        activated_at, notes
      ) VALUES (
        1, true, 0.250, 0.150, 0.100, 0.150, 0.100, 0.100, 0.100, 0.050,
        48, 2, 3, now(), 'Initial baseline Discovery ranking configuration'
      ) ON CONFLICT (version) DO NOTHING;
    `);

    // ── 7. Enforce Row-Level Security on Discovery Tables ──────────────
    const discoveryTables = [
      'community_topics',
      'community_topic_aliases',
      'community_post_topics',
      'community_user_topic_preferences',
      'community_discovery_events',
      'community_discovery_configs',
    ];

    for (const t of discoveryTables) {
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

    // ── 8. Seed New Capabilities & Permissions ────────────────────────
    await q.query(`
      INSERT INTO auth.permissions (code, description)
      VALUES
        ('community.topics.read', 'View health topics taxonomy tree and aliases'),
        ('community.topics.create', 'Create new root topics and subtopics'),
        ('community.topics.update', 'Update topic details, descriptions, translations, and images'),
        ('community.topics.move', 'Move subtopics and modify taxonomy hierarchy'),
        ('community.topics.merge', 'Merge duplicate topics with content & preference repointing'),
        ('community.topics.archive', 'Archive or deactivate topics in taxonomy'),
        ('community.topics.manage_media', 'Upload and manage visual assets for topics'),
        ('community.discovery.config', 'Govern discovery ranking algorithm weights and simulation')
      ON CONFLICT (code) DO NOTHING;
    `);

    // ── 9. Seed Standard Initial Health Topic Taxonomy ────────────────
    const rootTopics = [
      { name: 'تغذیه و رژیم درمانی', slug: 'nutrition', icon: 'Utensils', order: 1, desc: 'تغذیه سالم، اصول رژیم غذایی و مکمل‌های سلامت' },
      { name: 'ورزش و فعالیت بدنی', slug: 'fitness', icon: 'Activity', order: 2, desc: 'تمرینات ورزشی، تناسب اندام، تمرین قدرتی و ریکاوری' },
      { name: 'سلامت روان و آرامش', slug: 'mental-health', icon: 'Smile', order: 3, desc: 'مدیریت استرس، کیفیت خواب، اضطراب و آرامش ذهن' },
      { name: 'پزشکی و بیماری‌ها', slug: 'medical-specialties', icon: 'Stethoscope', order: 4, desc: 'قلب و عروق، غدد، گوارش، پوست و سلامت تخصصی' },
      { name: 'دارو و مکمل‌ها', slug: 'pharmacy-medications', icon: 'Pill', order: 5, desc: 'مصرف ایمن داروها، تداخلات دارویی و مکمل‌های تغذیه‌ای' },
      { name: 'مادر و کودک', slug: 'mother-and-child', icon: 'Baby', order: 6, desc: 'مراقبت‌های بارداری، سلامت نوزاد و رشد کودک' },
      { name: 'پیشگیری و سبک زندگی', slug: 'preventive-health', icon: 'Shield', order: 7, desc: 'چکاپ‌های دوره‌ای، عادات روزمره و پیشگیری از بیماری' },
    ];

    for (const rt of rootTopics) {
      await q.query(`
        INSERT INTO community.community_topics (
          name, slug, icon, display_order, description, short_description, is_featured, show_in_onboarding, show_in_explore, status
        ) VALUES (
          $1, $2, $3, $4, $5, $6, true, true, true, 'ACTIVE'
        ) ON CONFLICT (slug) DO NOTHING;
      `, [rt.name, rt.slug, rt.icon, rt.order, rt.desc, rt.desc]);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;
    await q.query(`DROP TABLE IF EXISTS community.community_discovery_configs CASCADE;`);
    await q.query(`DROP TABLE IF EXISTS community.community_discovery_events CASCADE;`);
    await q.query(`DROP TABLE IF EXISTS community.community_user_topic_preferences CASCADE;`);
    await q.query(`DROP TABLE IF EXISTS community.community_post_topics CASCADE;`);
    await q.query(`DROP TABLE IF EXISTS community.community_topic_aliases CASCADE;`);
    await q.query(`DROP TABLE IF EXISTS community.community_topics CASCADE;`);
  }
}
