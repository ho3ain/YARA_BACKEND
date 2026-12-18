import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migration: Community Sponsored Content & Intelligent Audience Targeting Campaigns
 *
 * Implements:
 * 1. community.community_sponsored_campaigns — Sponsored creative campaigns with precise targeting rules
 * 2. community.community_sponsored_events — High-resolution telemetry for impressions, clicks & conversions
 * 3. Row-Level Security (FORCE RLS) on sponsored tables
 * 4. Permissions for campaign governance & analytics
 */
export class CommunitySponsoredContentCampaigns1799900002042
  implements MigrationInterface
{
  name = 'CommunitySponsoredContentCampaigns1799900002042';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;

    // ── 1. Create Sponsored Campaigns Table ────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_sponsored_campaigns (
        campaign_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        title varchar(200) NOT NULL,
        sponsor_name varchar(150) NOT NULL,
        sponsor_logo text,
        content_type varchar(30) NOT NULL DEFAULT 'IN_FEED_CREATIVE'
          CHECK (content_type IN ('IN_FEED_CREATIVE', 'LINKED_POST', 'BANNER')),
        post_id uuid REFERENCES community.community_posts(post_id) ON DELETE SET NULL,
        creative_title varchar(255) NOT NULL,
        creative_body text NOT NULL,
        creative_media_url text,
        cta_label varchar(50) NOT NULL DEFAULT 'مشاهده بیشتر',
        cta_url text NOT NULL,
        cta_action_type varchar(30) NOT NULL DEFAULT 'EXTERNAL_URL'
          CHECK (cta_action_type IN ('EXTERNAL_URL', 'DEEP_LINK_DOCTOR', 'DEEP_LINK_SERVICE', 'DEEP_LINK_ARTICLE')),
        status varchar(30) NOT NULL DEFAULT 'DRAFT'
          CHECK (status IN ('DRAFT', 'ACTIVE', 'PAUSED', 'COMPLETED', 'ARCHIVED')),
        start_at timestamptz NOT NULL DEFAULT now(),
        end_at timestamptz,
        impressions_cap int,
        clicks_cap int,
        frequency_cap_per_user_per_day int NOT NULL DEFAULT 2,
        priority int NOT NULL DEFAULT 1,
        targeting_rules jsonb NOT NULL DEFAULT '{}'::jsonb,
        impressions_count int NOT NULL DEFAULT 0 CHECK (impressions_count >= 0),
        unique_impressions_count int NOT NULL DEFAULT 0 CHECK (unique_impressions_count >= 0),
        clicks_count int NOT NULL DEFAULT 0 CHECK (clicks_count >= 0),
        conversions_count int NOT NULL DEFAULT 0 CHECK (conversions_count >= 0),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        created_by uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        updated_by uuid REFERENCES auth.users(user_id) ON DELETE SET NULL
      )
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_sponsored_campaigns_status
      ON community.community_sponsored_campaigns (status, start_at, end_at);
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_sponsored_campaigns_priority
      ON community.community_sponsored_campaigns (priority DESC, created_at DESC);
    `);

    // ── 2. Create Sponsored Telemetry Events Table ─────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_sponsored_events (
        event_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        campaign_id uuid NOT NULL REFERENCES community.community_sponsored_campaigns(campaign_id) ON DELETE CASCADE,
        user_id uuid REFERENCES auth.users(user_id) ON DELETE SET NULL,
        action_type varchar(30) NOT NULL
          CHECK (action_type IN ('IMPRESSION', 'CLICK', 'CONVERSION', 'HIDE', 'REPORT')),
        user_topic_id uuid,
        user_city varchar(100),
        client_platform varchar(50) NOT NULL DEFAULT 'MOBILE_APP',
        metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
        occurred_at timestamptz NOT NULL DEFAULT now(),
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);

    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_sponsored_events_campaign_action
      ON community.community_sponsored_events (campaign_id, action_type, occurred_at DESC);
    `);
    await q.query(`
      CREATE INDEX IF NOT EXISTS ix_sponsored_events_user_campaign
      ON community.community_sponsored_events (user_id, campaign_id, occurred_at DESC);
    `);

    // ── 3. Row Level Security on Sponsored Tables ─────────────────────
    const tables = ['community_sponsored_campaigns', 'community_sponsored_events'];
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

    // ── 4. Seed Permissions ───────────────────────────────────────────
    await q.query(`
      INSERT INTO auth.permissions (code, description)
      VALUES
        ('community.campaigns.manage', 'Create, update, pause, resume and target sponsored campaigns in Explore'),
        ('community.campaigns.read', 'View list of sponsored campaigns in Explore'),
        ('community.campaigns.analytics', 'Access high-resolution tracking, CTR, and audience conversion analytics')
      ON CONFLICT (code) DO NOTHING;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;
    await q.query(`DROP TABLE IF EXISTS community.community_sponsored_events CASCADE;`);
    await q.query(`DROP TABLE IF EXISTS community.community_sponsored_campaigns CASCADE;`);
  }
}
