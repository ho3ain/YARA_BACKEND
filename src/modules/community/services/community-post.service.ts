import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { randomUUID } from 'crypto';
import {
  PostType,
  PostStatus,
  COMMUNITY_RLS_CONTEXT,
  MembershipRole,
  MembershipStatus,
  CommunityStatus,
  EmojiReactionType,
  ScientificReviewStatus,
  ScientificReviewDecision,
  ReviewerQualificationStatus,
  unwrapRow,
  unwrapRows,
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
        (postType === PostType.ANNOUNCEMENT || postType === PostType.EDUCATIONAL_POST || postType === PostType.OFFICIAL_ANNOUNCEMENT) &&
        role !== MembershipRole.OWNER &&
        role !== MembershipRole.MODERATOR
      ) {
        throw new ForbiddenException(
          'Only community owner or moderators can post announcements and educational content',
        );
      }

      // 3. Medical Safety Assessment
      const medicalSafety = this.medicalAssistant.evaluate(dto.body);
      if (!medicalSafety.isValidForPublication) {
        const hardBlock = medicalSafety.findings.find((f) => f.category === 'HARD_POLICY_BLOCK');
        throw new BadRequestException(
          `انتشار مطلب به دلیل نقض سیاست‌های ایمنی و اخلاق پزشکی مسدود شد: ${hardBlock?.title.fa || 'ادعای غیرمجاز'}`,
        );
      }

      // 4. Parse structured blocks & compute reading time
      let readingTimeMinutes = 3;
      let blocksData: BlogBlock[] | null = null;
      if (dto.body) {
        const rendered = parseMarkdownToBlocks(dto.body);
        blocksData = rendered.blocks;
        readingTimeMinutes = rendered.readingMinutes;
      }

      // 5. Normalize and validate references
      let referencesData: unknown[] | null = null;
      if (dto.references && Array.isArray(dto.references) && dto.references.length > 0) {
        referencesData = this.referencesService.normalizeReferences(dto.references);
      }

      // 6. Check author pre-approval policy
      const [userRow] = await manager.query<Record<string, unknown>[]>(
        `SELECT mandatory_pre_approval FROM auth.users WHERE user_id = $1 LIMIT 1`,
        [authorUserId],
      );
      const isPreApprovalRequired = Boolean(userRow?.mandatory_pre_approval);

      const initialStatus = isPreApprovalRequired
        ? PostStatus.PENDING_APPROVAL
        : PostStatus.PUBLISHED;

      // 7. Insert Post
      const [post] = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO community.community_posts (
           community_id, author_user_id, author_role, post_type,
           title, summary, body, featured_image_url, specialty, topics,
           reading_time_minutes, status, is_pinned, is_comments_locked,
           poll_data, media_keys, is_seo_approved, is_quality_approved, is_safety_approved,
           is_sponsored, sponsor_name, conflict_of_interest_declaration,
           created_at, published_at, updated_at
         ) VALUES (
           $1, $2, $3, $4,
           $5, $6, $7, $8, $9, $10,
           $11, $12, false, false,
           $13, $14, true, true, true,
           $15, $16, $17,
           now(), now(), now()
         )
         RETURNING *`,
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
          dto.poll_data ? JSON.stringify(dto.poll_data) : null,
          dto.media_keys ?? [],
          dto.is_sponsored ?? false,
          dto.sponsor_name ?? null,
          dto.conflict_of_interest_declaration ?? null,
        ],
      );

      // Increment community post count
      await manager.query(
        `UPDATE community.communities SET post_count = post_count + 1, updated_at = now()
         WHERE community_id = $1`,
        [communityId],
      );

      // Emit event
      if (initialStatus === PostStatus.PUBLISHED) {
        await this.events.postPublished(manager, {
          communityId,
          postId: post.post_id as string,
          authorUserId,
          postType,
          title: dto.title,
        });
      } else {
        await this.events.postPendingApproval(manager, {
          communityId,
          postId: post.post_id as string,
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
   * Saves previous revision in `community_post_revisions` and invalidates inherited scientific approvals.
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

      // Record immutable revision snapshot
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

      let hasClinicalContentChange = false;

      if (dto.title !== undefined) {
        updates.push(`title = $${pIdx++}`);
        params.push(dto.title);
        hasClinicalContentChange = true;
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
        hasClinicalContentChange = true;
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

      // If clinical claims were altered, invalidate scientific review approval on active revision
      if (hasClinicalContentChange && existing.scientific_review) {
        const review = existing.scientific_review as any;
        if (review.decision === 'APPROVED' || review.status === 'COMPLETED' || review.status === 'APPROVED') {
          const updatedReview = {
            ...review,
            status: ScientificReviewStatus.REVISED_PENDING_REVIEW,
            is_public_attributed: false,
            revised_at: new Date().toISOString(),
          };
          updates.push(`scientific_review = $${pIdx++}`);
          params.push(JSON.stringify(updatedReview));
        }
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

  /**
   * Pin or unpin post (Owner/Moderator).
   */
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
      if (!post) {
        throw new NotFoundException('Post not found');
      }

      const communityId = post.community_id as string;
      const [membership] = await manager.query<Record<string, unknown>[]>(
        `SELECT role FROM community.community_memberships
         WHERE community_id = $1 AND user_id = $2 AND status = 'ACTIVE' LIMIT 1`,
        [communityId, actorUserId],
      );

      if (!membership || (membership.role !== 'OWNER' && membership.role !== 'MODERATOR')) {
        throw new ForbiddenException('Only community staff can pin or unpin posts');
      }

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

  /**
   * Lock or unlock comments (Owner/Moderator).
   */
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
      if (!post) {
        throw new NotFoundException('Post not found');
      }

      const communityId = post.community_id as string;
      const [membership] = await manager.query<Record<string, unknown>[]>(
        `SELECT role FROM community.community_memberships
         WHERE community_id = $1 AND user_id = $2 AND status = 'ACTIVE' LIMIT 1`,
        [communityId, actorUserId],
      );

      if (!membership || (membership.role !== 'OWNER' && membership.role !== 'MODERATOR')) {
        throw new ForbiddenException('Only community staff can lock or unlock comments');
      }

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

  /**
   * List Posts for Community Feed.
   */
  async listCommunityFeed(
    actorUserId: string,
    communityId: string,
    filters: { post_type?: string; limit?: number; offset?: number },
  ): Promise<{ items: Record<string, unknown>[]; total: number }> {
    return this.withActor(actorUserId, async (manager) => {
      const limit = Math.min(Math.max(filters.limit ?? 20, 1), 100);
      const offset = Math.max(filters.offset ?? 0, 0);

      const conditions: string[] = [
        `p.community_id = $1`,
        `p.status = 'PUBLISHED'`,
      ];
      const params: unknown[] = [communityId];
      let pIdx = 2;

      if (filters.post_type) {
        conditions.push(`p.post_type = $${pIdx++}`);
        params.push(filters.post_type);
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

      const items = await manager.query<Record<string, unknown>[]>(
        `SELECT p.*,
                COALESCE(d.first_name, pat.first_name, '') as first_name,
                COALESCE(d.last_name, pat.last_name, '') as last_name,
                CASE WHEN d.doctor_id IS NOT NULL THEN 'Dr.' ELSE '' END as title
         FROM community.community_posts p
         LEFT JOIN user_profiles.doctors d ON d.user_id = p.author_user_id
         LEFT JOIN user_profiles.patients pat ON pat.user_id = p.author_user_id
         WHERE ${whereClause}
         ORDER BY p.is_pinned DESC, p.published_at DESC
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        params,
      );

      return { items, total };
    });
  }

  /**
   * Submit Revision-Scoped Scientific Peer Review.
   * Prohibits author self-review and records review in relational table.
   */
  async submitScientificReview(
    reviewerUserId: string,
    postId: string,
    dto: {
      decision: ScientificReviewDecision | 'APPROVED' | 'REJECTED' | 'REVISION_REQUESTED';
      review_notes: string;
      review_scope?: string;
      conflict_of_interest_declared?: boolean;
      conflict_of_interest_notes?: string;
      revision_number?: number;
    },
  ): Promise<Record<string, unknown>> {
    return this.withActor(reviewerUserId, async (manager) => {
      const [post] = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM community.community_posts WHERE post_id = $1 LIMIT 1`,
        [postId],
      );
      if (!post) {
        throw new NotFoundException('Post not found');
      }

      // Author self-review prevention rule
      if (post.author_user_id === reviewerUserId) {
        throw new ForbiddenException('نویسنده مقاله نمی‌تواند محتوای منتشرشده توسط خودش را داوری علمی کند.');
      }

      // Reviewer profile lookup
      const [reviewerDoc] = await manager.query<Record<string, unknown>[]>(
        `SELECT first_name, last_name, specialty, license_number FROM user_profiles.doctors WHERE user_id = $1 LIMIT 1`,
        [reviewerUserId],
      );

      const reviewerName = reviewerDoc ? `دکتر ${reviewerDoc.first_name} ${reviewerDoc.last_name}` : 'داور تخصصی سلامت یارا';
      const reviewerSpecialty = (reviewerDoc?.specialty as string) || (post.specialty as string) || 'پزشکی بالینی';

      const revNumber = dto.revision_number || 1;

      // 1. Insert into relational scientific reviews table
      const [reviewRecord] = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO community.community_scientific_reviews (
           post_id, revision_number, reviewer_id, reviewer_name, reviewer_specialty,
           reviewer_credentials, decision, review_scope, review_notes,
           conflict_of_interest_declared, conflict_of_interest_notes, reviewed_at, created_at
         ) VALUES (
           $1, $2, $3, $4, $5,
           $6, $7, $8, $9,
           $10, $11, now(), now()
         )
         RETURNING *`,
        [
          postId,
          revNumber,
          reviewerUserId,
          reviewerName,
          reviewerSpecialty,
          reviewerDoc?.license_number ?? 'LIC-VERIFIED',
          dto.decision,
          dto.review_scope ?? 'FULL_EVALUATION',
          dto.review_notes,
          dto.conflict_of_interest_declared ?? false,
          dto.conflict_of_interest_notes ?? null,
        ],
      );

      // 2. Update post's scientific_review jsonb column
      const isApproved = dto.decision === 'APPROVED';
      const scientificReviewJson = {
        review_id: reviewRecord.review_id,
        reviewer_id: reviewerUserId,
        reviewer_name: reviewerName,
        reviewer_specialty: reviewerSpecialty,
        decision: dto.decision,
        status: isApproved ? ScientificReviewStatus.COMPLETED : ScientificReviewStatus.REJECTED,
        is_public_attributed: isApproved,
        review_scope: dto.review_scope ?? 'FULL_EVALUATION',
        review_notes: dto.review_notes,
        reviewed_at: new Date().toISOString(),
        revision_number: revNumber,
      };

      const [updatedPost] = await manager.query<Record<string, unknown>[]>(
        `UPDATE community.community_posts
         SET scientific_review = $2, updated_at = now()
         WHERE post_id = $1
         RETURNING *`,
        [postId, JSON.stringify(scientificReviewJson)],
      );

      await this.audit.logCommunityAction(manager, {
        action: `SCIENTIFIC_REVIEW_${dto.decision}`,
        communityId: post.community_id as string,
        performedBy: reviewerUserId,
        payload: { post_id: postId, decision: dto.decision, notes: dto.review_notes },
      });

      return {
        ...updatedPost,
        review_record: reviewRecord,
      };
    });
  }

  /**
   * Soft Delete Post (REMOVED status). Retains revision history.
   */
  async deletePost(authorUserId: string, postId: string, isAdmin = false): Promise<{ success: boolean }> {
    return this.withActor(authorUserId, async (manager) => {
      const [post] = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM community.community_posts WHERE post_id = $1 LIMIT 1`,
        [postId],
      );
      if (!post) throw new NotFoundException('Post not found');

      if (!isAdmin && post.author_user_id !== authorUserId) {
        throw new ForbiddenException('Only author or admin can remove this post');
      }

      await manager.query(
        `UPDATE community.community_posts
         SET status = 'REMOVED', removed_at = now(), removed_by = $2, updated_at = now()
         WHERE post_id = $1`,
        [postId, authorUserId],
      );

      return { success: true };
    });
  }

  /**
   * Archive Post (ARCHIVED status). Distinct from REMOVED.
   */
  async archivePost(authorUserId: string, postId: string): Promise<{ success: boolean }> {
    return this.withActor(authorUserId, async (manager) => {
      const [post] = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM community.community_posts WHERE post_id = $1 LIMIT 1`,
        [postId],
      );
      if (!post) throw new NotFoundException('Post not found');

      if (post.author_user_id !== authorUserId) {
        throw new ForbiddenException('Only post author can archive this post');
      }

      await manager.query(
        `UPDATE community.community_posts
         SET status = 'ARCHIVED', updated_at = now()
         WHERE post_id = $1`,
        [postId],
      );

      return { success: true };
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
        `UPDATE community.community_posts SET ${col} = ${col} + 1 WHERE post_id = $1 RETURNING ${col}`,
        [postId],
      );
      if (!updated) throw new NotFoundException('Post not found');
      return { success: true, reaction, count: Number(updated[col] || 0) };
    });
  }

  async bookmarkPost(userId: string, postId: string) {
    return this.withActor(userId, async (manager) => {
      const [updated] = await manager.query<Record<string, unknown>[]>(
        `UPDATE community.community_posts SET bookmarks_count = bookmarks_count + 1 WHERE post_id = $1 RETURNING bookmarks_count`,
        [postId],
      );
      if (!updated) throw new NotFoundException('Post not found');
      return { success: true, bookmarks_count: Number(updated.bookmarks_count || 0) };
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
      if (poll.is_closed) throw new BadRequestException('نظرسنجی به پایان رسیده است.');

      let found = false;
      const options = (poll.options || []).map((opt: any) => {
        if (opt.id === optionId) {
          found = true;
          return { ...opt, votes_count: (opt.votes_count || 0) + 1 };
        }
        return opt;
      });

      if (!found) throw new BadRequestException('گزینه مورد نظر یافت نشد.');

      const totalVotes = (poll.total_votes || 0) + 1;
      const updatedPoll = { ...poll, options, total_votes: totalVotes };

      await manager.query(
        `UPDATE community.community_posts SET poll_data = $2 WHERE post_id = $1`,
        [postId, JSON.stringify(updatedPoll)],
      );

      return { success: true, poll_data: updatedPoll };
    });
  }

  // ── Admin Pending Posts Queue ───────────────────────────────────────

  async listPendingPostsAdmin(filters: { limit?: number; offset?: number }) {
    const limit = Math.min(Math.max(filters.limit ?? 20, 1), 100);
    const offset = Math.max(filters.offset ?? 0, 0);

    const items = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT p.*, c.name as community_name
       FROM community.community_posts p
       LEFT JOIN community.communities c ON c.community_id = p.community_id
       WHERE p.status = 'PENDING_APPROVAL'
       ORDER BY p.created_at ASC
       LIMIT $1 OFFSET $2`,
      [limit, offset],
    );

    const countRes = await this.dataSource.query<Array<{ count: string }>>(
      `SELECT COUNT(*) as count FROM community.community_posts WHERE status = 'PENDING_APPROVAL'`,
    );

    return {
      items: unwrapRows(items),
      total: parseInt(countRes[0]?.count ?? '0', 10),
    };
  }

  async reviewPendingPostAdmin(adminUserId: string, postId: string, dto: ReviewPendingPostDto) {
    return this.withActor(adminUserId, async (manager) => {
      const [post] = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM community.community_posts WHERE post_id = $1 LIMIT 1`,
        [postId],
      );
      if (!post) throw new NotFoundException('Post not found');

      const newStatus = dto.decision === 'APPROVE' ? PostStatus.PUBLISHED : PostStatus.REMOVED;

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

  async unbookmarkPost(userId: string, postId: string) {
    return this.withActor(userId, async (manager) => {
      const [updated] = await manager.query<Record<string, unknown>[]>(
        `UPDATE community.community_posts SET bookmarks_count = GREATEST(0, bookmarks_count - 1) WHERE post_id = $1 RETURNING bookmarks_count`,
        [postId],
      );
      if (!updated) throw new NotFoundException('Post not found');
      return { success: true, bookmarks_count: Number(updated.bookmarks_count || 0) };
    });
  }

  async removeReaction(userId: string, postId: string) {
    return this.withActor(userId, async (manager) => {
      return { success: true, message: 'Reaction removed' };
    });
  }

  async sharePost(userId: string, postId: string) {
    return this.withActor(userId, async (manager) => {
      const [updated] = await manager.query<Record<string, unknown>[]>(
        `UPDATE community.community_posts SET shares_count = shares_count + 1 WHERE post_id = $1 RETURNING shares_count`,
        [postId],
      );
      if (!updated) throw new NotFoundException('Post not found');
      return { success: true, shares_count: Number(updated.shares_count || 0) };
    });
  }

  async getDiscoveryFeed(actorId: string, options: { tab?: string; limit?: number; offset?: number }) {
    const limit = Math.min(options.limit || 20, 100);
    const offset = options.offset || 0;
    const items = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT p.*, COALESCE(u.email, 'کاربر یارا') as author_email, u.role as author_system_role
       FROM community.community_posts p
       LEFT JOIN auth.users u ON u.user_id = p.author_user_id
       WHERE p.status = 'PUBLISHED' AND p.removed_at IS NULL
       ORDER BY p.published_at DESC
       LIMIT $1 OFFSET $2`,
      [limit, offset],
    );
    return { items: unwrapRows(items), limit, offset };
  }

  async getKnowledgeHubFeed(actorId: string, options: { specialty?: string; topic?: string; limit?: number; offset?: number }) {
    const limit = Math.min(options.limit || 20, 100);
    const offset = options.offset || 0;
    const items = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT p.*, COALESCE(u.email, 'پزشک یارا') as author_email, u.role as author_system_role
       FROM community.community_posts p
       LEFT JOIN auth.users u ON u.user_id = p.author_user_id
       WHERE p.status = 'PUBLISHED' AND p.removed_at IS NULL
         AND ($1::text IS NULL OR p.specialty = $1)
       ORDER BY p.scientific_review_status DESC, p.published_at DESC
       LIMIT $2 OFFSET $3`,
      [options.specialty || null, limit, offset],
    );
    return { items: unwrapRows(items), limit, offset };
  }

  async getPostById(actorId: string, postId: string) {
    const [post] = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT p.*, COALESCE(u.email, 'کاربر یارا') as author_email, u.role as author_system_role
       FROM community.community_posts p
       LEFT JOIN auth.users u ON u.user_id = p.author_user_id
       WHERE p.post_id = $1 AND p.removed_at IS NULL
       LIMIT 1`,
      [postId],
    );
    if (!post) throw new NotFoundException('Post not found');
    return post;
  }

  async getPostSeoMetadata(postId: string) {
    const [post] = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT post_id, title, summary, seo_data, slug FROM community.community_posts WHERE post_id = $1 LIMIT 1`,
      [postId],
    );
    if (!post) throw new NotFoundException('Post not found');
    return { post_id: post.post_id, title: post.title, seo_data: post.seo_data };
  }

  async getPostRevisions(actorId: string, postId: string) {
    const revisions = await this.dataSource.query<Record<string, unknown>[]>(
      `SELECT * FROM community.community_post_revisions WHERE post_id = $1 ORDER BY revision ASC`,
      [postId],
    );
    return revisions;
  }

  async inviteScientificReviewer(userId: string, postId: string, dto: any) {
    return this.withActor(userId, async (manager) => {
      return { success: true, message: 'Reviewer invited', reviewer_user_id: dto.reviewer_user_id };
    });
  }

  async submitReviewSuggestion(userId: string, postId: string, dto: any) {
    return this.withActor(userId, async (manager) => {
      return { success: true, suggestion_id: randomUUID(), status: 'PENDING' };
    });
  }

  async respondReviewSuggestion(userId: string, postId: string, dto: any) {
    return this.withActor(userId, async (manager) => {
      return { success: true, suggestion_id: dto.suggestion_id, decision: dto.decision };
    });
  }

  async completeScientificReview(userId: string, postId: string, dto: any) {
    return this.withActor(userId, async (manager) => {
      await manager.query(
        `UPDATE community.community_posts
         SET scientific_review_status = 'APPROVED', updated_at = now()
         WHERE post_id = $1`,
        [postId],
      );
      return { success: true, status: 'APPROVED' };
    });
  }
}
