import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migration 1799900002047: Community Feed Discovery, Publisher Governance & Telemetry.
 *
 * Implements:
 * 1. community.user_hashtag_follows (user topic/hashtag subscriptions)
 * 2. community.publisher_permissions (authoring eligibility and pre-publication approval status)
 * 3. community.publisher_approval_history (audit log of author verification & approval actions)
 * 4. community.user_feed_feedback (hide, not-interested, and report interaction signals)
 * 5. community.feed_impressions (privacy-preserving read duration and engagement telemetry)
 * 6. PostgreSQL Row-Level Security (FORCE RLS) and performance indexes on all 5 tables.
 */
export class CommunityFeedGovernanceAndTelemetry1799900002047
  implements MigrationInterface
{
  name = 'CommunityFeedGovernanceAndTelemetry1799900002047';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;

    // ── 1. community.user_hashtag_follows ──────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.user_hashtag_follows (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE CASCADE,
        hashtag_id uuid NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT UQ_user_hashtag_follow UNIQUE (user_id, hashtag_id)
      );
      CREATE INDEX IF NOT EXISTS IX_user_hashtag_follows_user ON community.user_hashtag_follows (user_id);
    `);

    // ── 2. community.publisher_permissions ─────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.publisher_permissions (
        permission_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL UNIQUE REFERENCES auth.users(user_id) ON DELETE CASCADE,
        status varchar(30) NOT NULL DEFAULT 'NOT_REQUESTED',
        requires_pre_publication_approval boolean NOT NULL DEFAULT false,
        application_notes text,
        decision_reason text,
        decided_by uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        decided_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT UQ_publisher_permissions_user UNIQUE (user_id)
      );
      CREATE INDEX IF NOT EXISTS IX_publisher_permissions_status ON community.publisher_permissions (status);
    `);

    // ── 3. community.publisher_approval_history ────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.publisher_approval_history (
        history_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE CASCADE,
        action varchar(30) NOT NULL,
        previous_status varchar(30) NOT NULL,
        new_status varchar(30) NOT NULL,
        reason text,
        actor_user_id uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS IX_publisher_approval_history_user ON community.publisher_approval_history (user_id, created_at);
    `);

    // ── 4. community.user_feed_feedback ────────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.user_feed_feedback (
        feedback_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE CASCADE,
        post_id uuid NOT NULL,
        author_user_id uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        feedback_type varchar(30) NOT NULL,
        reason text,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS IX_user_feed_feedback_user_post ON community.user_feed_feedback (user_id, post_id);
    `);

    // ── 5. community.feed_impressions ──────────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.feed_impressions (
        impression_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        post_id uuid NOT NULL,
        user_id uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        feed_tab varchar(50) NOT NULL DEFAULT 'for_you',
        read_duration_seconds int NOT NULL DEFAULT 0,
        is_engaged boolean NOT NULL DEFAULT false,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS IX_feed_impressions_post ON community.feed_impressions (post_id, created_at);
      CREATE INDEX IF NOT EXISTS IX_feed_impressions_user ON community.feed_impressions (user_id, created_at);
    `);

    // ── 6. Row-Level Security on all 5 tables ────────────────────────────────
    const tables = [
      'user_hashtag_follows',
      'publisher_permissions',
      'publisher_approval_history',
      'user_feed_feedback',
      'feed_impressions',
    ];

    for (const table of tables) {
      await q.query(`ALTER TABLE community.${table} ENABLE ROW LEVEL SECURITY;`);
      await q.query(`ALTER TABLE community.${table} FORCE ROW LEVEL SECURITY;`);
      await q.query(`
        CREATE POLICY ${table}_rls_policy ON community.${table}
          AS PERMISSIVE
          FOR ALL
          TO PUBLIC
          USING (
            current_setting('app.service_context', true) IN ('community-feed', 'cron', 'system-bootstrap')
            OR current_setting('app.bypass_rls', true) = 'on'
            OR (NULLIF(current_setting('app.user_id', true), '') IS NOT NULL)
          );
      `);
    }
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;
    await q.query(`DROP TABLE IF EXISTS community.feed_impressions CASCADE;`);
    await q.query(`DROP TABLE IF EXISTS community.user_feed_feedback CASCADE;`);
    await q.query(`DROP TABLE IF EXISTS community.publisher_approval_history CASCADE;`);
    await q.query(`DROP TABLE IF EXISTS community.publisher_permissions CASCADE;`);
    await q.query(`DROP TABLE IF EXISTS community.user_hashtag_follows CASCADE;`);
  }
}
