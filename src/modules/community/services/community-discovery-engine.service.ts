import { Injectable } from '@nestjs/common';
import { CommunityTopicsService, TopicItem } from './community-topics.service';
import { CommunityUserInterestsService } from './community-user-interests.service';

export interface DiscoveryConfig {
  config_id: string;
  version: number;
  is_active: boolean;
  topic_relevance_weight: number;
  subtopic_relevance_weight: number;
  related_topic_weight: number;
  author_follow_weight: number;
  content_quality_weight: number;
  scientific_review_weight: number;
  recency_weight: number;
  exploration_weight: number;
  time_decay_half_life_hours: number;
  author_diversity_limit: number;
  topic_diversity_limit: number;
  activated_at?: Date;
  activated_by?: string;
  notes?: string;
  created_at: Date;
}

export interface DiscoveryFeedCandidate {
  post_id: string;
  revision_id?: string;
  approved_revision_id?: string;
  community_id: string;
  title: string;
  body: string;
  author_user_id: string;
  author_name?: string;
  author_is_verified?: boolean;
  post_type: string;
  topic_ids: string[];
  primary_topic_id?: string;
  hashtags: string[];
  status: string;
  visibility: string;
  is_safety_approved: boolean;
  is_quality_approved: boolean;
  is_scientific_reviewed: boolean;
  scientific_review_version?: number;
  is_sponsored?: boolean;
  sponsor_name?: string;
  views_count: number;
  likes_count: number;
  claps_count: number;
  insights_count: number;
  hearts_count: number;
  bookmarks_count: number;
  shares_count: number;
  comments_count: number;
  quality_score?: number;
  published_at: Date;
  created_at: Date;
}

export interface DiscoveryFeedResultItem {
  post_id: string;
  title: string;
  post_type: string;
  author_user_id: string;
  author_name?: string;
  author_is_verified?: boolean;
  primary_topic?: TopicItem;
  topics: TopicItem[];
  hashtags: string[];
  published_at: Date;
  score: number;
  explanation: {
    reason_code: string;
    description: string;
    dominant_signal: string;
  };
  is_sponsored: boolean;
  scientific_review_approved: boolean;
  is_current_version_peer_reviewed: boolean;
}

@Injectable()
export class CommunityDiscoveryEngineService {
  private activeConfig: DiscoveryConfig;
  private configHistory: DiscoveryConfig[] = [];
  private candidatePool: DiscoveryFeedCandidate[] = [];

  constructor(
    private readonly topicsService: CommunityTopicsService,
    private readonly userInterestsService: CommunityUserInterestsService,
  ) {
    this.activeConfig = {
      config_id: 'cfg-v1',
      version: 1,
      is_active: true,
      topic_relevance_weight: 0.25,
      subtopic_relevance_weight: 0.15,
      related_topic_weight: 0.10,
      author_follow_weight: 0.15,
      content_quality_weight: 0.10,
      scientific_review_weight: 0.10,
      recency_weight: 0.10,
      exploration_weight: 0.05,
      time_decay_half_life_hours: 48,
      author_diversity_limit: 2,
      topic_diversity_limit: 3,
      activated_at: new Date('2026-01-01'),
      notes: 'Standard Medical Discovery Configuration V1',
      created_at: new Date('2026-01-01'),
    };
    this.configHistory.push(this.activeConfig);
    this.seedCandidatePool();
  }

