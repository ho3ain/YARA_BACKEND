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
} from '../constants/community.constants';
import {
  CreatePostDto,
  UpdatePostDto,
  PinPostDto,
  LockCommentsDto,
} from '../dtos/post.dto';
import { CommunityEventsService } from './community-events.service';
import { CommunityAuditService } from './community-audit.service';

@Injectable()
export class CommunityPostService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly events: CommunityEventsService,
    private readonly audit: CommunityAuditService,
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
   * Enforces role permissions: ANNOUNCEMENT and EDUCATIONAL_POST require OWNER/MODERATOR.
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
      const postType = dto.post_type ?? PostType.MEMBER_DISCUSSION;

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

      const status = dto.status ?? PostStatus.PUBLISHED;
      const mediaKeys = dto.media_keys ?? [];

      const [post] = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO community.community_posts (
           community_id, author_user_id, author_role, post_type,
           title, body, status, media_keys,
           created_at, published_at, updated_at
         ) VALUES (
           $1, $2, $3, $4,
           $5, $6, $7, $8,
           now(), now(), now()
         ) RETURNING *`,
        [
          communityId,
          authorUserId,
          role,
          postType,
          dto.title ?? null,
          dto.body,
          status,
          mediaKeys,
        ],
      );

      const postId = post.post_id as string;

      // Increment community post_count if published
      if (status === PostStatus.PUBLISHED) {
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

      return post;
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

      // Record revision
      await manager.query(
        `INSERT INTO community.community_post_revisions (
           post_id, author_user_id, title, body, edit_summary, created_at
         ) VALUES ($1, $2, $3, $4, $5, now())`,
        [
          postId,
          authorUserId,
          existing.title ?? null,
          existing.body,
          dto.edit_summary ?? null,
        ],
      );

      const updates: string[] = [];
      const params: unknown[] = [postId];
      let pIdx = 2;

      if (dto.title !== undefined) {
        updates.push(`title = $${pIdx++}`);
        params.push(dto.title);
      }
      if (dto.body !== undefined) {
        updates.push(`body = $${pIdx++}`);
        params.push(dto.body);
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
   * Get Post by ID.
   */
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
         WHERE p.post_id = $1 AND p.status IN ('PUBLISHED', 'DRAFT')
         LIMIT 1`,
        [postId],
      );
      if (!post) {
        throw new NotFoundException('Post not found');
      }

      // Increment view count asynchronously
      await manager.query(
        `UPDATE community.community_posts SET views_count = views_count + 1 WHERE post_id = $1`,
        [postId],
      );

      return post;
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
   * Global Discovery / Home Feed (across joined communities & followed providers).
   */
  async getDiscoveryFeed(
    userId: string,
    filters: { limit?: number; offset?: number },
  ): Promise<{ items: Record<string, unknown>[]; total: number }> {
    return this.withActor(userId, async (manager) => {
      const limit = Math.min(Math.max(filters.limit ?? 20, 1), 100);
      const offset = Math.max(filters.offset ?? 0, 0);

      const countResult = await manager.query<Array<{ count: string }>>(
        `SELECT COUNT(*) as count
         FROM community.community_posts p
         JOIN community.communities c ON c.community_id = p.community_id
         WHERE p.status = 'PUBLISHED' AND c.status = 'ACTIVE'
           AND (
             c.access_mode = 'PUBLIC'
             OR EXISTS (
               SELECT 1 FROM community.community_memberships m
               WHERE m.community_id = p.community_id AND m.user_id = $1 AND m.status = 'ACTIVE'
             )
           )`,
        [userId],
      );
      const total = parseInt(countResult[0]?.count ?? '0', 10);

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
         WHERE p.status = 'PUBLISHED' AND c.status = 'ACTIVE'
           AND (
             c.access_mode = 'PUBLIC'
             OR EXISTS (
               SELECT 1 FROM community.community_memberships m
               WHERE m.community_id = p.community_id AND m.user_id = $1 AND m.status = 'ACTIVE'
             )
           )
         ORDER BY p.published_at DESC
         LIMIT $2 OFFSET $3`,
        [userId, limit, offset],
      );

      return { items, total };
    });
  }
}
