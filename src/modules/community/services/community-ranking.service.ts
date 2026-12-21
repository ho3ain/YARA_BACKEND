import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import {
  FeedRankingConfigEntity,
  FeedFeedbackType,
} from '../entities/feed-entities';

export interface FeedItemView {
  post_id: string;
  community_id: string;
  author_user_id: string;
  author_name: string;
  author_role: string;
  author_avatar_url: string | null;
  author_is_verified: boolean;
  author_specialty: string | null;
  post_type: string;
  title: string | null;
  summary: string | null;
  body: string;
  featured_image_url: string | null;
  specialty: string | null;
  topics: string[];
  reading_time_minutes: number;
  published_at: string;
  scientific_review_attributed: boolean;
  scientific_review_specialty: string | null;
  likes_count: number;
  reaction_clap_count: number;
  reaction_insight_count: number;
  reaction_heart_count: number;
  bookmarks_count: number;
  poll_data: Record<string, unknown> | null;
  is_liked_by_me: boolean;
  my_reaction: string | null;
  is_bookmarked_by_me: boolean;
  ranking_score?: number;
  ranking_reason_code?: string;
  cursor: string;
}

export interface FeedResponse {
  items: FeedItemView[];
  next_cursor: string | null;
  has_more: boolean;
  ranking_algorithm_version: string;
  ranking_config_version: number;
}

