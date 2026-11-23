import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 6 & Contents Integration Migration.
 * Adds rich content fields, SEO metadata, reaction counters, poll data,
 * scientific review info, and author pre-approval policies to community schema.
 */
export class Phase6CareCommunityContentsEngine1799900002034
  implements MigrationInterface
{
  name = 'Phase6CareCommunityContentsEngine1799900002034';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;

    // 1. Add mandatory_pre_approval policy to auth.users if not present
    await q.query(`
      ALTER TABLE auth.users
      ADD COLUMN IF NOT EXISTS mandatory_pre_approval boolean NOT NULL DEFAULT false;
    `);

    // 2. Expand community.community_posts table with rich content & SEO fields
    await q.query(`
      ALTER TABLE community.community_posts
      ADD COLUMN IF NOT EXISTS summary text,
      ADD COLUMN IF NOT EXISTS featured_image_url text,
      ADD COLUMN IF NOT EXISTS specialty varchar(120),
      ADD COLUMN IF NOT EXISTS topics text[] NOT NULL DEFAULT '{}',
      ADD COLUMN IF NOT EXISTS reading_time_minutes int NOT NULL DEFAULT 3,
      ADD COLUMN IF NOT EXISTS likes_count int NOT NULL DEFAULT 0 CHECK (likes_count >= 0),
      ADD COLUMN IF NOT EXISTS reaction_clap_count int NOT NULL DEFAULT 0 CHECK (reaction_clap_count >= 0),
      ADD COLUMN IF NOT EXISTS reaction_insight_count int NOT NULL DEFAULT 0 CHECK (reaction_insight_count >= 0),
      ADD COLUMN IF NOT EXISTS reaction_heart_count int NOT NULL DEFAULT 0 CHECK (reaction_heart_count >= 0),
      ADD COLUMN IF NOT EXISTS bookmarks_count int NOT NULL DEFAULT 0 CHECK (bookmarks_count >= 0),
      ADD COLUMN IF NOT EXISTS shares_count int NOT NULL DEFAULT 0 CHECK (shares_count >= 0),
      ADD COLUMN IF NOT EXISTS poll_data jsonb,
      ADD COLUMN IF NOT EXISTS scientific_review jsonb;
    `);

    // 3. Relax post_type and status check constraints to support ARTICLE, POLL, IMAGE, PENDING_APPROVAL
    await q.query(`
      ALTER TABLE community.community_posts
      DROP CONSTRAINT IF EXISTS community_posts_post_type_check;
    `);

    await q.query(`
      ALTER TABLE community.community_posts
      ADD CONSTRAINT community_posts_post_type_check
      CHECK (post_type IN (
        'ARTICLE', 'POST', 'IMAGE', 'POLL',
        'ANNOUNCEMENT', 'EDUCATIONAL_POST',
        'COMMUNITY_QA', 'MEMBER_DISCUSSION'
      ));
    `);

    await q.query(`
      ALTER TABLE community.community_posts
      DROP CONSTRAINT IF EXISTS community_posts_status_check;
    `);

    await q.query(`
      ALTER TABLE community.community_posts
      ADD CONSTRAINT community_posts_status_check
      CHECK (status IN (
        'DRAFT', 'PENDING_APPROVAL', 'PUBLISHED',
        'HIDDEN', 'REMOVED', 'ARCHIVED'
      ));
    `);

    // 4. Create Indexes for High Performance Feeds & SEO lookups
    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_posts_knowledge_hub
      ON community.community_posts (status, post_type, specialty, published_at DESC)
      WHERE status = 'PUBLISHED' AND post_type = 'ARTICLE';
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_posts_pending_approval
      ON community.community_posts (status, created_at ASC)
      WHERE status = 'PENDING_APPROVAL';
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;
    await q.query(`DROP INDEX IF EXISTS community.ix_posts_pending_approval;`);
    await q.query(`DROP INDEX IF EXISTS community.ix_posts_knowledge_hub;`);
    await q.query(`
      ALTER TABLE community.community_posts
      DROP COLUMN IF EXISTS scientific_review,
      DROP COLUMN IF EXISTS poll_data,
      DROP COLUMN IF EXISTS shares_count,
      DROP COLUMN IF EXISTS bookmarks_count,
      DROP COLUMN IF EXISTS reaction_heart_count,
      DROP COLUMN IF EXISTS reaction_insight_count,
      DROP COLUMN IF EXISTS reaction_clap_count,
      DROP COLUMN IF EXISTS likes_count,
      DROP COLUMN IF EXISTS reading_time_minutes,
      DROP COLUMN IF EXISTS topics,
      DROP COLUMN IF EXISTS specialty,
      DROP COLUMN IF EXISTS featured_image_url,
      DROP COLUMN IF EXISTS summary;
    `);
    await q.query(`
      ALTER TABLE auth.users
      DROP COLUMN IF EXISTS mandatory_pre_approval;
    `);
  }
}
