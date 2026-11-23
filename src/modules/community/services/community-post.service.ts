import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import {
  PostType,
  PostStatus,
  COMMUNITY_RLS_CONTEXT,
  MembershipRole,
  MembershipStatus,
  CommunityStatus,
  EmojiReactionType,
  ScientificReviewStatus,
  ReviewerQualificationStatus,
} from '../constants/community.constants';
import {
  CreatePostDto,
  UpdatePostDto,
  PinPostDto,
  LockCommentsDto,
  ScientificReviewInviteDto,
  SubmitReviewSuggestionDto,
  RespondReviewSuggestionDto,
  CompleteScientificReviewDto,
  ReviewPendingPostDto,
} from '../dtos/post.dto';
import { CommunityEventsService } from './community-events.service';
import { CommunityAuditService } from './community-audit.service';
import { parseMarkdownToBlocks, BlogBlock } from '../domain/content-blocks';
import { MedicalContentAssistantService } from './medical-content-assistant.service';
import { CommunityReferencesService } from './community-references.service';
import { CommunitySeoService, SeoPublicMetadata } from './community-seo.service';
import { CommunityKnowledgeGraphService, LinkSuggestion } from './community-knowledge-graph.service';

@Injectable()
export class CommunityPostService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly events: CommunityEventsService,
    private readonly audit: CommunityAuditService,
    private readonly medicalAssistant: MedicalContentAssistantService,
    private readonly referencesService: CommunityReferencesService,
    private readonly seoService: CommunitySeoService,
    private readonly knowledgeGraphService: CommunityKnowledgeGraphService,
  ) {}

  private async withActor<T>(
    actorUserId: string,
    fn: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.dataSource.transaction(async (manager) => {
      await manager.query<Record<string, unknown>[]>(
        `SELECT set_config('app.user_id', $1, true),
                set_config('app.rls_service', $2, true)`,
        [actorUserId, COMMUNITY_RLS_CONTEXT],
      );
      return fn(manager);
    });
  }

  /**
   * Create Post.
   * Enforces role permissions, medical safety checks, and author publication policies.
   */
  async createPost(
    authorUserId: string,
    communityId: string,
    dto: CreatePostDto,
  ): Promise<Record<string, unknown>> {
    return this.withActor(authorUserId, async (manager) => {
      // 1. Check community status
      const [community] = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM community.communities WHERE community_id = $1 LIMIT 1`,
        [communityId],
      );
      if (!community) {
        throw new NotFoundException('Community not found');
      }
      if (community.status !== CommunityStatus.ACTIVE) {
        throw new BadRequestException('Community is not active');
      }

      // 2. Check membership
      const [membership] = await manager.query<Record<string, unknown>[]>(
        `SELECT role, status FROM community.community_memberships
         WHERE community_id = $1 AND user_id = $2 AND status = 'ACTIVE' LIMIT 1`,
        [communityId, authorUserId],
      );
      if (!membership) {
        throw new ForbiddenException('Must be an active member of this community to create posts');
      }

      const role = membership.role as MembershipRole;
      const postType = dto.post_type ?? PostType.POST;

      // Staff-only post types
      if (
        (postType === PostType.ANNOUNCEMENT || postType === PostType.EDUCATIONAL_POST) &&
        role !== MembershipRole.OWNER &&
        role !== MembershipRole.MODERATOR
      ) {
        throw new ForbiddenException(
          'Only community owner or moderators can post announcements and educational content',
        );
      }

      // 3. Medical Safety Assessment on Article / Post Body
      const medicalSafety = this.medicalAssistant.evaluate(dto.body);
      if (!medicalSafety.isValidForPublication) {
        const hardBlock = medicalSafety.findings.find((f) => f.category === 'HARD_POLICY_BLOCK');
        throw new BadRequestException(
          `انتشار مطلب به دلیل نقض سیاست‌های ایمنی و اخلاق پزشکی مسدود شد: ${hardBlock?.title.fa || 'ادعای غیرمجاز'}`,
        );
      }

      // 4. Parse structured blocks & compute reading time
      const renderedBody = parseMarkdownToBlocks(dto.body);
      const blocksData = renderedBody.blocks;
      const readingTimeMinutes = renderedBody.readingMinutes;

      // 5. Normalize references if provided
      const referencesData = dto.references_data
        ? this.referencesService.normalizeReferences(dto.references_data)
        : null;

      // 6. Check Author Publication Policy (Default Direct Publishing; Admin pre-approval if enforced)
      let initialStatus = dto.status ?? PostStatus.PUBLISHED;
      const [policy] = await manager.query<Record<string, unknown>[]>(
        `SELECT mandatory_pre_approval FROM auth.users WHERE user_id = $1 LIMIT 1`,
        [authorUserId],
      ).catch(() => [null]);

      if (policy && policy.mandatory_pre_approval === true) {
        initialStatus = PostStatus.PENDING_APPROVAL;
      }

      const mediaKeys = dto.media_keys ?? [];

      const [post] = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO community.community_posts (
           community_id, author_user_id, author_role, post_type,
           title, summary, body, featured_image_url, specialty, topics,
           reading_time_minutes, status, media_keys, poll_data,
           created_at, published_at, updated_at
         ) VALUES (
           $1, $2, $3, $4,
           $5, $6, $7, $8, $9, $10,
           $11, $12, $13, $14,
           now(), now(), now()
         ) RETURNING *`,
        [
          communityId,
          authorUserId,
          role,
          postType,
          dto.title ?? null,
          dto.summary ?? null,
          dto.body,
          dto.featured_image_url ?? null,
          dto.specialty ?? null,
          dto.topics ?? [],
          readingTimeMinutes,
          initialStatus,
          mediaKeys,
          dto.poll_data ? JSON.stringify(dto.poll_data) : null,
        ],
      );

      const postId = post.post_id as string;

      // Save initial revision
      await manager.query(
        `INSERT INTO community.community_post_revisions (
           post_id, author_user_id, title, body, edit_summary, created_at
         ) VALUES ($1, $2, $3, $4, $5, now())`,
        [
          postId,
          authorUserId,
          dto.title ?? null,
          dto.body,
          'نسخه اولیه انتشار',
        ],
      );

      // Increment community post_count if published
      if (initialStatus === PostStatus.PUBLISHED) {
        await manager.query(
          `UPDATE community.communities SET post_count = post_count + 1 WHERE community_id = $1`,
          [communityId],
        );

        await this.events.postPublished(manager, {
          communityId,
          postId,
          authorUserId,
          postType,
          title: dto.title,
        });
      }

      return {
        ...post,
        blocks_data: blocksData,
        references_data: referencesData,
        reading_time_minutes: readingTimeMinutes,
      };
    });
  }

  /**
   * Update Post.
   * Saves previous revision in `community_post_revisions`.
   */
  async updatePost(
    authorUserId: string,
    postId: string,
    dto: UpdatePostDto,
  ): Promise<Record<string, unknown>> {
    return this.withActor(authorUserId, async (manager) => {
      const [existing] = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM community.community_posts WHERE post_id = $1 LIMIT 1`,
        [postId],
      );
      if (!existing) {
        throw new NotFoundException('Post not found');
      }

      if (existing.author_user_id !== authorUserId) {
        throw new ForbiddenException('Only the post author can update this post');
      }

      if (existing.status === PostStatus.REMOVED || existing.status === PostStatus.ARCHIVED) {
        throw new BadRequestException('Cannot edit a removed or archived post');
      }

      // Record revision snapshot
      await manager.query(
        `INSERT INTO community.community_post_revisions (
           post_id, author_user_id, title, body, edit_summary, created_at
         ) VALUES ($1, $2, $3, $4, $5, now())`,
        [
          postId,
          authorUserId,
          existing.title ?? null,
          existing.body,
          dto.edit_summary ?? 'ویرایش محتوا',
        ],
      );

      const updates: string[] = [];
      const params: unknown[] = [postId];
      let pIdx = 2;

      if (dto.title !== undefined) {
        updates.push(`title = $${pIdx++}`);
        params.push(dto.title);
      }
      if (dto.summary !== undefined) {
        updates.push(`summary = $${pIdx++}`);
        params.push(dto.summary);
      }
      if (dto.body !== undefined) {
        // Re-check medical safety
        const safety = this.medicalAssistant.evaluate(dto.body);
        if (!safety.isValidForPublication) {
          const hardBlock = safety.findings.find((f) => f.category === 'HARD_POLICY_BLOCK');
          throw new BadRequestException(`تغییرات به دلیل نقض سیاست ایمنی مسدود شد: ${hardBlock?.title.fa}`);
        }
        const rendered = parseMarkdownToBlocks(dto.body);
        updates.push(`body = $${pIdx++}`);
        params.push(dto.body);
        updates.push(`reading_time_minutes = $${pIdx++}`);
        params.push(rendered.readingMinutes);
      }
      if (dto.featured_image_url !== undefined) {
        updates.push(`featured_image_url = $${pIdx++}`);
        params.push(dto.featured_image_url);
      }
      if (dto.specialty !== undefined) {
        updates.push(`specialty = $${pIdx++}`);
        params.push(dto.specialty);
      }
      if (dto.topics !== undefined) {
        updates.push(`topics = $${pIdx++}`);
        params.push(dto.topics);
      }
      if (dto.media_keys !== undefined) {
        updates.push(`media_keys = $${pIdx++}`);
        params.push(dto.media_keys);
      }

      updates.push(`updated_at = now()`);

      const [updated] = await manager.query<Record<string, unknown>[]>(
        `UPDATE community.community_posts
         SET ${updates.join(', ')}
         WHERE post_id = $1
         RETURNING *`,
        params,
      );

      return updated;
    });
  }

  // ── Interactions: Like, Reactions, Bookmark, Poll Vote, Share ──────

  async likePost(userId: string, postId: string) {
    return this.withActor(userId, async (manager) => {
      const [updated] = await manager.query<Record<string, unknown>[]>(
        `UPDATE community.community_posts SET likes_count = likes_count + 1 WHERE post_id = $1 RETURNING likes_count`,
        [postId],
      );
      if (!updated) throw new NotFoundException('Post not found');
      return { success: true, likes_count: Number(updated.likes_count || 0) };
    });
  }

  async unlikePost(userId: string, postId: string) {
    return this.withActor(userId, async (manager) => {
      const [updated] = await manager.query<Record<string, unknown>[]>(
        `UPDATE community.community_posts SET likes_count = GREATEST(0, likes_count - 1) WHERE post_id = $1 RETURNING likes_count`,
        [postId],
      );
      if (!updated) throw new NotFoundException('Post not found');
      return { success: true, likes_count: Number(updated.likes_count || 0) };
    });
  }

  async reactPost(userId: string, postId: string, reaction: EmojiReactionType) {
    return this.withActor(userId, async (manager) => {
      let col = 'reaction_clap_count';
      if (reaction === EmojiReactionType.INSIGHT) col = 'reaction_insight_count';
      if (reaction === EmojiReactionType.HEART) col = 'reaction_heart_count';

      const [updated] = await manager.query<Record<string, unknown>[]>(
        `UPDATE community.community_posts SET ${col} = ${col} + 1 WHERE post_id = $1 RETURNING *`,
        [postId],
      );
      if (!updated) throw new NotFoundException('Post not found');
      return { success: true, reaction };
    });
  }

  async removeReaction(userId: string, postId: string) {
    return this.withActor(userId, async (manager) => {
      await manager.query(
        `UPDATE community.community_posts
         SET reaction_clap_count = GREATEST(0, reaction_clap_count - 1),
             reaction_insight_count = GREATEST(0, reaction_insight_count - 1),
             reaction_heart_count = GREATEST(0, reaction_heart_count - 1)
         WHERE post_id = $1`,
        [postId],
      );
      return { success: true };
    });
  }

  async bookmarkPost(userId: string, postId: string) {
    return this.withActor(userId, async (manager) => {
      await manager.query(
        `UPDATE community.community_posts SET bookmarks_count = bookmarks_count + 1 WHERE post_id = $1`,
        [postId],
      );
      return { success: true, has_bookmarked: true };
    });
  }

  async unbookmarkPost(userId: string, postId: string) {
    return this.withActor(userId, async (manager) => {
      await manager.query(
        `UPDATE community.community_posts SET bookmarks_count = GREATEST(0, bookmarks_count - 1) WHERE post_id = $1`,
        [postId],
      );
      return { success: true, has_bookmarked: false };
    });
  }

  async votePoll(userId: string, postId: string, optionId: string) {
    return this.withActor(userId, async (manager) => {
      const [post] = await manager.query<Record<string, unknown>[]>(
        `SELECT poll_data FROM community.community_posts WHERE post_id = $1 LIMIT 1`,
        [postId],
      );
      if (!post || !post.poll_data) throw new NotFoundException('Poll not found');

      const poll = post.poll_data as any;
      if (poll.is_closed || (poll.ends_at && new Date(poll.ends_at) < new Date())) {
        throw new BadRequestException('نظرسنجی به پایان رسیده است و امکان ثبت رأی وجود ندارد.');
      }

      const options = poll.options || [];
      const opt = options.find((o: any) => o.id === optionId);
      if (!opt) throw new BadRequestException('Invalid poll option');

      opt.votes_count = (opt.votes_count || 0) + 1;
      poll.total_votes = (poll.total_votes || 0) + 1;

      await manager.query(
        `UPDATE community.community_posts SET poll_data = $2 WHERE post_id = $1`,
        [postId, JSON.stringify(poll)],
      );

      return { success: true, poll_data: poll };
    });
  }

  async sharePost(userId: string, postId: string) {
    return this.withActor(userId, async (manager) => {
      const [updated] = await manager.query<Record<string, unknown>[]>(
        `UPDATE community.community_posts SET shares_count = shares_count + 1 WHERE post_id = $1 RETURNING shares_count`,
        [postId],
      );
      return { success: true, shares_count: Number(updated?.shares_count || 1) };
    });
  }

  // ── Feeds & Deterministic Ranking ───────────────────────────────────

  /**
   * Community Feed (Short Posts, Polls, Images, Followed Providers).
   */
  async getDiscoveryFeed(
    userId: string,
    filters: { tab?: 'for_you' | 'following'; limit?: number; offset?: number },
  ): Promise<{ items: Record<string, unknown>[]; total: number }> {
    return this.withActor(userId, async (manager) => {
      const limit = Math.min(Math.max(filters.limit ?? 20, 1), 100);
      const offset = Math.max(filters.offset ?? 0, 0);
      const isFollowingTab = filters.tab === 'following';

      const conditions: string[] = [
        `p.status = 'PUBLISHED'`,
        `c.status = 'ACTIVE'`,
      ];
      const params: unknown[] = [userId];
      let pIdx = 2;

      if (isFollowingTab) {
        conditions.push(`EXISTS (
          SELECT 1 FROM community.provider_follows pf
          WHERE pf.provider_user_id = p.author_user_id AND pf.follower_user_id = $1
        )`);
      } else {
        conditions.push(`(
          c.access_mode = 'PUBLIC'
          OR EXISTS (
            SELECT 1 FROM community.community_memberships m
            WHERE m.community_id = p.community_id AND m.user_id = $1 AND m.status = 'ACTIVE'
          )
        )`);
      }

      const whereClause = conditions.join(' AND ');

      const countResult = await manager.query<Array<{ count: string }>>(
        `SELECT COUNT(*) as count
         FROM community.community_posts p
         JOIN community.communities c ON c.community_id = p.community_id
         WHERE ${whereClause}`,
        params,
      );
      const total = parseInt(countResult[0]?.count ?? '0', 10);

      params.push(limit);
      const limitIdx = pIdx++;
      params.push(offset);
      const offsetIdx = pIdx++;

      const items = await manager.query<Record<string, unknown>[]>(
        `SELECT p.*,
                c.name as community_name, c.slug as community_slug, c.avatar_key as community_avatar_key,
                COALESCE(d.first_name, pat.first_name, '') as first_name,
                COALESCE(d.last_name, pat.last_name, '') as last_name,
                CASE WHEN d.doctor_id IS NOT NULL THEN 'Dr.' ELSE '' END as title
         FROM community.community_posts p
         JOIN community.communities c ON c.community_id = p.community_id
         LEFT JOIN user_profiles.doctors d ON d.user_id = p.author_user_id
         LEFT JOIN user_profiles.patients pat ON pat.user_id = p.author_user_id
         WHERE ${whereClause}
         ORDER BY p.published_at DESC
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        params,
      );

      return { items, total };
    });
  }

  /**
   * Medical Knowledge Hub (Educational & In-Depth Articles with Deterministic Ranking).
   */
  async getKnowledgeHubFeed(
    userId: string,
    filters: { specialty?: string; topic?: string; limit?: number; offset?: number },
  ): Promise<{ items: Record<string, unknown>[]; total: number }> {
    return this.withActor(userId, async (manager) => {
      const limit = Math.min(Math.max(filters.limit ?? 20, 1), 100);
      const offset = Math.max(filters.offset ?? 0, 0);

      const conditions: string[] = [
        `p.status = 'PUBLISHED'`,
        `p.post_type = 'ARTICLE'`,
      ];
      const params: unknown[] = [];
      let pIdx = 1;

      if (filters.specialty) {
        conditions.push(`p.specialty = $${pIdx++}`);
        params.push(filters.specialty);
      }

      if (filters.topic) {
        conditions.push(`$${pIdx++} = ANY(p.topics)`);
        params.push(filters.topic);
      }

      const whereClause = conditions.join(' AND ');

      const countResult = await manager.query<Array<{ count: string }>>(
        `SELECT COUNT(*) as count FROM community.community_posts p WHERE ${whereClause}`,
        params,
      );
      const total = parseInt(countResult[0]?.count ?? '0', 10);

      params.push(limit);
      const limitIdx = pIdx++;
      params.push(offset);
      const offsetIdx = pIdx++;

      // Deterministic Ranking Score with Bounded Decay and Engagement
      const items = await manager.query<Record<string, unknown>[]>(
        `SELECT p.*,
                COALESCE(d.first_name, pat.first_name, '') as first_name,
                COALESCE(d.last_name, pat.last_name, '') as last_name,
                CASE WHEN d.doctor_id IS NOT NULL THEN 'Dr.' ELSE '' END as title,
                (
                  CASE WHEN p.scientific_review->>'status' = 'COMPLETED' THEN 25 ELSE 0 END +
                  GREATEST(0, 30 - EXTRACT(DAY FROM (now() - p.published_at))) +
                  LOG(GREATEST(1, p.views_count + 1)) * 5 +
                  (p.likes_count * 2)
                ) as ranking_score
         FROM community.community_posts p
         LEFT JOIN user_profiles.doctors d ON d.user_id = p.author_user_id
         LEFT JOIN user_profiles.patients pat ON pat.user_id = p.author_user_id
         WHERE ${whereClause}
         ORDER BY ranking_score DESC, p.published_at DESC
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        params,
      );

      return { items, total };
    });
  }

  // ── Scientific Review Methods ──────────────────────────────────────

  async inviteScientificReviewer(
    authorUserId: string,
    postId: string,
    dto: ScientificReviewInviteDto,
  ): Promise<Record<string, unknown>> {
    return this.withActor(authorUserId, async (manager) => {
      const [post] = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM community.community_posts WHERE post_id = $1 LIMIT 1`,
        [postId],
      );
      if (!post) throw new NotFoundException('Post not found');
      if (post.author_user_id !== authorUserId) {
        throw new ForbiddenException('Only the author can request scientific review');
      }

      const [doctor] = await manager.query<Record<string, unknown>[]>(
        `SELECT d.*, u.first_name, u.last_name, pp.specialties FROM user_profiles.doctors d
         JOIN auth.users u ON u.user_id = d.user_id
         LEFT JOIN user_profiles.public_professionals pp ON pp.owner_user_id = d.user_id
         WHERE d.user_id = $1 LIMIT 1`,
        [dto.reviewer_user_id],
      );
      if (!doctor) {
        throw new BadRequestException('Selected reviewer is not a verified medical provider');
      }

      const specs = doctor.specialties as string[];
      const reviewerSpecialty = (specs && specs.length > 0 ? specs[0] : null) || 'پزشک متخصص';

      const reviewInfo = {
        reviewer_user_id: dto.reviewer_user_id,
        reviewer_name: `${doctor.first_name || ''} ${doctor.last_name || ''}`.trim() || 'دکتر بازبین',
        reviewer_specialty: reviewerSpecialty,
        status: ScientificReviewStatus.IN_PROGRESS,
        scope: dto.scope || 'بازبینی جامع بالینی و انطباق با گایدلاین‌ها',
        suggestions: [],
      };

      const [updated] = await manager.query<Record<string, unknown>[]>(
        `UPDATE community.community_posts
         SET scientific_review = $2, updated_at = now()
         WHERE post_id = $1
         RETURNING *`,
        [postId, JSON.stringify(reviewInfo)],
      );

      return updated;
    });
  }

  async submitReviewSuggestion(
    reviewerUserId: string,
    postId: string,
    dto: SubmitReviewSuggestionDto,
  ): Promise<Record<string, unknown>> {
    return this.withActor(reviewerUserId, async (manager) => {
      const [post] = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM community.community_posts WHERE post_id = $1 LIMIT 1`,
        [postId],
      );
      if (!post) throw new NotFoundException('Post not found');

      const currentReview = (post.scientific_review as any) || {};
      if (currentReview.reviewer_user_id !== reviewerUserId) {
        throw new ForbiddenException('You are not the assigned scientific reviewer for this post');
      }

      const suggestions = currentReview.suggestions || [];
      const newSuggestion = {
        id: `sug-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        block_index: dto.block_index,
        original_text: dto.original_text,
        proposed_text: dto.proposed_text,
        reason: dto.reason,
        status: 'PENDING',
        created_at: new Date().toISOString(),
      };
      suggestions.push(newSuggestion);

      currentReview.suggestions = suggestions;
      currentReview.status = ScientificReviewStatus.IN_PROGRESS;

      const [updated] = await manager.query<Record<string, unknown>[]>(
        `UPDATE community.community_posts
         SET scientific_review = $2, updated_at = now()
         WHERE post_id = $1
         RETURNING *`,
        [postId, JSON.stringify(currentReview)],
      );

      return updated;
    });
  }

  async respondReviewSuggestion(
    authorUserId: string,
    postId: string,
    dto: RespondReviewSuggestionDto,
  ): Promise<Record<string, unknown>> {
    return this.withActor(authorUserId, async (manager) => {
      const [post] = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM community.community_posts WHERE post_id = $1 LIMIT 1`,
        [postId],
      );
      if (!post) throw new NotFoundException('Post not found');
      if (post.author_user_id !== authorUserId) {
        throw new ForbiddenException('Only the author can respond to suggestions');
      }

      const currentReview = (post.scientific_review as any) || {};
      const suggestions = currentReview.suggestions || [];
      const suggestion = suggestions.find((s: any) => s.id === dto.suggestion_id);
      if (!suggestion) throw new NotFoundException('Suggestion not found');

      suggestion.status = dto.decision;

      const [updated] = await manager.query<Record<string, unknown>[]>(
        `UPDATE community.community_posts
         SET scientific_review = $2, updated_at = now()
         WHERE post_id = $1
         RETURNING *`,
        [postId, JSON.stringify(currentReview)],
      );

      return updated;
    });
  }

  async completeScientificReview(
    reviewerUserId: string,
    postId: string,
    dto: CompleteScientificReviewDto,
  ): Promise<Record<string, unknown>> {
    return this.withActor(reviewerUserId, async (manager) => {
      const [post] = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM community.community_posts WHERE post_id = $1 LIMIT 1`,
        [postId],
      );
      if (!post) throw new NotFoundException('Post not found');

      const currentReview = (post.scientific_review as any) || {};
      if (currentReview.reviewer_user_id !== reviewerUserId) {
        throw new ForbiddenException('You are not the assigned reviewer for this post');
      }

      currentReview.status = ScientificReviewStatus.COMPLETED;
      currentReview.reviewed_at = new Date().toISOString();
      currentReview.conflict_of_interest_declared = dto.conflict_of_interest_declared;
      currentReview.is_public_attributed = dto.is_public_attributed;

      const [updated] = await manager.query<Record<string, unknown>[]>(
        `UPDATE community.community_posts
         SET scientific_review = $2, updated_at = now()
         WHERE post_id = $1
         RETURNING *`,
        [postId, JSON.stringify(currentReview)],
      );

      return updated;
    });
  }

  // ── SEO & Public Metadata ──────────────────────────────────────────

  async getPostSeoMetadata(postId: string): Promise<SeoPublicMetadata> {
    const [post] = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT p.*,
              COALESCE(d.first_name, pat.first_name, '') as first_name,
              COALESCE(d.last_name, pat.last_name, '') as last_name,
              COALESCE(pp.specialties[1], p.specialty, 'متخصص سلامت') as author_specialty
       FROM community.community_posts p
       LEFT JOIN user_profiles.doctors d ON d.user_id = p.author_user_id
       LEFT JOIN user_profiles.patients pat ON pat.user_id = p.author_user_id
       LEFT JOIN user_profiles.public_professionals pp ON pp.owner_user_id = p.author_user_id
       WHERE p.post_id = $1 LIMIT 1`,
      [postId],
    );
    if (!post) throw new NotFoundException('Post not found');

    const authorName = `${post.first_name || ''} ${post.last_name || ''}`.trim() || 'نویسنده تخصصی یارا';
    const reviewInfo = post.scientific_review as any;

    return this.seoService.generatePublicMetadata({
      postId: post.post_id as string,
      title: (post.title as string) || 'مطلب دانشنامه یارا',
      summary: (post.summary as string) || null,
      postType: post.post_type as PostType,
      status: post.status as PostStatus,
      featuredImageUrl: (post.featured_image_url as string) || null,
      authorName,
      authorSpecialty: (post.author_specialty as string) || 'متخصص سلامت',
      reviewerName: reviewInfo?.is_public_attributed ? reviewInfo.reviewer_name : undefined,
      reviewerSpecialty: reviewInfo?.is_public_attributed ? reviewInfo.reviewer_specialty : undefined,
      publishedAt: post.published_at as string,
      updatedAt: post.updated_at as string,
      specialty: (post.specialty as string) || null,
      topics: (post.topics as string[]) || [],
      readingTimeMinutes: Number(post.reading_time_minutes || 3),
    });
  }

  async getPostRevisions(actorUserId: string, postId: string) {
    return this.withActor(actorUserId, async (manager) => {
      const revisions = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM community.community_post_revisions
         WHERE post_id = $1
         ORDER BY created_at DESC`,
        [postId],
      );
      return revisions;
    });
  }

  // ── Admin Pending Posts ────────────────────────────────────────────

  async listPendingPostsAdmin(filters: { limit?: number; offset?: number }) {
    const limit = Math.min(Math.max(filters.limit ?? 20, 1), 100);
    const offset = Math.max(filters.offset ?? 0, 0);

    const countResult = await this.dataSource.query<Array<{ count: string }>>(
      `SELECT COUNT(*) as count FROM community.community_posts WHERE status = 'PENDING_APPROVAL'`,
    );
    const total = parseInt(countResult[0]?.count ?? '0', 10);

    const items = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT p.*,
              COALESCE(d.first_name, pat.first_name, '') as first_name,
              COALESCE(d.last_name, pat.last_name, '') as last_name,
              c.name as community_name
       FROM community.community_posts p
       JOIN community.communities c ON c.community_id = p.community_id
       LEFT JOIN user_profiles.doctors d ON d.user_id = p.author_user_id
       LEFT JOIN user_profiles.patients pat ON pat.user_id = p.author_user_id
       WHERE p.status = 'PENDING_APPROVAL'
       ORDER BY p.created_at ASC
       LIMIT $1 OFFSET $2`,
      [limit, offset],
    );

    return { items, total };
  }

  async reviewPendingPostAdmin(
    adminUserId: string,
    postId: string,
    dto: ReviewPendingPostDto,
  ) {
    return this.withActor(adminUserId, async (manager) => {
      const [post] = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM community.community_posts WHERE post_id = $1 LIMIT 1`,
        [postId],
      );
      if (!post) throw new NotFoundException('Post not found');

      let newStatus = PostStatus.PENDING_APPROVAL;
      if (dto.decision === 'APPROVE') newStatus = PostStatus.PUBLISHED;
      if (dto.decision === 'REJECT') newStatus = PostStatus.REMOVED;
      if (dto.decision === 'REQUEST_CHANGES') newStatus = PostStatus.DRAFT;

      const [updated] = await manager.query<Record<string, unknown>[]>(
        `UPDATE community.community_posts
         SET status = $2, updated_at = now()
         WHERE post_id = $1
         RETURNING *`,
        [postId, newStatus],
      );

      return updated;
    });
  }

  async getPostById(
    actorUserId: string,
    postId: string,
  ): Promise<Record<string, unknown>> {
    return this.withActor(actorUserId, async (manager) => {
      const [post] = await manager.query<Record<string, unknown>[]>(
        `SELECT p.*,
                COALESCE(d.first_name, pat.first_name, '') as first_name,
                COALESCE(d.last_name, pat.last_name, '') as last_name,
                CASE WHEN d.doctor_id IS NOT NULL THEN 'Dr.' ELSE '' END as title,
                c.name as community_name, c.slug as community_slug, c.access_mode
         FROM community.community_posts p
         JOIN community.communities c ON c.community_id = p.community_id
         LEFT JOIN user_profiles.doctors d ON d.user_id = p.author_user_id
         LEFT JOIN user_profiles.patients pat ON pat.user_id = p.author_user_id
         WHERE p.post_id = $1 AND p.status IN ('PUBLISHED', 'DRAFT', 'PENDING_APPROVAL')
         LIMIT 1`,
        [postId],
      );
      if (!post) {
        throw new NotFoundException('Post not found');
      }

      if (post.status !== PostStatus.PUBLISHED && post.author_user_id !== actorUserId) {
        throw new ForbiddenException('Cannot view non-published content');
      }

      await manager.query(
        `UPDATE community.community_posts SET views_count = views_count + 1 WHERE post_id = $1`,
        [postId],
      );

      const blocks = parseMarkdownToBlocks(post.body as string).blocks;

      return {
        ...post,
        blocks_data: blocks,
      };
    });
  }

  async setPinPost(
    actorUserId: string,
    postId: string,
    dto: PinPostDto,
  ): Promise<Record<string, unknown>> {
    return this.withActor(actorUserId, async (manager) => {
      const [post] = await manager.query<Record<string, unknown>[]>(
        `SELECT community_id FROM community.community_posts WHERE post_id = $1 LIMIT 1`,
        [postId],
      );
      if (!post) throw new NotFoundException('Post not found');

      const [updated] = await manager.query<Record<string, unknown>[]>(
        `UPDATE community.community_posts
         SET is_pinned = $2, updated_at = now()
         WHERE post_id = $1
         RETURNING *`,
        [postId, dto.pinned],
      );

      return updated;
    });
  }

  async setLockComments(
    actorUserId: string,
    postId: string,
    dto: LockCommentsDto,
  ): Promise<Record<string, unknown>> {
    return this.withActor(actorUserId, async (manager) => {
      const [post] = await manager.query<Record<string, unknown>[]>(
        `SELECT community_id FROM community.community_posts WHERE post_id = $1 LIMIT 1`,
        [postId],
      );
      if (!post) throw new NotFoundException('Post not found');

      const [updated] = await manager.query<Record<string, unknown>[]>(
        `UPDATE community.community_posts
         SET is_comments_locked = $2, updated_at = now()
         WHERE post_id = $1
         RETURNING *`,
        [postId, dto.locked],
      );

      return updated;
    });
  }
}
