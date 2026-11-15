import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Phase 6 — Care Community Foundation.
 *
 * New `community` schema (11 tables, FORCE RLS) for provider-led health
 * education and communities, strictly isolated from clinical/consultation data.
 *
 * Entities:
 *  1. community.communities — provider communities (D25: 1 active per provider)
 *  2. community.community_memberships — member roles & access states
 *  3. community.community_posts — announcements, educational, Q&A, discussions
 *  4. community.community_post_revisions — traceable edit history
 *  5. community.community_comments — nested discussions with depth control
 *  6. community.community_reports — report queue for violations
 *  7. community.community_moderation_actions — administrative actions & sanctions
 *  8. community.community_moderation_appeals — appeals against actions
 *  9. community.community_invitations — scoped, expiring invitations
 * 10. community.provider_follows — independent provider follow relationship
 * 11. community.notification_preferences — per-community notification controls
 *
 * Architecture Invariant: Community is completely decoupled from Consultation,
 * CareRequest, CareAssignment, CareSession, Booking, Payment, and ClinicalRecord.
 */
export class Phase6CareCommunityFoundation1799900002033
  implements MigrationInterface
{
  name = 'Phase6CareCommunityFoundation1799900002033';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;

    // ── 1. Create community schema ─────────────────────────────────────
    await q.query(`CREATE SCHEMA IF NOT EXISTS community`);

    // ── 2. community.communities ───────────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.communities (
        community_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        provider_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE RESTRICT,
        name varchar(150) NOT NULL,
        slug varchar(180) NOT NULL UNIQUE,
        description text,
        category varchar(80) NOT NULL DEFAULT 'GENERAL_HEALTH',
        language varchar(10) NOT NULL DEFAULT 'fa',
        timezone varchar(64) NOT NULL DEFAULT 'Asia/Tehran',
        access_mode varchar(30) NOT NULL DEFAULT 'PUBLIC'
          CHECK (access_mode IN ('PUBLIC', 'APPROVAL_REQUIRED', 'INVITE_ONLY')),
        status varchar(30) NOT NULL DEFAULT 'DRAFT'
          CHECK (status IN ('DRAFT', 'PENDING_REVIEW', 'ACTIVE', 'PAUSED', 'SUSPENDED', 'ARCHIVED')),
        rules jsonb NOT NULL DEFAULT '[]'::jsonb,
        avatar_key varchar(255),
        cover_key varchar(255),
        member_count int NOT NULL DEFAULT 0 CHECK (member_count >= 0),
        post_count int NOT NULL DEFAULT 0 CHECK (post_count >= 0),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        submitted_at timestamptz,
        approved_at timestamptz,
        approved_by uuid REFERENCES auth.users(user_id),
        activated_at timestamptz,
        paused_at timestamptz,
        suspended_at timestamptz,
        suspended_by uuid REFERENCES auth.users(user_id),
        suspension_reason text,
        archived_at timestamptz
      )
    `);
    // D25: One non-archived community per provider
    await q.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_communities_active_provider
      ON community.communities (provider_user_id)
      WHERE status NOT IN ('ARCHIVED');
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_communities_slug ON community.communities (slug)`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_communities_status ON community.communities (status)`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_communities_category ON community.communities (category, status)`,
    );

    // ── 3. community.community_memberships ─────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_memberships (
        membership_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        community_id uuid NOT NULL REFERENCES community.communities(community_id) ON DELETE CASCADE,
        user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE CASCADE,
        role varchar(20) NOT NULL DEFAULT 'MEMBER'
          CHECK (role IN ('OWNER', 'MODERATOR', 'MEMBER')),
        status varchar(30) NOT NULL DEFAULT 'ACTIVE'
          CHECK (status IN ('INVITED', 'PENDING_APPROVAL', 'ACTIVE', 'LEFT', 'REMOVED', 'BANNED', 'EXPIRED')),
        join_source varchar(30) NOT NULL DEFAULT 'DIRECT'
          CHECK (join_source IN ('DIRECT', 'INVITATION', 'APPROVAL_REQUEST', 'OWNER_CREATION')),
        invitation_id uuid,
        requested_at timestamptz,
        approved_at timestamptz,
        approved_by uuid REFERENCES auth.users(user_id),
        activated_at timestamptz NOT NULL DEFAULT now(),
        exit_at timestamptz,
        restriction_reason text,
        restriction_expires_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (community_id, user_id)
      )
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_memberships_user ON community.community_memberships (user_id, status)`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_memberships_community ON community.community_memberships (community_id, status, role)`,
    );

    // ── 4. community.community_posts ───────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_posts (
        post_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        community_id uuid NOT NULL REFERENCES community.communities(community_id) ON DELETE CASCADE,
        author_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE CASCADE,
        author_role varchar(20) NOT NULL DEFAULT 'MEMBER',
        post_type varchar(30) NOT NULL DEFAULT 'MEMBER_DISCUSSION'
          CHECK (post_type IN ('ANNOUNCEMENT', 'EDUCATIONAL_POST', 'COMMUNITY_QA', 'MEMBER_DISCUSSION')),
        title varchar(300),
        body text NOT NULL,
        status varchar(20) NOT NULL DEFAULT 'PUBLISHED'
          CHECK (status IN ('DRAFT', 'PUBLISHED', 'HIDDEN', 'REMOVED', 'ARCHIVED')),
        is_pinned boolean NOT NULL DEFAULT false,
        is_comments_locked boolean NOT NULL DEFAULT false,
        comments_count int NOT NULL DEFAULT 0 CHECK (comments_count >= 0),
        views_count int NOT NULL DEFAULT 0 CHECK (views_count >= 0),
        media_keys text[] NOT NULL DEFAULT '{}',
        created_at timestamptz NOT NULL DEFAULT now(),
        published_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        removed_at timestamptz,
        removed_by uuid REFERENCES auth.users(user_id),
        removal_reason text
      )
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_posts_community_feed ON community.community_posts (community_id, status, is_pinned DESC, published_at DESC)`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_posts_author ON community.community_posts (author_user_id, published_at DESC)`,
    );

    // ── 5. community.community_post_revisions ──────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_post_revisions (
        revision_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        post_id uuid NOT NULL REFERENCES community.community_posts(post_id) ON DELETE CASCADE,
        author_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE CASCADE,
        title varchar(300),
        body text NOT NULL,
        edit_summary varchar(255),
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_post_revisions_post ON community.community_post_revisions (post_id, created_at DESC)`,
    );

    // ── 6. community.community_comments ────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_comments (
        comment_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        post_id uuid NOT NULL REFERENCES community.community_posts(post_id) ON DELETE CASCADE,
        community_id uuid NOT NULL REFERENCES community.communities(community_id) ON DELETE CASCADE,
        author_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE CASCADE,
        parent_comment_id uuid REFERENCES community.community_comments(comment_id) ON DELETE CASCADE,
        depth int NOT NULL DEFAULT 0 CHECK (depth >= 0 AND depth <= 3),
        body text NOT NULL,
        status varchar(20) NOT NULL DEFAULT 'PUBLISHED'
          CHECK (status IN ('PUBLISHED', 'HIDDEN', 'REMOVED')),
        is_locked boolean NOT NULL DEFAULT false,
        replies_count int NOT NULL DEFAULT 0 CHECK (replies_count >= 0),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        removed_at timestamptz,
        removed_by uuid REFERENCES auth.users(user_id),
        removal_reason text
      )
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_comments_post ON community.community_comments (post_id, status, created_at ASC)`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_comments_parent ON community.community_comments (parent_comment_id, created_at ASC)`,
    );

    // ── 7. community.community_reports ─────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_reports (
        report_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        reporter_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE CASCADE,
        community_id uuid NOT NULL REFERENCES community.communities(community_id) ON DELETE CASCADE,
        target_type varchar(30) NOT NULL
          CHECK (target_type IN ('POST', 'COMMENT', 'COMMUNITY', 'MEMBER')),
        target_id uuid NOT NULL,
        violation_category varchar(50) NOT NULL
          CHECK (violation_category IN (
            'HARASSMENT', 'THREATS', 'PRIVACY_VIOLATION', 'HEALTH_MISINFORMATION',
            'IMPERSONATION', 'SPAM', 'FRAUD', 'INAPPROPRIATE', 'RULES_VIOLATION', 'OTHER'
          )),
        description text,
        status varchar(30) NOT NULL DEFAULT 'SUBMITTED'
          CHECK (status IN ('SUBMITTED', 'TRIAGED', 'UNDER_REVIEW', 'ACTIONED', 'REJECTED', 'CLOSED')),
        assigned_to uuid REFERENCES auth.users(user_id),
        resolution_reason text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        resolved_at timestamptz,
        resolved_by uuid REFERENCES auth.users(user_id)
      )
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_reports_community_status ON community.community_reports (community_id, status, created_at DESC)`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_reports_target ON community.community_reports (target_type, target_id)`,
    );

    // ── 8. community.community_moderation_actions ──────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_moderation_actions (
        action_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        community_id uuid NOT NULL REFERENCES community.communities(community_id) ON DELETE CASCADE,
        actor_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE CASCADE,
        target_type varchar(30) NOT NULL
          CHECK (target_type IN ('POST', 'COMMENT', 'COMMUNITY', 'MEMBER')),
        target_id uuid NOT NULL,
        action_type varchar(40) NOT NULL
          CHECK (action_type IN (
            'WARNING', 'HIDE_CONTENT', 'REMOVE_CONTENT', 'LOCK_COMMENTS',
            'RESTRICT_MEMBER', 'SUSPEND_MEMBER', 'BAN_MEMBER',
            'SUSPEND_COMMUNITY', 'RESTORE_CONTENT', 'RESTORE_MEMBER', 'RESTORE_COMMUNITY'
          )),
        reason text NOT NULL,
        report_id uuid REFERENCES community.community_reports(report_id) ON DELETE SET NULL,
        previous_state jsonb,
        new_state jsonb,
        expires_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_mod_actions_community ON community.community_moderation_actions (community_id, created_at DESC)`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_mod_actions_target ON community.community_moderation_actions (target_type, target_id)`,
    );

    // ── 9. community.community_moderation_appeals ──────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_moderation_appeals (
        appeal_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        action_id uuid NOT NULL REFERENCES community.community_moderation_actions(action_id) ON DELETE CASCADE,
        appellant_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE CASCADE,
        reason text NOT NULL,
        status varchar(30) NOT NULL DEFAULT 'SUBMITTED'
          CHECK (status IN ('SUBMITTED', 'UNDER_REVIEW', 'ACCEPTED', 'REJECTED')),
        reviewed_by uuid REFERENCES auth.users(user_id),
        decision_reason text,
        created_at timestamptz NOT NULL DEFAULT now(),
        resolved_at timestamptz
      )
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_appeals_action ON community.community_moderation_appeals (action_id)`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_appeals_status ON community.community_moderation_appeals (status, created_at DESC)`,
    );

    // ── 10. community.community_invitations ────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.community_invitations (
        invitation_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        community_id uuid NOT NULL REFERENCES community.communities(community_id) ON DELETE CASCADE,
        inviter_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE CASCADE,
        invitee_user_id uuid REFERENCES auth.users(user_id) ON DELETE CASCADE,
        invite_code varchar(64) NOT NULL UNIQUE,
        status varchar(20) NOT NULL DEFAULT 'PENDING'
          CHECK (status IN ('PENDING', 'ACCEPTED', 'DECLINED', 'REVOKED', 'EXPIRED')),
        expires_at timestamptz NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        accepted_at timestamptz
      )
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_invitations_code ON community.community_invitations (invite_code)`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_invitations_community ON community.community_invitations (community_id, status)`,
    );

    // ── 11. community.provider_follows ─────────────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.provider_follows (
        follow_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        provider_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE CASCADE,
        follower_user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE CASCADE,
        created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (provider_user_id, follower_user_id)
      )
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_follows_follower ON community.provider_follows (follower_user_id, created_at DESC)`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_follows_provider ON community.provider_follows (provider_user_id, created_at DESC)`,
    );

    // ── 12. community.notification_preferences ─────────────────────────
    await q.query(`
      CREATE TABLE IF NOT EXISTS community.notification_preferences (
        preference_id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        user_id uuid NOT NULL REFERENCES auth.users(user_id) ON DELETE CASCADE,
        community_id uuid REFERENCES community.communities(community_id) ON DELETE CASCADE,
        announcements_enabled boolean NOT NULL DEFAULT true,
        educational_enabled boolean NOT NULL DEFAULT true,
        comments_enabled boolean NOT NULL DEFAULT true,
        mentions_enabled boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (user_id, community_id)
      )
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS ix_notif_prefs_user ON community.notification_preferences (user_id)`,
    );

    // ── 13. Row-Level Security ─────────────────────────────────────────
    const communityTables = [
      'communities',
      'community_memberships',
      'community_posts',
      'community_post_revisions',
      'community_comments',
      'community_reports',
      'community_moderation_actions',
      'community_moderation_appeals',
      'community_invitations',
      'provider_follows',
      'notification_preferences',
    ];

    for (const t of communityTables) {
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

    // ── 14. Seed permissions in auth.permissions ───────────────────────
    await q.query(`
      INSERT INTO auth.permissions (code, description)
      VALUES
        ('community.read', 'Read community feeds and public content'),
        ('community.manage', 'Create and manage own provider community'),
        ('community.moderate', 'Moderate posts, comments, and members in community'),
        ('community.admin', 'Platform governance: review, approve, suspend, restore communities and manage reports')
      ON CONFLICT (code) DO NOTHING
    `);

    // ── 15. Grant runtime privileges to yara_runtime if role exists ────
    await q.query(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yara_runtime') THEN
          GRANT USAGE ON SCHEMA community TO yara_runtime;
          GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA community TO yara_runtime;
        END IF;
      END
      $$;
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const q = queryRunner;

    // Drop tables in reverse dependency order
    await q.query(
      `DROP TABLE IF EXISTS community.notification_preferences CASCADE`,
    );
    await q.query(`DROP TABLE IF EXISTS community.provider_follows CASCADE`);
    await q.query(
      `DROP TABLE IF EXISTS community.community_invitations CASCADE`,
    );
    await q.query(
      `DROP TABLE IF EXISTS community.community_moderation_appeals CASCADE`,
    );
    await q.query(
      `DROP TABLE IF EXISTS community.community_moderation_actions CASCADE`,
    );
    await q.query(`DROP TABLE IF EXISTS community.community_reports CASCADE`);
    await q.query(`DROP TABLE IF EXISTS community.community_comments CASCADE`);
    await q.query(
      `DROP TABLE IF EXISTS community.community_post_revisions CASCADE`,
    );
    await q.query(`DROP TABLE IF EXISTS community.community_posts CASCADE`);
    await q.query(
      `DROP TABLE IF EXISTS community.community_memberships CASCADE`,
    );
    await q.query(`DROP TABLE IF EXISTS community.communities CASCADE`);
    await q.query(`DROP SCHEMA IF EXISTS community CASCADE`);
  }
}
