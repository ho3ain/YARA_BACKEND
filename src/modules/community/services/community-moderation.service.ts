import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import {
  ModerationActionType,
  ReportTargetType,
  AppealDecision,
  COMMUNITY_RLS_CONTEXT,
  unwrapRow,
  unwrapRows,
} from '../constants/community.constants';
import {
  ExecuteModerationActionDto,
  SubmitAppealDto,
  ReviewAppealDto,
} from '../dtos/report-moderation.dto';
import { CommunityEventsService } from './community-events.service';
import { CommunityAuditService } from './community-audit.service';

@Injectable()
export class CommunityModerationService {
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
   * Alias: executeModerationAction.
   */
  async executeModerationAction(
    actorUserId: string,
    dtoOrCommunityId: string | (ExecuteModerationActionDto & { community_id: string }),
    dto?: ExecuteModerationActionDto,
    isAdmin = false,
  ): Promise<Record<string, unknown>> {
    if (typeof dtoOrCommunityId === 'string') {
      return this.executeAction(actorUserId, dtoOrCommunityId, dto!, isAdmin);
    }
    return this.executeAction(actorUserId, dtoOrCommunityId.community_id, dtoOrCommunityId, isAdmin);
  }

  /**
   * Execute Moderation Action.
   */
  async executeAction(
    actorUserId: string,
    communityId: string,
    dto: ExecuteModerationActionDto,
    isAdmin = false,
  ): Promise<Record<string, unknown>> {
    return this.withActor(actorUserId, async (manager) => {
      // 1. Verify authorization
      if (!isAdmin) {
        const membership = unwrapRow<Record<string, unknown>>(
          await manager.query(
            `SELECT role FROM community.community_memberships
             WHERE community_id = $1 AND user_id = $2 AND status = 'ACTIVE' LIMIT 1`,
            [communityId, actorUserId],
          ),
        );
        if (!membership || (membership.role !== 'OWNER' && membership.role !== 'MODERATOR')) {
          throw new ForbiddenException('Only community staff or platform admin can execute moderation actions');
        }

        // Community suspension can ONLY be done by Admin
        if (dto.action_type === ModerationActionType.SUSPEND_COMMUNITY) {
          throw new ForbiddenException('Only platform admin can suspend a community');
        }
      }

      let prevState: Record<string, unknown> | null = null;
      let newState: Record<string, unknown> | null = null;
      let targetUserId = actorUserId;

      // 2. Perform state changes according to target_type & action_type
      if (dto.target_type === ReportTargetType.POST) {
        const post = unwrapRow<Record<string, unknown>>(
          await manager.query(
            `SELECT * FROM community.community_posts WHERE post_id = $1 LIMIT 1`,
            [dto.target_id],
          ),
        );
        if (!post) throw new NotFoundException('Post not found');
        targetUserId = post.author_user_id as string;
        prevState = { status: post.status, is_comments_locked: post.is_comments_locked };

        if (dto.action_type === ModerationActionType.HIDE_CONTENT) {
          await manager.query(
            `UPDATE community.community_posts
             SET status = 'HIDDEN', updated_at = now()
             WHERE post_id = $1`,
            [dto.target_id],
          );
          newState = { status: 'HIDDEN' };
        } else if (dto.action_type === ModerationActionType.REMOVE_CONTENT) {
          await manager.query(
            `UPDATE community.community_posts
             SET status = 'REMOVED', removed_at = now(), removed_by = $2, removal_reason = $3, updated_at = now()
             WHERE post_id = $1`,
            [dto.target_id, actorUserId, dto.reason],
          );
          newState = { status: 'REMOVED' };
        } else if (dto.action_type === ModerationActionType.LOCK_COMMENTS) {
          await manager.query(
            `UPDATE community.community_posts
             SET is_comments_locked = true, updated_at = now()
             WHERE post_id = $1`,
            [dto.target_id],
          );
          newState = { is_comments_locked: true };
        } else if (dto.action_type === ModerationActionType.RESTORE_CONTENT) {
          await manager.query(
            `UPDATE community.community_posts
             SET status = 'PUBLISHED', is_comments_locked = false, removed_at = NULL, removed_by = NULL, removal_reason = NULL, updated_at = now()
             WHERE post_id = $1`,
            [dto.target_id],
          );
          newState = { status: 'PUBLISHED', is_comments_locked: false };
        }
      } else if (dto.target_type === ReportTargetType.COMMENT) {
        const comment = unwrapRow<Record<string, unknown>>(
          await manager.query(
            `SELECT * FROM community.community_comments WHERE comment_id = $1 LIMIT 1`,
            [dto.target_id],
          ),
        );
        if (!comment) throw new NotFoundException('Comment not found');
        targetUserId = comment.author_user_id as string;
        prevState = { status: comment.status, is_locked: comment.is_locked };

        if (dto.action_type === ModerationActionType.HIDE_CONTENT) {
          await manager.query(
            `UPDATE community.community_comments
             SET status = 'HIDDEN', updated_at = now()
             WHERE comment_id = $1`,
            [dto.target_id],
          );
          newState = { status: 'HIDDEN' };
        } else if (dto.action_type === ModerationActionType.REMOVE_CONTENT) {
          await manager.query(
            `UPDATE community.community_comments
             SET status = 'REMOVED', removed_at = now(), removed_by = $2, removal_reason = $3, updated_at = now()
             WHERE comment_id = $1`,
            [dto.target_id, actorUserId, dto.reason],
          );
          newState = { status: 'REMOVED' };
        } else if (dto.action_type === ModerationActionType.RESTORE_CONTENT) {
          await manager.query(
            `UPDATE community.community_comments
             SET status = 'PUBLISHED', removed_at = NULL, removed_by = NULL, removal_reason = NULL, updated_at = now()
             WHERE comment_id = $1`,
            [dto.target_id],
          );
          newState = { status: 'PUBLISHED' };
        }
      } else if (dto.target_type === ReportTargetType.MEMBER) {
        const membership = unwrapRow<Record<string, unknown>>(
          await manager.query(
            `SELECT * FROM community.community_memberships
             WHERE community_id = $1 AND user_id = $2 LIMIT 1`,
            [communityId, dto.target_id],
          ),
        );
        if (!membership) throw new NotFoundException('Member not found in community');
        targetUserId = dto.target_id;
        prevState = { status: membership.status };

        if (dto.action_type === ModerationActionType.RESTRICT_MEMBER) {
          await manager.query(
            `UPDATE community.community_memberships
             SET restriction_reason = $3, restriction_expires_at = $4, updated_at = now()
             WHERE community_id = $1 AND user_id = $2`,
            [communityId, dto.target_id, dto.reason, dto.expires_at ?? null],
          );
          newState = { restricted: true, reason: dto.reason };
        } else if (dto.action_type === ModerationActionType.SUSPEND_MEMBER) {
          await manager.query(
            `UPDATE community.community_memberships
             SET status = 'REMOVED', restriction_reason = $3, restriction_expires_at = $4, exit_at = now(), updated_at = now()
             WHERE community_id = $1 AND user_id = $2`,
            [communityId, dto.target_id, dto.reason, dto.expires_at ?? null],
          );
          newState = { status: 'REMOVED' };
        } else if (dto.action_type === ModerationActionType.BAN_MEMBER) {
          await manager.query(
            `UPDATE community.community_memberships
             SET status = 'BANNED', restriction_reason = $3, exit_at = now(), updated_at = now()
             WHERE community_id = $1 AND user_id = $2`,
            [communityId, dto.target_id, dto.reason],
          );
          newState = { status: 'BANNED' };
        } else if (dto.action_type === ModerationActionType.RESTORE_MEMBER) {
          await manager.query(
            `UPDATE community.community_memberships
             SET status = 'ACTIVE', restriction_reason = NULL, restriction_expires_at = NULL, exit_at = NULL, updated_at = now()
             WHERE community_id = $1 AND user_id = $2`,
            [communityId, dto.target_id],
          );
          newState = { status: 'ACTIVE' };
        }
      } else if (dto.target_type === ReportTargetType.COMMUNITY) {
        const community = unwrapRow<Record<string, unknown>>(
          await manager.query(
            `SELECT * FROM community.communities WHERE community_id = $1 LIMIT 1`,
            [communityId],
          ),
        );
        if (!community) throw new NotFoundException('Community not found');
        targetUserId = community.provider_user_id as string;
        prevState = { status: community.status };

        if (dto.action_type === ModerationActionType.SUSPEND_COMMUNITY) {
          await manager.query(
            `UPDATE community.communities
             SET status = 'SUSPENDED', suspended_at = now(), suspended_by = $2, suspension_reason = $3, updated_at = now()
             WHERE community_id = $1`,
            [communityId, actorUserId, dto.reason],
          );
          newState = { status: 'SUSPENDED' };
        } else if (dto.action_type === ModerationActionType.RESTORE_COMMUNITY) {
          await manager.query(
            `UPDATE community.communities
             SET status = 'ACTIVE', suspended_at = NULL, suspended_by = NULL, suspension_reason = NULL, updated_at = now()
             WHERE community_id = $1`,
            [communityId],
          );
          newState = { status: 'ACTIVE' };
        }
      }

      // 3. Insert Action Record
      const action = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `INSERT INTO community.community_moderation_actions (
             community_id, actor_user_id, target_type, target_id,
             action_type, reason, report_id, previous_state, new_state,
             expires_at, created_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
           RETURNING *`,
          [
            communityId,
            actorUserId,
            dto.target_type,
            dto.target_id,
            dto.action_type,
            dto.reason,
            dto.report_id ?? null,
            prevState ? JSON.stringify(prevState) : null,
            newState ? JSON.stringify(newState) : null,
            dto.expires_at ?? null,
          ],
        ),
      );
      if (!action) {
        throw new BadRequestException('Failed to record moderation action');
      }

      const actionId = action.action_id as string;

      // 4. Update Report status if action is linked to a report
      if (dto.report_id) {
        await manager.query(
          `UPDATE community.community_reports
           SET status = 'ACTIONED', resolved_by = $2, resolved_at = now(), resolution_reason = $3, updated_at = now()
           WHERE report_id = $1`,
          [dto.report_id, actorUserId, dto.reason],
        );
      }

      await this.events.moderationActionTaken(manager, {
        communityId,
        actionId,
        targetUserId: targetUserId ?? '',
        actionType: dto.action_type,
        reason: dto.reason,
      });

      await this.audit.logModerationAction(manager, {
        actionId,
        communityId,
        actionType: dto.action_type,
        targetType: dto.target_type,
        targetId: dto.target_id,
        performedBy: actorUserId,
        reason: dto.reason,
      });

      return action;
    });
  }

  /**
   * Submit Appeal against a Moderation Action (Appellant view).
   */
  async submitAppeal(
    appellantUserId: string,
    actionId: string,
    dto: SubmitAppealDto,
  ): Promise<Record<string, unknown>> {
    return this.withActor(appellantUserId, async (manager) => {
      const action = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `SELECT * FROM community.community_moderation_actions WHERE action_id = $1 LIMIT 1`,
          [actionId],
        ),
      );
      if (!action) {
        throw new NotFoundException('Moderation action not found');
      }

      // Check if appeal already exists
      const existing = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `SELECT appeal_id FROM community.community_moderation_appeals
           WHERE action_id = $1 AND appellant_user_id = $2 LIMIT 1`,
          [actionId, appellantUserId],
        ),
      );
      if (existing) {
        throw new BadRequestException('An appeal has already been submitted for this moderation action');
      }

      const appeal = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `INSERT INTO community.community_moderation_appeals (
             action_id, appellant_user_id, reason, status, created_at
           ) VALUES ($1, $2, $3, 'SUBMITTED', now())
           RETURNING *`,
          [actionId, appellantUserId, dto.reason],
        ),
      );
      if (!appeal) {
        throw new BadRequestException('Failed to submit appeal');
      }

      return appeal;
    });
  }

  /**
   * Review and resolve Appeal (Admin / Lead Moderator).
   * Enforces Independent Reviewer Rule: Reviewer MUST NOT be the actor who issued the action.
   */
  async reviewAppeal(
    adminUserId: string,
    appealId: string,
    dto: ReviewAppealDto,
  ): Promise<Record<string, unknown>> {
    return this.withActor(adminUserId, async (manager) => {
      const appeal = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `SELECT a.*, ma.actor_user_id, ma.community_id, ma.target_type, ma.target_id, ma.action_type, ma.previous_state
           FROM community.community_moderation_appeals a
           JOIN community.community_moderation_actions ma ON ma.action_id = a.action_id
           WHERE a.appeal_id = $1 LIMIT 1`,
          [appealId],
        ),
      );
      if (!appeal) {
        throw new NotFoundException('Appeal not found');
      }

      // Independent Reviewer Check
      if (appeal.actor_user_id === adminUserId) {
        throw new ForbiddenException(
          'عدم انطباق استقلال بازبینی: بازبین اعتراض نباید همان ناظری باشد که اقدام انضباطی اولیه را صادر کرده است.',
        );
      }

      const updated = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `UPDATE community.community_moderation_appeals
           SET status = $2,
               reviewed_by = $3,
               decision_reason = $4,
               resolved_at = now()
           WHERE appeal_id = $1
           RETURNING *`,
          [appealId, dto.decision, adminUserId, dto.decision_reason],
        ),
      );

      // If accepted, roll back target state
      if (dto.decision === 'ACCEPTED') {
        if (appeal.target_type === 'POST') {
          await manager.query(
            `UPDATE community.community_posts
             SET status = 'PUBLISHED', removed_at = NULL, removed_by = NULL, removal_reason = NULL, updated_at = now()
             WHERE post_id = $1`,
            [appeal.target_id],
          );
        } else if (appeal.target_type === 'COMMENT') {
          await manager.query(
            `UPDATE community.community_comments
             SET status = 'PUBLISHED', removed_at = NULL, removed_by = NULL, removal_reason = NULL, updated_at = now()
             WHERE comment_id = $1`,
            [appeal.target_id],
          );
        } else if (appeal.target_type === 'MEMBER') {
          await manager.query(
            `UPDATE community.community_memberships
             SET status = 'ACTIVE', restriction_reason = NULL, restriction_expires_at = NULL, updated_at = now()
             WHERE community_id = $1 AND user_id = $2`,
            [appeal.community_id, appeal.target_id],
          );
        }
      }

      await this.audit.logCommunityAction(manager, {
        action: `APPEAL_${dto.decision}`,
        communityId: appeal.community_id as string,
        performedBy: adminUserId,
        payload: { appeal_id: appealId, decision: dto.decision, decision_reason: dto.decision_reason },
      });

      return updated ?? {};
    });
  }

  /**
   * List Moderation Actions History (Admin/Moderator view).
   */
  async listActions(
    actorUserId: string,
    filters: { communityId?: string; limit?: number; offset?: number },
  ): Promise<{ items: Record<string, unknown>[]; total: number }> {
    return this.withActor(actorUserId, async (manager) => {
      const limit = Math.min(Math.max(filters.limit ?? 20, 1), 100);
      const offset = Math.max(filters.offset ?? 0, 0);

      const conditions: string[] = ['1=1'];
      const params: unknown[] = [];
      let pIdx = 1;

      if (filters.communityId) {
        conditions.push(`a.community_id = $${pIdx++}`);
        params.push(filters.communityId);
      }

      const whereClause = conditions.join(' AND ');

      const countResult = await manager.query<Array<{ count: string }>>(
        `SELECT COUNT(*) as count FROM community.community_moderation_actions a WHERE ${whereClause}`,
        params,
      );
      const total = parseInt(countResult[0]?.count ?? '0', 10);

      params.push(limit);
      const limitIdx = pIdx++;
      params.push(offset);
      const offsetIdx = pIdx++;

      const items = await manager.query<Record<string, unknown>[]>(
        `SELECT a.*, u.email as actor_email
         FROM community.community_moderation_actions a
         LEFT JOIN auth.users u ON u.user_id = a.actor_user_id
         WHERE ${whereClause}
         ORDER BY a.created_at DESC
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        params,
      );

      return { items: unwrapRows(items), total };
    });
  }

  /**
   * List Appeals (Admin view).
   */
  async listAppeals(
    actorUserId: string,
    filters: { status?: string; limit?: number; offset?: number },
  ): Promise<{ items: Record<string, unknown>[]; total: number }> {
    return this.withActor(actorUserId, async (manager) => {
      const limit = Math.min(Math.max(filters.limit ?? 20, 1), 100);
      const offset = Math.max(filters.offset ?? 0, 0);

      const conditions: string[] = ['1=1'];
      const params: unknown[] = [];
      let pIdx = 1;

      if (filters.status) {
        conditions.push(`ap.status = $${pIdx++}`);
        params.push(filters.status);
      }

      const whereClause = conditions.join(' AND ');

      const countResult = await manager.query<Array<{ count: string }>>(
        `SELECT COUNT(*) as count FROM community.community_moderation_appeals ap WHERE ${whereClause}`,
        params,
      );
      const total = parseInt(countResult[0]?.count ?? '0', 10);

      params.push(limit);
      const limitIdx = pIdx++;
      params.push(offset);
      const offsetIdx = pIdx++;

      const items = await manager.query<Record<string, unknown>[]>(
        `SELECT ap.*, ma.action_type, ma.reason as action_reason, ma.target_type, ma.target_id, ma.community_id
         FROM community.community_moderation_appeals ap
         JOIN community.community_moderation_actions ma ON ma.action_id = ap.action_id
         WHERE ${whereClause}
         ORDER BY ap.created_at DESC
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        params,
      );

      return { items: unwrapRows(items), total };
    });
  }
}