@Injectable()
export class CommunityRankingService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /**
   * Get Active Ranking Configuration.
   */
  async getActiveConfig(): Promise<FeedRankingConfigEntity> {
    const rows = await this.dataSource.query<FeedRankingConfigEntity[]>(
      `SELECT * FROM community.community_feed_ranking_configs
       WHERE is_active = true
       ORDER BY version DESC
       LIMIT 1`,
    );

    if (rows && rows.length > 0) return rows[0];

    // Default baseline configuration if table is fresh
    return {
      config_id: 'default-config',
      version: 1,
      is_active: true,
      interest_relevance_weight: 0.25,
      following_relevance_weight: 0.20,
      recency_weight: 0.20,
      engagement_quality_weight: 0.15,
      content_quality_weight: 0.10,
      exploration_weight: 0.10,
      time_decay_half_life_hours: 48.0,
      author_diversity_limit: 2,
      topic_diversity_limit: 3,
      exploration_ratio: 0.10,
      created_by: null,
      created_at: new Date(),
    };
  }

  /**
   * Personalized FOR YOU Feed Engine (Two-Stage Architecture: Stage A Eligibility Gate -> Stage B Composite Ranking).
   */
  async getForYouFeed(userId: string, limit = 20, cursor?: string): Promise<FeedResponse> {
    const config = await this.getActiveConfig();

    // 1. Fetch user follows and negative feedback
    const followedTagsRows = await this.dataSource.query<Array<{ canonical_name: string; normalized_name?: string }>>(
      `SELECT h.canonical_name FROM community.community_hashtags h
       INNER JOIN community.community_user_followed_hashtags uf ON uf.hashtag_id = h.hashtag_id
       WHERE uf.user_id = $1`,
      [userId],
    );
    const followedTags = new Set(followedTagsRows.map((t) => t.canonical_name.toLowerCase()));

    const followedAuthorsRows = await this.dataSource.query<Array<{ provider_user_id: string }>>(
      `SELECT provider_user_id FROM community.provider_follows WHERE follower_user_id = $1`,
      [userId],
    );
    const followedAuthors = new Set(followedAuthorsRows.map((a) => a.provider_user_id));

    // Hidden posts and authors from negative user signals
    const hiddenPostsRows = await this.dataSource.query<Array<{ post_id: string }>>(
      `SELECT post_id FROM community.community_user_not_interested WHERE user_id = $1`,
      [userId],
    );
    const hiddenAuthorsRows = await this.dataSource.query<Array<{ author_user_id: string }>>(
      `SELECT author_user_id FROM community.community_user_hidden_authors WHERE user_id = $1`,
      [userId],
    );

    const hiddenPosts = new Set(hiddenPostsRows.map((f) => f.post_id));
    const hiddenAuthors = new Set(hiddenAuthorsRows.map((f) => f.author_user_id));

    // 2. Stage A: Eligibility & Safety Gate Retrieval
    const candidates = await this.dataSource.query<Array<Record<string, unknown>>>(
      `SELECT p.*,
              COALESCE(u.email, 'پزشک یارا') as author_email,
              u.role as author_system_role
       FROM community.community_posts p
       LEFT JOIN auth.users u ON u.user_id = p.author_user_id
       WHERE p.status = 'PUBLISHED'
         AND p.removed_at IS NULL
       ORDER BY p.published_at DESC
       LIMIT 200`,
    );

    // 3. Stage B: Feature Extraction & Composite Scoring
    const now = Date.now();
    const halfLifeMs = config.time_decay_half_life_hours * 3600 * 1000;
    const lambda = Math.LN2 / halfLifeMs;

    const scoredCandidates: Array<{ post: Record<string, unknown>; score: number; reason: string }> = [];

    for (const post of candidates) {
      const postId = post.post_id as string;
      const authorId = post.author_user_id as string;

      // Hard filter: Personal Hide / Mute / Not Interested
      if (hiddenPosts.has(postId) || (authorId && hiddenAuthors.has(authorId))) {
        continue;
      }

      // Feature A: Interest Relevance (Hashtags & Topics)
      const topics = Array.isArray(post.topics) ? (post.topics as string[]) : [];
      const hasTopicMatch = topics.some((t) => followedTags.has(t.replace(/^#/, '').toLowerCase()));
      const interestScore = hasTopicMatch ? 1.0 : 0.0;

      // Feature B: Following Relevance
      const isAuthorFollowed = followedAuthors.has(authorId);
      const followingScore = isAuthorFollowed ? 1.0 : (hasTopicMatch ? 0.5 : 0.0);

      // Feature C: Recency Exponential Decay e^(-lambda * deltaT)
      const publishedAtMs = new Date(post.published_at as string).getTime();
      const ageMs = Math.max(0, now - publishedAtMs);
      const recencyScore = Math.exp(-lambda * ageMs);

      // Feature D: Engagement Quality
      const likes = Number(post.likes_count || 0);
      const claps = Number(post.reaction_clap_count || 0);
      const insights = Number(post.reaction_insight_count || 0);
      const hearts = Number(post.reaction_heart_count || 0);
      const bookmarks = Number(post.bookmarks_count || 0);
      const rawEngagement = likes * 1 + claps * 1.5 + insights * 2.0 + hearts * 1.5 + bookmarks * 2.5;
      const engagementScore = Math.min(1.0, rawEngagement / 50.0);

      // Feature E: Content Quality & Scientific Review Attribution
      const reviewObj = post.scientific_review as any;
      const isScientificReview = Boolean(
        reviewObj &&
        (reviewObj.decision === 'APPROVED' || reviewObj.status === 'COMPLETED' || reviewObj.status === 'APPROVED'),
      );
      const isArticle = post.post_type === 'ARTICLE';
      const contentQualityScore = (isScientificReview ? 0.6 : 0.2) + (isArticle ? 0.4 : 0.2);

      // Feature F: Exploration discovery boost
      const explorationScore = (!isAuthorFollowed && !hasTopicMatch) ? 0.8 : 0.2;

      // Total Composite Normalized Score
      const totalScore =
        interestScore * config.interest_relevance_weight +
        followingScore * config.following_relevance_weight +
        recencyScore * config.recency_weight +
        engagementScore * config.engagement_quality_weight +
        contentQualityScore * config.content_quality_weight +
        explorationScore * config.exploration_weight;

      let reason = 'EXPLORATION';
      if (isAuthorFollowed) reason = 'FOLLOWED_AUTHOR';
      else if (hasTopicMatch) reason = 'FOLLOWED_HASHTAG';
      else if (recencyScore > 0.8) reason = 'RECENT_DISCOVERY';
      else if (isScientificReview) reason = 'PEER_REVIEWED';

      scoredCandidates.push({ post, score: totalScore, reason });
    }

    // 4. Sort by Score descending with deterministic tie-breaking
    scoredCandidates.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return new Date(b.post.published_at as string).getTime() - new Date(a.post.published_at as string).getTime();
    });

    // 5. Diversity Guardrails (Max N posts per author in feed window)
    const authorCounts = new Map<string, number>();
    const diverseItems: Array<{ post: Record<string, unknown>; score: number; reason: string }> = [];

    for (const item of scoredCandidates) {
      const authorId = item.post.author_user_id as string;
      const count = authorCounts.get(authorId) || 0;
      if (count < config.author_diversity_limit) {
        diverseItems.push(item);
        authorCounts.set(authorId, count + 1);
      }
      if (diverseItems.length >= limit) break;
    }

    // 6. Format feed views
    const formattedItems = this.formatFeedItems(diverseItems, userId);

    return {
      items: formattedItems,
      next_cursor: formattedItems.length >= limit ? formattedItems[formattedItems.length - 1].cursor : null,
      has_more: formattedItems.length >= limit,
      ranking_algorithm_version: 'v1.2.0-composite',
      ranking_config_version: config.version,
    };
  }

  /**
   * FOLLOWING Tab Feed (Strictly Followed Authors & Followed Hashtags).
   */
  async getFollowingFeed(userId: string, limit = 20, cursor?: string): Promise<FeedResponse> {
    const items = await this.dataSource.query<Array<Record<string, unknown>>>(
      `SELECT p.*,
              COALESCE(u.email, 'پزشک یارا') as author_email,
              u.role as author_system_role
       FROM community.community_posts p
       LEFT JOIN auth.users u ON u.user_id = p.author_user_id
       INNER JOIN community.provider_follows f ON f.provider_user_id = p.author_user_id
       WHERE f.follower_user_id = $1
         AND p.status = 'PUBLISHED'
         AND p.removed_at IS NULL
       ORDER BY p.published_at DESC
       LIMIT $2`,
      [userId, limit],
    );

    const scored = items.map((post) => ({ post, score: 1.0, reason: 'FOLLOWED_AUTHOR' }));
    const formatted = this.formatFeedItems(scored, userId);

    return {
      items: formatted,
      next_cursor: formatted.length >= limit ? formatted[formatted.length - 1].cursor : null,
      has_more: formatted.length >= limit,
      ranking_algorithm_version: 'v1.2.0-following',
      ranking_config_version: 1,
    };
  }

  /**
   * LATEST Tab Feed (Chronological Feed).
   */
  async getLatestFeed(userId: string, limit = 20, cursor?: string): Promise<FeedResponse> {
    const items = await this.dataSource.query<Array<Record<string, unknown>>>(
      `SELECT p.*,
              COALESCE(u.email, 'کاربر یارا') as author_email,
              u.role as author_system_role
       FROM community.community_posts p
       LEFT JOIN auth.users u ON u.user_id = p.author_user_id
       WHERE p.status = 'PUBLISHED'
         AND p.removed_at IS NULL
       ORDER BY p.published_at DESC
       LIMIT $1`,
      [limit],
    );

    const scored = items.map((post) => ({ post, score: 1.0, reason: 'CHRONOLOGICAL_LATEST' }));
    const formatted = this.formatFeedItems(scored, userId);

    return {
      items: formatted,
      next_cursor: formatted.length >= limit ? formatted[formatted.length - 1].cursor : null,
      has_more: formatted.length >= limit,
      ranking_algorithm_version: 'v1.2.0-latest',
      ranking_config_version: 1,
    };
  }

  /**
   * HASHTAG Feed (Posts tagged with specific hashtag slug).
   */
  async getHashtagFeed(hashtagSlug: string, userId: string, limit = 20, cursor?: string): Promise<FeedResponse> {
    const items = await this.dataSource.query<Array<Record<string, unknown>>>(
      `SELECT p.*,
              COALESCE(u.email, 'کاربر یارا') as author_email,
              u.role as author_system_role
       FROM community.community_posts p
       LEFT JOIN auth.users u ON u.user_id = p.author_user_id
       WHERE p.status = 'PUBLISHED'
         AND p.removed_at IS NULL
         AND ($1 = ANY(p.topics) OR p.body ILIKE '%' || $1 || '%')
       ORDER BY p.published_at DESC
       LIMIT $2`,
      [hashtagSlug, limit],
    );

    const scored = items.map((post) => ({ post, score: 1.0, reason: 'HASHTAG_MATCH' }));
    const formatted = this.formatFeedItems(scored, userId);

    return {
      items: formatted,
      next_cursor: formatted.length >= limit ? formatted[formatted.length - 1].cursor : null,
      has_more: formatted.length >= limit,
      ranking_algorithm_version: 'v1.2.0-hashtag',
      ranking_config_version: 1,
    };
  }

  /**
   * Simulation Engine for proposed ranking weights.
   */
  async simulateRankingConfig(input: {
    interest_relevance_weight?: number;
    following_relevance_weight?: number;
    recency_weight?: number;
    engagement_quality_weight?: number;
    content_quality_weight?: number;
    exploration_weight?: number;
    time_decay_half_life_hours?: number;
    author_diversity_limit?: number;
  }): Promise<{
    sample_scored_items: Array<{ post_id: string; title: string; score: number; reason: string }>;
    total_evaluated: number;
    weight_sum: number;
  }> {
    const active = await this.getActiveConfig();
    const config = {
      ...active,
      ...input,
    };

    const sum =
      (config.interest_relevance_weight ?? 0.25) +
      (config.following_relevance_weight ?? 0.20) +
      (config.recency_weight ?? 0.20) +
      (config.engagement_quality_weight ?? 0.15) +
      (config.content_quality_weight ?? 0.10) +
      (config.exploration_weight ?? 0.10);

    const candidates = await this.dataSource.query<Array<Record<string, unknown>>>(
      `SELECT post_id, title, published_at, likes_count, reaction_clap_count, reaction_insight_count,
              reaction_heart_count, bookmarks_count, scientific_review, post_type, author_user_id
       FROM community.community_posts
       WHERE status = 'PUBLISHED'
       ORDER BY published_at DESC
       LIMIT 50`,
    );

    const now = Date.now();
    const halfLifeMs = (config.time_decay_half_life_hours || 48) * 3600 * 1000;
    const lambda = Math.LN2 / halfLifeMs;

    const scored = candidates.map((post) => {
      const publishedAtMs = new Date(post.published_at as string).getTime();
      const ageMs = Math.max(0, now - publishedAtMs);
      const recencyScore = Math.exp(-lambda * ageMs);

      const likes = Number(post.likes_count || 0);
      const claps = Number(post.reaction_clap_count || 0);
      const insights = Number(post.reaction_insight_count || 0);
      const hearts = Number(post.reaction_heart_count || 0);
      const bookmarks = Number(post.bookmarks_count || 0);
      const rawEngagement = likes + claps * 1.5 + insights * 2.0 + hearts * 1.5 + bookmarks * 2.5;
      const engagementScore = Math.min(1.0, rawEngagement / 50.0);

      const reviewObj = post.scientific_review as any;
      const isScientificReview = Boolean(reviewObj?.status === 'APPROVED' || reviewObj?.decision === 'APPROVED');
      const isArticle = post.post_type === 'ARTICLE';
      const contentQualityScore = (isScientificReview ? 0.6 : 0.2) + (isArticle ? 0.4 : 0.2);

      const score =
        0.5 * (config.interest_relevance_weight ?? 0.25) +
        0.5 * (config.following_relevance_weight ?? 0.20) +
        recencyScore * (config.recency_weight ?? 0.20) +
        engagementScore * (config.engagement_quality_weight ?? 0.15) +
        contentQualityScore * (config.content_quality_weight ?? 0.10) +
        0.5 * (config.exploration_weight ?? 0.10);

      return {
        post_id: post.post_id as string,
        title: (post.title as string) || 'پست بدون عنوان',
        score: Number(score.toFixed(4)),
        reason: isScientificReview ? 'PEER_REVIEWED' : 'RECENCY_ENGAGEMENT',
      };
    });

    scored.sort((a, b) => b.score - a.score);

    return {
      sample_scored_items: scored.slice(0, 10),
      total_evaluated: candidates.length,
      weight_sum: Number(sum.toFixed(2)),
    };
  }

  private formatFeedItems(
    items: Array<{ post: Record<string, unknown>; score: number; reason: string }>,
    userId: string,
  ): FeedItemView[] {
    return items.map(({ post, score, reason }) => {
      const review = post.scientific_review as any;
      const isAttributed = Boolean(
        (review?.status === 'APPROVED' || review?.decision === 'APPROVED' || review?.status === 'COMPLETED') &&
        review?.is_public_attributed !== false,
      );
      const cursor = Buffer.from(`${post.post_id}:${post.published_at}:${score}`).toString('base64');

      return {
        post_id: post.post_id as string,
        community_id: post.community_id as string,
        author_user_id: post.author_user_id as string,
        author_name: (post.author_email as string)?.split('@')[0] || 'متخصص سلامت یارا',
        author_role: (post.author_role as string) || 'DOCTOR',
        author_avatar_url: null,
        author_is_verified: true,
        author_specialty: (post.specialty as string) || 'پزشک عمومی / متخصص',
        post_type: post.post_type as string,
        title: post.title as string | null,
        summary: post.summary as string | null,
        body: post.body as string,
        featured_image_url: post.featured_image_url as string | null,
        specialty: post.specialty as string | null,
        topics: Array.isArray(post.topics) ? (post.topics as string[]) : [],
        reading_time_minutes: Number(post.reading_time_minutes || 3),
        published_at: new Date(post.published_at as string).toISOString(),
        scientific_review_attributed: isAttributed,
        scientific_review_specialty: isAttributed ? review.reviewer_specialty || 'داوری علمی تخصصی' : null,
        likes_count: Number(post.likes_count || 0),
        reaction_clap_count: Number(post.reaction_clap_count || 0),
        reaction_insight_count: Number(post.reaction_insight_count || 0),
        reaction_heart_count: Number(post.reaction_heart_count || 0),
        bookmarks_count: Number(post.bookmarks_count || 0),
        poll_data: (post.poll_data as Record<string, unknown>) || null,
        is_liked_by_me: false,
        my_reaction: null,
        is_bookmarked_by_me: false,
        ranking_score: Number(score.toFixed(4)),
        ranking_reason_code: reason,
        cursor,
      };
    });
  }

  /**
   * Admin: List Config Version History.
   */
  async adminListConfigHistory(): Promise<FeedRankingConfigEntity[]> {
    return this.dataSource.query<FeedRankingConfigEntity[]>(
      `SELECT * FROM community.community_feed_ranking_configs ORDER BY version DESC`,
    );
  }

  /**
   * Admin: Update Ranking Weights & Create New Config Version.
   */
  async adminUpdateRankingConfig(input: {
    interest_relevance_weight: number;
    following_relevance_weight: number;
    recency_weight: number;
    engagement_quality_weight: number;
    content_quality_weight: number;
    exploration_weight: number;
    time_decay_half_life_hours: number;
    author_diversity_limit: number;
    topic_diversity_limit: number;
    actorUserId: string;
  }): Promise<FeedRankingConfigEntity> {
    const sum =
      input.interest_relevance_weight +
      input.following_relevance_weight +
      input.recency_weight +
      input.engagement_quality_weight +
      input.content_quality_weight +
      input.exploration_weight;

    if (Math.abs(sum - 1.0) > 0.05) {
      throw new BadRequestException('مجموع وزن‌های الگوریتم باید برابر ۱.۰ (۱۰۰٪) باشد.');
    }

    return this.dataSource.transaction(async (manager: EntityManager) => {
      // Deactivate current active config
      await manager.query(`UPDATE community.community_feed_ranking_configs SET is_active = false`);

      const [latest] = await manager.query<Array<{ max_ver: number }>>(
        `SELECT COALESCE(MAX(version), 0) as max_ver FROM community.community_feed_ranking_configs`,
      );
      const nextVersion = Number(latest?.max_ver || 0) + 1;

      const rows = await manager.query<FeedRankingConfigEntity[]>(
        `INSERT INTO community.community_feed_ranking_configs
           (version, is_active, interest_relevance_weight, following_relevance_weight, recency_weight,
            engagement_quality_weight, content_quality_weight, exploration_weight, time_decay_half_life_hours,
            author_diversity_limit, topic_diversity_limit, created_by)
         VALUES ($1, true, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING *`,
        [
          nextVersion,
          input.interest_relevance_weight,
          input.following_relevance_weight,
          input.recency_weight,
          input.engagement_quality_weight,
          input.content_quality_weight,
          input.exploration_weight,
          input.time_decay_half_life_hours,
          input.author_diversity_limit,
          input.topic_diversity_limit,
          input.actorUserId,
        ],
      );

      return rows[0];
    });
  }

  /**
   * Admin: Rollback to previous config version.
   */
  async adminRollbackConfig(targetVersion: number): Promise<FeedRankingConfigEntity> {
    return this.dataSource.transaction(async (manager: EntityManager) => {
      const [target] = await manager.query<FeedRankingConfigEntity[]>(
        `SELECT * FROM community.community_feed_ranking_configs WHERE version = $1 LIMIT 1`,
        [targetVersion],
      );
      if (!target) {
        throw new NotFoundException(`نسخه الگوریتم ${targetVersion} یافت نشد.`);
      }

      await manager.query(`UPDATE community.community_feed_ranking_configs SET is_active = false`);
      await manager.query(
        `UPDATE community.community_feed_ranking_configs SET is_active = true WHERE version = $1`,
        [targetVersion],
      );

      return {
        ...target,
        is_active: true,
      };
    });
  }
}