  private seedCandidatePool() {
    const now = Date.now();
    this.candidatePool = [
      {
        post_id: 'post-cardio-01',
        revision_id: 'rev-01',
        approved_revision_id: 'rev-01', // Exact version reviewed
        community_id: 'comm-cardiology',
        title: 'اصول پایش خانگی فشار خون و جلوگیری از بحران‌های قلبی',
        body: 'پایش دوره‌ای فشار خون، ثبت روزانه اعداد و رعایت گایدلاین مصرف داروها اهمیت حیاتی دارد.',
        author_user_id: 'doc-sara-01',
        author_name: 'دکتر سارا احمدی',
        author_is_verified: true,
        post_type: 'EDUCATIONAL_POST',
        topic_ids: ['cardiology', 'hypertension'],
        primary_topic_id: 'cardiology',
        hashtags: ['قلب_و_عروق', 'فشار_خون'],
        status: 'PUBLISHED',
        visibility: 'PUBLIC',
        is_safety_approved: true,
        is_quality_approved: true,
        is_scientific_reviewed: true,
        scientific_review_version: 1,
        views_count: 1420,
        likes_count: 85,
        claps_count: 20,
        insights_count: 45,
        hearts_count: 12,
        bookmarks_count: 38,
        shares_count: 19,
        comments_count: 24,
        quality_score: 0.95,
        published_at: new Date(now - 1000 * 60 * 60 * 3), // 3 hours ago
        created_at: new Date(now - 1000 * 60 * 60 * 4),
      },
      {
        post_id: 'post-nutrition-02',
        revision_id: 'rev-02',
        approved_revision_id: 'rev-02',
        community_id: 'comm-nutrition',
        title: 'رژیم غذایی بالینی برای مدیریت مقاومت به انسولین و کبد چرب',
        body: 'بررسی شاخص گلیسمی و مصرف فیبر در بهبود حساسیت سلولی به انسولین.',
        author_user_id: 'doc-karimi-02',
        author_name: 'دکتر محمد کریمی',
        author_is_verified: true,
        post_type: 'CLINICAL_ARTICLE',
        topic_ids: ['nutrition', 'diabetes'],
        primary_topic_id: 'nutrition',
        hashtags: ['تغذیه_سالم', 'دیابت'],
        status: 'PUBLISHED',
        visibility: 'PUBLIC',
        is_safety_approved: true,
        is_quality_approved: true,
        is_scientific_reviewed: true,
        scientific_review_version: 1,
        views_count: 2150,
        likes_count: 130,
        claps_count: 40,
        insights_count: 70,
        hearts_count: 25,
        bookmarks_count: 65,
        shares_count: 32,
        comments_count: 41,
        quality_score: 0.92,
        published_at: new Date(now - 1000 * 60 * 60 * 8), // 8 hours ago
        created_at: new Date(now - 1000 * 60 * 60 * 10),
      },
      {
        post_id: 'post-mental-03',
        revision_id: 'rev-03',
        approved_revision_id: 'rev-03',
        community_id: 'comm-mental-health',
        title: 'راهکارهای مبتنی بر شواهد برای بهداشت خواب و کنترل نشخوار فکری',
        body: 'روش‌های استاندارد رفتاردرمانی شناختی (CBT-I) در بهبود کیفیت خواب شبانه.',
        author_user_id: 'doc-tehrani-03',
        author_name: 'دکتر رضا تهرانی',
        author_is_verified: true,
        post_type: 'EDUCATIONAL_POST',
        topic_ids: ['mental-health'],
        primary_topic_id: 'mental-health',
        hashtags: ['سلامت_روان', 'خواب'],
        status: 'PUBLISHED',
        visibility: 'PUBLIC',
        is_safety_approved: true,
        is_quality_approved: true,
        is_scientific_reviewed: true,
        scientific_review_version: 1,
        views_count: 980,
        likes_count: 64,
        claps_count: 15,
        insights_count: 30,
        hearts_count: 8,
        bookmarks_count: 29,
        shares_count: 11,
        comments_count: 18,
        quality_score: 0.88,
        published_at: new Date(now - 1000 * 60 * 60 * 20), // 20 hours ago
        created_at: new Date(now - 1000 * 60 * 60 * 22),
      },
    ];
  }

  // ── 1. Configuration Governance ──────────────────────────────────
  async getActiveConfig(): Promise<DiscoveryConfig> {
    return this.activeConfig;
  }

  async getConfigHistory(): Promise<DiscoveryConfig[]> {
    return this.configHistory;
  }

