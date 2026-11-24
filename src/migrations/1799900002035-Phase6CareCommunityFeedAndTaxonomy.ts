import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 6 & Feed V1 Taxonomy and Governance Migration.
 * Creates authoritative schema for structured hashtags, synonyms, publisher gating,
 * user feed preferences, followed tags, negative interaction signals, and ranking configs.
 */
export class Phase6CareCommunityFeedAndTaxonomy1799900002035
  implements MigrationInterface
{
  name = 'Phase6CareCommunityFeedAndTaxonomy1799900002035';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;

    // 1. Hashtags Table
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_hashtags (
        hashtag_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        canonical_name varchar(100) NOT NULL UNIQUE,
        display_name varchar(120) NOT NULL,
        slug varchar(120) NOT NULL UNIQUE,
        description text,
        category varchar(64) NOT NULL DEFAULT 'GENERAL_HEALTH',
        status varchar(32) NOT NULL DEFAULT 'ACTIVE',
        is_featured boolean NOT NULL DEFAULT false,
        usage_count int NOT NULL DEFAULT 0,
        follower_count int NOT NULL DEFAULT 0,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
    `);

    // 2. Hashtag Synonyms Table
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_hashtag_synonyms (
        synonym_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        target_hashtag_id uuid NOT NULL REFERENCES community.community_hashtags(hashtag_id) ON DELETE CASCADE,
        alias_name varchar(100) NOT NULL UNIQUE,
        created_at timestamptz NOT NULL DEFAULT now()
      );
    `);

    // 3. Community Publishers Gating Table
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_publishers (
        publisher_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL UNIQUE,
        display_name varchar(200) NOT NULL,
        specialty varchar(120),
        bio text,
        status varchar(32) NOT NULL DEFAULT 'PENDING',
        is_verified boolean NOT NULL DEFAULT false,
        requires_pre_publication_approval boolean NOT NULL DEFAULT false,
        notes text,
        rejection_reason text,
        reviewed_by uuid,
        reviewed_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
    `);

    // 4. User Feed Preferences Table
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_user_feed_preferences (
        preference_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL UNIQUE,
        has_completed_onboarding boolean NOT NULL DEFAULT false,
        personalization_enabled boolean NOT NULL DEFAULT true,
        preferred_content_types text[] NOT NULL DEFAULT '{}',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
    `);

    // 5. User Followed Hashtags Table
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_user_followed_hashtags (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL,
        hashtag_id uuid NOT NULL REFERENCES community.community_hashtags(hashtag_id) ON DELETE CASCADE,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_user_followed_hashtag UNIQUE (user_id, hashtag_id)
      );
    `);

    // 6. User Hidden Authors Table
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_user_hidden_authors (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL,
        author_user_id uuid NOT NULL,
        reason text,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_user_hidden_author UNIQUE (user_id, author_user_id)
      );
    `);

    // 7. User Not-Interested Posts Table
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_user_not_interested (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL,
        post_id uuid NOT NULL,
        reason text,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT uq_user_not_interested UNIQUE (user_id, post_id)
      );
    `);

    // 8. Ranking Configs Table
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_feed_ranking_configs (
        config_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        version int NOT NULL UNIQUE,
        is_active boolean NOT NULL DEFAULT false,
        interest_relevance_weight numeric(5,2) NOT NULL DEFAULT 0.25,
        following_relevance_weight numeric(5,2) NOT NULL DEFAULT 0.20,
        recency_weight numeric(5,2) NOT NULL DEFAULT 0.20,
        engagement_quality_weight numeric(5,2) NOT NULL DEFAULT 0.15,
        content_quality_weight numeric(5,2) NOT NULL DEFAULT 0.10,
        exploration_weight numeric(5,2) NOT NULL DEFAULT 0.10,
        time_decay_half_life_hours int NOT NULL DEFAULT 48,
        author_diversity_limit int NOT NULL DEFAULT 2,
        topic_diversity_limit int NOT NULL DEFAULT 3,
        created_by uuid,
        created_at timestamptz NOT NULL DEFAULT now()
      );
    `);

    // 9. Seed Baseline Ranking Config (Version 1)
    await q.query(`
      INSERT INTO community.community_feed_ranking_configs (
        version, is_active, interest_relevance_weight, following_relevance_weight,
        recency_weight, engagement_quality_weight, content_quality_weight,
        exploration_weight, time_decay_half_life_hours, author_diversity_limit, topic_diversity_limit
      ) VALUES (
        1, true, 0.25, 0.20, 0.20, 0.15, 0.10, 0.10, 48, 2, 3
      ) ON CONFLICT (version) DO NOTHING;
    `);

    // 10. Indexes for Fast Ranking, Feed, and Follow lookups
    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_hashtags_slug ON community.community_hashtags (slug);
      CREATE INDEX IF NOT EXISTS ix_hashtags_featured ON community.community_hashtags (is_featured, usage_count DESC);
      CREATE INDEX IF NOT EXISTS ix_publishers_user_status ON community.community_publishers (user_id, status);
      CREATE INDEX IF NOT EXISTS ix_user_followed_hashtags_user ON community.community_user_followed_hashtags (user_id);
      CREATE INDEX IF NOT EXISTS ix_user_hidden_authors_user ON community.community_user_hidden_authors (user_id);
      CREATE INDEX IF NOT EXISTS ix_user_not_interested_user ON community.community_user_not_interested (user_id);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;
    await q.query(`DROP TABLE IF EXISTS community.community_feed_ranking_configs;`);
    await q.query(`DROP TABLE IF EXISTS community.community_user_not_interested;`);
    await q.query(`DROP TABLE IF EXISTS community.community_user_hidden_authors;`);
    await q.query(`DROP TABLE IF EXISTS community.community_user_followed_hashtags;`);
    await q.query(`DROP TABLE IF EXISTS community.community_user_feed_preferences;`);
    await q.query(`DROP TABLE IF EXISTS community.community_publishers;`);
    await q.query(`DROP TABLE IF EXISTS community.community_hashtag_synonyms;`);
    await q.query(`DROP TABLE IF EXISTS community.community_hashtags;`);
  }
}
