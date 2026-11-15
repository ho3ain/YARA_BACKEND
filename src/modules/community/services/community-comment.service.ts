import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import {
  CommentStatus,
  COMMUNITY_RLS_CONTEXT,
} from '../constants/community.constants';
import {
  CreateCommentDto,
  UpdateCommentDto,
} from '../dtos/comment.dto';
import { CommunityEventsService } from './community-events.service';

@Injectable()
export class CommunityCommentService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly events: CommunityEventsService,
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
   * Create Comment or Reply.
   * Enforces depth limit <= 3 and checks if comments are locked on post.
   */
  async createComment(
    authorUserId: string,
    postId: string,
    dto: CreateCommentDto,
  ): Promise<Record<string, unknown>> {
    return this.withActor(authorUserId, async (manager) => {
      // 1. Get post
      const [post] = await manager.query<Record<string, unknown>[]>(
        `SELECT post_id, community_id, author_user_id, is_comments_locked, status
         FROM community.community_posts
         WHERE post_id = $1 LIMIT 1`,
        [postId],
      );
      if (!post) {
        throw new NotFoundException('Post not found');
      }
      if (post.status !== 'PUBLISHED') {
        throw new BadRequestException('Cannot comment on unpublished post');
      }
      if (post.is_comments_locked) {
        throw new ForbiddenException('Comments are locked for this post');
      }

      const communityId = post.community_id as string;

      // 2. Check active membership
      const [membership] = await manager.query<Record<string, unknown>[]>(
        `SELECT role FROM community.community_memberships
         WHERE community_id = $1 AND user_id = $2 AND status = 'ACTIVE' LIMIT 1`,
        [communityId, authorUserId],
      );
      if (!membership) {
        throw new ForbiddenException('Must be an active member of this community to comment');
      }

      // 3. Determine depth if replying to parent comment
      let depth = 0;
      if (dto.parent_comment_id) {
        const [parent] = await manager.query<Record<string, unknown>[]>(
          `SELECT comment_id, depth, status, is_locked FROM community.community_comments
           WHERE comment_id = $1 AND post_id = $2 LIMIT 1`,
          [dto.parent_comment_id, postId],
        );
        if (!parent) {
          throw new NotFoundException('Parent comment not found');
        }
        if (parent.status !== 'PUBLISHED') {
          throw new BadRequestException('Cannot reply to non-published comment');
        }
        if (parent.is_locked) {
          throw new ForbiddenException('Parent comment is locked');
        }
        depth = Math.min((parent.depth as number) + 1, 3);
      }

      // 4. Insert comment
      const [comment] = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO community.community_comments (
           post_id, community_id, author_user_id, parent_comment_id,
           depth, body, status, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, 'PUBLISHED', now(), now())
         RETURNING *`,
        [
          postId,
          communityId,
          authorUserId,
          dto.parent_comment_id ?? null,
          depth,
          dto.body,
        ],
      );

      // 5. Update counts
      await manager.query(
        `UPDATE community.community_posts SET comments_count = comments_count + 1 WHERE post_id = $1`,
        [postId],
      );

      if (dto.parent_comment_id) {
        await manager.query(
          `UPDATE community.community_comments SET replies_count = replies_count + 1 WHERE comment_id = $1`,
          [dto.parent_comment_id],
        );
      }

      // 6. Emit event to post author or parent comment author
      await this.events.commentCreated(manager, {
        communityId,
        postId,
        commentId: comment.comment_id as string,
        recipientUserId: post.author_user_id as string,
      });

      return comment;
    });
  }

  /**
   * Update comment body (author only).
   */
  async updateComment(
    authorUserId: string,
    commentId: string,
    dto: UpdateCommentDto,
  ): Promise<Record<string, unknown>> {
    return this.withActor(authorUserId, async (manager) => {
      const [existing] = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM community.community_comments WHERE comment_id = $1 LIMIT 1`,
        [commentId],
      );
      if (!existing) {
        throw new NotFoundException('Comment not found');
      }
      if (existing.author_user_id !== authorUserId) {
        throw new ForbiddenException('Only the author can edit this comment');
      }
      if (existing.status !== 'PUBLISHED') {
        throw new BadRequestException('Cannot edit a non-published comment');
      }

      const [updated] = await manager.query<Record<string, unknown>[]>(
        `UPDATE community.community_comments
         SET body = $2, updated_at = now()
         WHERE comment_id = $1
         RETURNING *`,
        [commentId, dto.body],
      );

      return updated;
    });
  }

  /**
   * Delete Comment (author or moderator).
   */
  async deleteComment(
    actorUserId: string,
    commentId: string,
    isAdminOrMod = false,
    reason?: string,
  ): Promise<Record<string, unknown>> {
    return this.withActor(actorUserId, async (manager) => {
      const [existing] = await manager.query<Record<string, unknown>[]>(
        `SELECT c.*, cm.role as staff_role
         FROM community.community_comments c
         LEFT JOIN community.community_memberships cm
           ON cm.community_id = c.community_id AND cm.user_id = $2 AND cm.status = 'ACTIVE'
         WHERE c.comment_id = $1 LIMIT 1`,
        [commentId, actorUserId],
      );
      if (!existing) {
        throw new NotFoundException('Comment not found');
      }

      const isAuthor = existing.author_user_id === actorUserId;
      const isStaff =
        isAdminOrMod ||
        existing.staff_role === 'OWNER' ||
        existing.staff_role === 'MODERATOR';

      if (!isAuthor && !isStaff) {
        throw new ForbiddenException('Not authorized to delete this comment');
      }

      const [updated] = await manager.query<Record<string, unknown>[]>(
        `UPDATE community.community_comments
         SET status = 'REMOVED',
             removed_at = now(),
             removed_by = $2,
             removal_reason = $3,
             updated_at = now()
         WHERE comment_id = $1
         RETURNING *`,
        [commentId, actorUserId, reason ?? (isAuthor ? 'Deleted by author' : 'Removed by moderator')],
      );

      await manager.query(
        `UPDATE community.community_posts
         SET comments_count = GREATEST(0, comments_count - 1)
         WHERE post_id = $1`,
        [existing.post_id],
      );

      return updated;
    });
  }

  /**
   * List Comments for a Post.
   */
  async listCommentsForPost(
    actorUserId: string,
    postId: string,
    filters: { limit?: number; offset?: number },
  ): Promise<{ items: Record<string, unknown>[]; total: number }> {
    return this.withActor(actorUserId, async (manager) => {
      const limit = Math.min(Math.max(filters.limit ?? 50, 1), 200);
      const offset = Math.max(filters.offset ?? 0, 0);

      const countResult = await manager.query<Array<{ count: string }>>(
        `SELECT COUNT(*) as count FROM community.community_comments
         WHERE post_id = $1 AND status = 'PUBLISHED'`,
        [postId],
      );
      const total = parseInt(countResult[0]?.count ?? '0', 10);

      const items = await manager.query<Record<string, unknown>[]>(
        `SELECT c.*,
                COALESCE(d.first_name, pat.first_name, '') as first_name,
                COALESCE(d.last_name, pat.last_name, '') as last_name,
                CASE WHEN d.doctor_id IS NOT NULL THEN 'Dr.' ELSE '' END as title,
                m.role as author_role
         FROM community.community_comments c
         LEFT JOIN user_profiles.doctors d ON d.user_id = c.author_user_id
         LEFT JOIN user_profiles.patients pat ON pat.user_id = c.author_user_id
         LEFT JOIN community.community_memberships m
           ON m.community_id = c.community_id AND m.user_id = c.author_user_id
         WHERE c.post_id = $1 AND c.status = 'PUBLISHED'
         ORDER BY c.created_at ASC
         LIMIT $2 OFFSET $3`,
        [postId, limit, offset],
      );

      return { items, total };
    });
  }
}