  async listConfigHistory(): Promise<DiscoveryConfig[]> {
    return this.configHistory;
  }

  async updateConfig(dto: Partial<DiscoveryConfig>, actorUserId?: string): Promise<DiscoveryConfig> {
    const newVersion = this.activeConfig.version + 1;
    const newConfig: DiscoveryConfig = {
      ...this.activeConfig,
      ...dto,
      config_id: `cfg-v${newVersion}`,
      version: newVersion,
      is_active: true,
      activated_at: new Date(),
      activated_by: actorUserId,
      created_at: new Date(),
    };
    this.activeConfig.is_active = false;
    this.activeConfig = newConfig;
    this.configHistory.push(newConfig);
    return this.activeConfig;
  }

  async simulateConfig(candidateDto: Partial<DiscoveryConfig>, samplePosts: any[]) {
    const config = { ...this.activeConfig, ...candidateDto } as DiscoveryConfig;
    const ranked = samplePosts.map((p) => {
      const scoring = this.calculateItemScoreAndProvenance(
        p,
        new Set<string>(),
        new Set<string>(),
        new Set<string>(),
        config,
      );
      return {
        post_id: p.post_id,
        title: p.title,
        score: scoring.score,
        dominant_signal: scoring.dominantSignal,
        explanation: scoring.explanation,
      };
    });
    ranked.sort((a, b) => b.score - a.score);
    return {
      simulated_config: config,
      ranked_items: ranked,
    };
  }

  async rollbackConfig(version: number, actorUserId?: string): Promise<DiscoveryConfig> {
    const target = this.configHistory.find((c) => c.version === version);
    if (!target) {
      throw new Error(`Config version ${version} not found in history`);
    }
    return this.updateConfig({ ...target, notes: `Rolled back to version ${version}` }, actorUserId);
  }

