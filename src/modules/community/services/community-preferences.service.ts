import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import {
  FeedPreferenceEntity,
  FeedFeedbackEntity,
  FeedFeedbackType,
  HashtagEntity,
} from '../entities/feed-entities';

export const STANDARD_CONTENT_TYPES = [
  { key: 'text', title: 'نکات کوتاه آموزشی' },
  { key: 'article', title: 'مقاله‌های تخصصی و جامع' },
  { key: 'image', title: 'اینفوگرافیک و محتوای تصویری' },
  { key: 'poll', title: 'نظرسنجی‌های سلامت' },
];

@Injectable()
export class CommunityPreferencesService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /**
   * Get Feed Onboarding Baseline Data (Featured Tags, Suggested Publishers, Format Preferences).
   */
  async getOnboardingData(userId: string): Promise<{
    featured_hashtags: HashtagEntity[];
    suggested_publishers: Array<Record<string, unknown>>;
    content_types: typeof STANDARD_CONTENT_TYPES;
    has_completed_onboarding: boolean;
  }> {
    const [pref] = await this.dataSource.query<FeedPreferenceEntity[]>(
      `SELECT * FROM community.user_feed_preferences WHERE user_id = $1 LIMIT 1`,
      [userId],
    );

    const featuredHashtags = await this.dataSource.query<HashtagEntity[]>(
      `SELECT * FROM community.hashtags
       WHERE status = 'ACTIVE'
       ORDER BY is_featured DESC, usage_count DESC, trending_score DESC
       LIMIT 15`,
    );

    const suggestedPublishers = await this.dataSource.query<Array<Record<string, unknown>>>(
      `SELECT u.user_id, u.email, u.role, pp.status as publisher_status,
              (SELECT COUNT(*) FROM community.community_posts cp WHERE cp.author_user_id = u.user_id AND cp.status = 'PUBLISHED') as posts_count
       FROM community.publisher_permissions pp
       INNER JOIN users u ON u.user_id = pp.user_id
       WHERE pp.status = 'APPROVED'
       LIMIT 8`,
    );

    return {
      featured_hashtags: featuredHashtags,
      suggested_publishers: suggestedPublishers,
      content_types: STANDARD_CONTENT_TYPES,
      has_completed_onboarding: pref?.onboarding_completed ?? false,
    };
  }

  /**
   * Complete First-Time Onboarding Flow.
   */
  async completeOnboarding(
    userId: string,
    payload: {
      selected_hashtag_ids?: string[];
      followed_publisher_ids?: string[];
      preferred_content_types?: string[];
    },
  ): Promise<FeedPreferenceEntity> {
    return this.dataSource.transaction(async (manager: EntityManager) => {
      // 1. Follow selected hashtags
      if (payload.selected_hashtag_ids && payload.selected_hashtag_ids.length > 0) {
        for (const hid of payload.selected_hashtag_ids) {
          await manager.query(
            `INSERT INTO community.user_hashtag_follows (user_id, hashtag_id)
             VALUES ($1, $2)
             ON CONFLICT (user_id, hashtag_id) DO NOTHING`,
            [userId, hid],
          );
        }
      }

      // 2. Follow selected publishers
      if (payload.followed_publisher_ids && payload.followed_publisher_ids.length > 0) {
        for (const pid of payload.followed_publisher_ids) {
          if (pid !== userId) {
            await manager.query(
              `INSERT INTO community.provider_follows (follower_user_id, provider_user_id)
               VALUES ($1, $2)
               ON CONFLICT (follower_user_id, provider_user_id) DO NOTHING`,
              [userId, pid],
            );
          }
        }
      }

      // 3. Upsert preferences record
      const contentTypes = payload.preferred_content_types && payload.preferred_content_types.length > 0
        ? payload.preferred_content_types
        : ['text', 'article', 'image', 'poll'];

      const rows = await manager.query<FeedPreferenceEntity[]>(
        `INSERT INTO community.user_feed_preferences
           (user_id, onboarding_completed, onboarding_completed_at, personalization_enabled, preferred_content_types)
         VALUES ($1, true, now(), true, $2)
         ON CONFLICT (user_id) DO UPDATE
           SET onboarding_completed = true,
               onboarding_completed_at = now(),
               personalization_enabled = true,
               preferred_content_types = $2,
               updated_at = now()
         RETURNING *`,
        [userId, contentTypes],
      );

      return rows[0];
    });
  }

  /**
   * Skip Onboarding (Cold Start).
   */
  async skipOnboarding(userId: string): Promise<FeedPreferenceEntity> {
    const rows = await this.dataSource.query<FeedPreferenceEntity[]>(
      `INSERT INTO community.user_feed_preferences
         (user_id, onboarding_completed, onboarding_completed_at, personalization_enabled, preferred_content_types)
       VALUES ($1, true, now(), true, '{text,article,image,poll}')
       ON CONFLICT (user_id) DO UPDATE
         SET onboarding_completed = true,
             onboarding_completed_at = now(),
             updated_at = now()
       RETURNING *`,
      [userId],
    );
    return rows[0];
  }

  /**
   * Get User Feed Preferences.
   */
  async getPreferences(userId: string): Promise<{
    preference: FeedPreferenceEntity | null;
    followed_hashtags: HashtagEntity[];
    followed_publishers_count: number;
  }> {
    const [pref] = await this.dataSource.query<FeedPreferenceEntity[]>(
      `SELECT * FROM community.user_feed_preferences WHERE user_id = $1 LIMIT 1`,
      [userId],
    );

    const followedHashtags = await this.dataSource.query<HashtagEntity[]>(
      `SELECT h.* FROM community.hashtags h
       INNER JOIN community.user_hashtag_follows uf ON uf.hashtag_id = h.hashtag_id
       WHERE uf.user_id = $1 AND h.status = 'ACTIVE'`,
      [userId],
    );

    const [fpCount] = await this.dataSource.query<Array<{ count: string }>>(
      `SELECT COUNT(*) as count FROM community.provider_follows WHERE follower_user_id = $1`,
      [userId],
    );

    return {
      preference: pref || null,
      followed_hashtags: followedHashtags,
      followed_publishers_count: Number(fpCount?.count ?? 0),
    };
  }

  /**
   * Update Feed Preferences.
   */
  async updatePreferences(
    userId: string,
    payload: {
      personalization_enabled?: boolean;
      preferred_content_types?: string[];
    },
  ): Promise<FeedPreferenceEntity> {
    const rows = await this.dataSource.query<FeedPreferenceEntity[]>(
      `INSERT INTO community.user_feed_preferences
         (user_id, onboarding_completed, personalization_enabled, preferred_content_types)
       VALUES ($1, true, COALESCE($2, true), COALESCE($3, '{text,article,image,poll}'))
       ON CONFLICT (user_id) DO UPDATE
         SET personalization_enabled = COALESCE($2, community.user_feed_preferences.personalization_enabled),
             preferred_content_types = COALESCE($3, community.user_feed_preferences.preferred_content_types),
             updated_at = now()
       RETURNING *`,
      [userId, payload.personalization_enabled, payload.preferred_content_types],
    );
    return rows[0];
  }

  /**
   * Reset Preferences.
   */
  async resetPreferences(userId: string): Promise<{ reset: boolean }> {
    return this.dataSource.transaction(async (manager: EntityManager) => {
      await manager.query(`DELETE FROM community.user_hashtag_follows WHERE user_id = $1`, [userId]);
      await manager.query(`DELETE FROM community.user_feed_feedback WHERE user_id = $1`, [userId]);
      await manager.query(
        `UPDATE community.user_feed_preferences
         SET onboarding_completed = false,
             personalization_enabled = true,
             preferred_content_types = '{text,article,image,poll}',
             updated_at = now()
         WHERE user_id = $1`,
        [userId],
      );
      return { reset: true };
    });
  }

  /**
   * Record User Negative Feedback (Hide, Not Interested, Report).
   */
  async recordFeedback(
    userId: string,
    postId: string,
    feedbackType: FeedFeedbackType,
    reason?: string,
  ): Promise<{ recorded: boolean }> {
    const [post] = await this.dataSource.query<Array<{ author_user_id: string }>>(
      `SELECT author_user_id FROM community.community_posts WHERE post_id = $1 LIMIT 1`,
      [postId],
    );

    await this.dataSource.query(
      `INSERT INTO community.user_feed_feedback
         (user_id, post_id, author_user_id, feedback_type, reason)
       VALUES ($1, $2, $3, $4, $5)`,
      [userId, postId, post?.author_user_id ?? null, feedbackType, reason ?? null],
    );

    return { recorded: true };
  }
}