  // ── 2. Two-Stage Personalized Discovery Pipeline ──────────────────
  async generatePersonalizedFeed(
    userId: string,
    options?: {
      limit?: number;
      cursor?: string;
      topic_id?: string;
      author_follow_ids?: string[];
    }
  ): Promise<{
    items: DiscoveryFeedResultItem[];
    total: number;
    recommended_topics: TopicItem[];
    next_cursor?: string;
  }> {
    const config = this.activeConfig;
    const userInterests = await this.userInterestsService.getUserInterests(userId);

    const followedTopicIds = new Set(userInterests.followed_topics.map((t) => t.topic_id));
    const interestedTopicIds = new Set(userInterests.interested_topics.map((t) => t.topic_id));
    const notInterestedTopicIds = new Set(userInterests.not_interested_topics.map((t) => t.topic_id));
    const mutedTopicIds = new Set(userInterests.muted_topics.map((t) => t.topic_id));
    const followedAuthorIds = new Set(options?.author_follow_ids || []);

    // Stage 1: Eligibility Gate (Strict Isolation: Filter invalid, muted or not-interested content)
    const eligible = this.candidatePool.filter((p) => {
      if (p.status !== 'PUBLISHED') return false;
      if (p.visibility !== 'PUBLIC') return false;
      if (!p.is_safety_approved) return false;

      const postTopics = p.topic_ids || [];
      // HARD EXCLUDE: Any post belonging to MUTED or NOT_INTERESTED topic is purged from recommendations
      if (postTopics.some((tid) => mutedTopicIds.has(tid))) return false;
      if (postTopics.some((tid) => notInterestedTopicIds.has(tid))) return false;

      if (options?.topic_id && !postTopics.includes(options.topic_id)) {
        return false;
      }

      return true;
    });

    // Stage 2: Normalized Multi-Signal Scoring Formula
    const scoredList = eligible.map((p) => {
      const { score, dominantSignal, explanation } = this.calculateItemScoreAndProvenance(
        p,
        followedTopicIds,
        interestedTopicIds,
        followedAuthorIds,
        config
      );

      return {
        candidate: p,
        score,
        dominantSignal,
        explanation,
      };
    });

    // Deterministic sorting: Score DESC, Published_At DESC, Post_ID ASC
    scoredList.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.candidate.published_at.getTime() !== a.candidate.published_at.getTime()) {
        return b.candidate.published_at.getTime() - a.candidate.published_at.getTime();
      }
      return a.candidate.post_id.localeCompare(b.candidate.post_id);
    });

    // Stage 3: Diversity Limits
    const finalItems: DiscoveryFeedResultItem[] = [];
    const authorCounts = new Map<string, number>();
    const topicCounts = new Map<string, number>();
    const limit = options?.limit || 20;

    for (const item of scoredList) {
      if (finalItems.length >= limit) break;

      const p = item.candidate;
      const authorCount = authorCounts.get(p.author_user_id) || 0;
      const primaryTopic = p.primary_topic_id || p.topic_ids?.[0] || 'general';
      const topicCount = topicCounts.get(primaryTopic) || 0;

      if (authorCount >= config.author_diversity_limit) continue;
      if (topicCount >= config.topic_diversity_limit) continue;

      authorCounts.set(p.author_user_id, authorCount + 1);
      topicCounts.set(primaryTopic, topicCount + 1);

      // Verify exact revision peer-review validity
      const isCurrentVersionPeerReviewed =
        p.is_scientific_reviewed &&
        Boolean(p.revision_id && p.approved_revision_id && p.revision_id === p.approved_revision_id);

      // Resolve topic objects
      const topics: TopicItem[] = [];
      let resolvedPrimary: TopicItem | undefined;
      for (const tid of p.topic_ids || []) {
        try {
          const t = await this.topicsService.getTopicById(tid);
          topics.push(t);
          if (tid === p.primary_topic_id) resolvedPrimary = t;
        } catch {
          //
        }
      }

      finalItems.push({
        post_id: p.post_id,
        title: p.title,
        post_type: p.post_type,
        author_user_id: p.author_user_id,
        author_name: p.author_name,
        author_is_verified: p.author_is_verified,
        primary_topic: resolvedPrimary || topics[0],
        topics,
        hashtags: p.hashtags || [],
        published_at: p.published_at,
        score: Math.round(item.score * 1000) / 1000,
        explanation: item.explanation,
        is_sponsored: Boolean(p.is_sponsored),
        scientific_review_approved: Boolean(p.is_scientific_reviewed),
        is_current_version_peer_reviewed: isCurrentVersionPeerReviewed,
      });
    }

    const recommendedTopics = await this.getRecommendedTopicsForUser(userId, Array.from(followedTopicIds));

    return {
      items: finalItems,
      total: finalItems.length,
      recommended_topics: recommendedTopics,
      next_cursor: finalItems.length >= limit ? `cur-${Date.now()}` : undefined,
    };
  }

  // ── 3. Mathematical Scoring & Signal Provenance ────────────────────
  private calculateItemScoreAndProvenance(
    p: DiscoveryFeedCandidate,
    followedTopics: Set<string>,
    interestedTopics: Set<string>,
    followedAuthors: Set<string>,
    config: DiscoveryConfig
  ): {
    score: number;
    dominantSignal: string;
    explanation: { reason_code: string; description: string; dominant_signal: string };
  } {
    const postTopics = p.topic_ids || [];

    // 1. S_topic_follow in [0, 1]
    const matchesFollowedTopic = postTopics.some((t) => followedTopics.has(t));
    const s_topic_follow = matchesFollowedTopic ? 1.0 : 0.0;

    // 2. S_topic_affinity in [0, 1]
    const matchesInterestedTopic = postTopics.some((t) => interestedTopics.has(t));
    const s_topic_affinity = matchesFollowedTopic ? 1.0 : matchesInterestedTopic ? 0.7 : 0.2;

    // 3. S_author_follow in [0, 1] (Distinct from topic follow)
    const isAuthorFollowed = followedAuthors.has(p.author_user_id);
    const s_author_follow = isAuthorFollowed ? 1.0 : p.author_is_verified ? 0.5 : 0.2;

    // 4. S_quality in [0, 1]
    const s_quality = p.quality_score || (p.is_quality_approved ? 0.9 : 0.5);

    // 5. S_sci in [0, 1] - Strict revision binding
    const isRevisionApproved =
      p.is_scientific_reviewed &&
      Boolean(p.revision_id && p.approved_revision_id && p.revision_id === p.approved_revision_id);
    const s_sci = isRevisionApproved ? 1.0 : 0.0;

    // 6. S_recency in [0, 1] - Exponential decay
    const now = Date.now();
    const ageHours = Math.max(0, (now - p.published_at.getTime()) / (1000 * 60 * 60));
    const halfLife = config.time_decay_half_life_hours || 48;
    const s_recency = Math.exp((-Math.LN2 * ageHours) / halfLife);

    // 7. S_expl in [0, 1] - Exploration coefficient
    const s_expl = matchesFollowedTopic ? 0.1 : 0.8;

    // Component weighted contributions
    const weightedComponents = [
      { name: 'TOPIC_FOLLOW', weight: config.topic_relevance_weight * s_topic_follow },
      { name: 'TOPIC_AFFINITY', weight: config.subtopic_relevance_weight * s_topic_affinity },
      { name: 'AUTHOR_FOLLOW', weight: config.author_follow_weight * s_author_follow },
      { name: 'SCIENTIFIC_REVIEW', weight: config.scientific_review_weight * s_sci },
      { name: 'RECENCY', weight: config.recency_weight * s_recency },
      { name: 'QUALITY', weight: config.content_quality_weight * s_quality },
      { name: 'EXPLORATION', weight: config.exploration_weight * s_expl },
    ];

    // Total Composite Score
    const compositeScore = weightedComponents.reduce((acc, c) => acc + c.weight, 0);

    // Identify Dominant Signal for Exact Explanation
    weightedComponents.sort((a, b) => b.weight - a.weight);
    const dominant = weightedComponents[0].name;

    let reasonCode = 'DISCOVERY_EXPLORATION';
    let description = 'پیشنهاد هوشمند برای کشف موضوعات تازه سلامت';

    if (dominant === 'AUTHOR_FOLLOW' && isAuthorFollowed) {
      reasonCode = 'AUTHOR_FOLLOWED';
      description = `چون ${p.author_name || 'این پزشک متخصص'} را دنبال می‌کنید`;
    } else if (dominant === 'TOPIC_FOLLOW' && matchesFollowedTopic) {
      reasonCode = 'TOPIC_FOLLOWED';
      description = 'چون این موضوع سلامت را دنبال می‌کنید';
    } else if (dominant === 'SCIENTIFIC_REVIEW' && isRevisionApproved) {
      reasonCode = 'SCIENTIFIC_PEER_REVIEWED';
      description = 'محتوای برگزیده با داوری علمی همتای تاییدشده نسخه جاری';
    } else if (dominant === 'RECENCY' && s_recency > 0.8) {
      reasonCode = 'RECENT_BREAKTHROUGH';
      description = 'جدیدترین دیدگاه و توصیه بالینی منتشرشده';
    } else if (matchesInterestedTopic) {
      reasonCode = 'TOPIC_INTEREST';
      description = 'بر اساس تمایلات موضوعی انتخاب‌شده شما در یارا';
    }

    return {
      score: compositeScore,
      dominantSignal: dominant,
      explanation: {
        reason_code: reasonCode,
        description,
        dominant_signal: dominant,
      },
    };
  }

  private async getRecommendedTopicsForUser(_userId: string, followedIds: string[]): Promise<TopicItem[]> {
    const all = await this.topicsService.listTopics({ status: undefined, show_in_onboarding: true });
    const unFollowed = all.filter((t) => !followedIds.includes(t.topic_id));
    unFollowed.sort((a, b) => (b.followers_count || 0) - (a.followers_count || 0));
    return unFollowed.slice(0, 5);
  }
}
