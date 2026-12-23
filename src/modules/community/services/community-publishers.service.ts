import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import {
  PublisherPermissionEntity,
  PublisherStatus,
  PublisherApprovalHistoryEntity,
} from '../entities/feed-entities';

@Injectable()
export class CommunityPublishersService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /**
   * Check if user is an approved publisher with permission to create posts.
   */
  async assertPublisherEligibility(userId: string): Promise<{
    isEligible: boolean;
    requiresPrePublicationApproval: boolean;
    status: PublisherStatus;
  }> {
    const rows = await this.dataSource.query<PublisherPermissionEntity[]>(
      `SELECT * FROM community.publisher_permissions WHERE user_id = $1 LIMIT 1`,
      [userId],
    );

    if (rows.length === 0 || rows[0].status !== PublisherStatus.APPROVED) {
      throw new ForbiddenException(
        'شما دسترسی انتشار مطلب در جامعه یارا را ندارید. انتشار محتوا منوط به تأیید رسمی توسط تیم مدیریت یارا است.',
      );
    }

    return {
      isEligible: true,
      requiresPrePublicationApproval: rows[0].requires_pre_publication_approval,
      status: rows[0].status,
    };
  }

  /**
   * Request Publisher Permission.
   */
  async requestPublisherPermission(
    userId: string,
    notes?: string,
  ): Promise<PublisherPermissionEntity> {
    return this.dataSource.transaction(async (manager: EntityManager) => {
      const existing = await manager.query<PublisherPermissionEntity[]>(
        `SELECT * FROM community.publisher_permissions WHERE user_id = $1 LIMIT 1`,
        [userId],
      );

      let prevStatus = PublisherStatus.NOT_REQUESTED;
      if (existing.length > 0) {
        prevStatus = existing[0].status;
        if (existing[0].status === PublisherStatus.APPROVED) {
          throw new BadRequestException('حساب شما در حال حاضر مجوز انتشار فعال دارد.');
        }
        if (existing[0].status === PublisherStatus.SUSPENDED) {
          throw new ForbiddenException('حساب شما به علت نقض مقررات تعلیق شده است.');
        }
      }

      const rows = await manager.query<PublisherPermissionEntity[]>(
        `INSERT INTO community.publisher_permissions
           (user_id, status, application_notes, requires_pre_publication_approval)
         VALUES ($1, 'UNDER_REVIEW', $2, false)
         ON CONFLICT (user_id) DO UPDATE
           SET status = 'UNDER_REVIEW', application_notes = $2, updated_at = now()
         RETURNING *`,
        [userId, notes ?? null],
      );

      await manager.query(
        `INSERT INTO community.publisher_approval_history
           (user_id, action, previous_status, new_status, reason, actor_user_id)
         VALUES ($1, 'REQUEST', $2, 'UNDER_REVIEW', $3, $1)`,
        [userId, prevStatus, notes ?? 'درخواست مجوز انتشار توسط کاربر'],
      );

      return rows[0];
    });
  }

  /**
   * Get User Publisher Status.
   */
  async getPublisherStatus(userId: string): Promise<PublisherPermissionEntity | null> {
    const rows = await this.dataSource.query<PublisherPermissionEntity[]>(
      `SELECT * FROM community.publisher_permissions WHERE user_id = $1 LIMIT 1`,
      [userId],
    );
    return rows.length > 0 ? rows[0] : null;
  }

  /**
   * Admin: List Publisher Requests & Active Publishers.
   */
  async adminListPublishers(query?: {
    status?: PublisherStatus;
    search?: string;
    limit?: number;
    offset?: number;
  }): Promise<{ items: Array<Record<string, unknown>>; total: number }> {
    const limit = Math.min(Math.max(query?.limit ?? 30, 1), 100);
    const offset = Math.max(query?.offset ?? 0, 0);

    const conditions: string[] = ['1=1'];
    const params: unknown[] = [];
    let pIdx = 1;

    if (query?.status) {
      conditions.push(`p.status = $${pIdx++}`);
      params.push(query.status);
    }

    if (query?.search) {
      conditions.push(`(u.email ILIKE $${pIdx} OR u.phone ILIKE $${pIdx} OR p.application_notes ILIKE $${pIdx})`);
      params.push(`%${query.search.trim()}%`);
      pIdx++;
    }

    const whereClause = conditions.join(' AND ');

    const countRes = await this.dataSource.query<Array<{ count: string }>>(
      `SELECT COUNT(*) as count
       FROM community.publisher_permissions p
       LEFT JOIN users u ON u.user_id = p.user_id
       WHERE ${whereClause}`,
      params,
    );

    const rows = await this.dataSource.query<Array<Record<string, unknown>>>(
      `SELECT p.*, u.email, u.phone, u.role,
              (SELECT COUNT(*) FROM community.community_posts cp WHERE cp.author_user_id = p.user_id AND cp.status = 'PUBLISHED') as published_posts_count
       FROM community.publisher_permissions p
       LEFT JOIN users u ON u.user_id = p.user_id
       WHERE ${whereClause}
       ORDER BY p.created_at DESC
       LIMIT ${limit} OFFSET ${offset}`,
      params,
    );

    return {
      items: rows,
      total: Number(countRes[0]?.count ?? 0),
    };
  }

  /**
   * Admin: Update Publisher Status (Approve, Reject, Suspend, Revoke, Toggle Pre-Pub Approval).
   */
  async adminUpdatePublisherStatus(input: {
    targetUserId: string;
    newStatus: PublisherStatus;
    requiresPrePublicationApproval?: boolean;
    reason: string;
    actorUserId: string;
  }): Promise<PublisherPermissionEntity> {
    if (!input.reason || input.reason.trim().length < 3) {
      throw new BadRequestException('ثبت دلیل برای تصمیم‌گیری وضعیت ناشر الزامی است.');
    }

    return this.dataSource.transaction(async (manager: EntityManager) => {
      const existing = await manager.query<PublisherPermissionEntity[]>(
        `SELECT * FROM community.publisher_permissions WHERE user_id = $1 LIMIT 1`,
        [input.targetUserId],
      );

      const prevStatus = existing.length > 0 ? existing[0].status : PublisherStatus.NOT_REQUESTED;

      const rows = await manager.query<PublisherPermissionEntity[]>(
        `INSERT INTO community.publisher_permissions
           (user_id, status, requires_pre_publication_approval, decision_reason, decided_by, decided_at)
         VALUES ($1, $2, $3, $4, $5, now())
         ON CONFLICT (user_id) DO UPDATE
           SET status = $2,
               requires_pre_publication_approval = COALESCE($3, community.publisher_permissions.requires_pre_publication_approval),
               decision_reason = $4,
               decided_by = $5,
               decided_at = now(),
               updated_at = now()
         RETURNING *`,
        [
          input.targetUserId,
          input.newStatus,
          input.requiresPrePublicationApproval ?? false,
          input.reason,
          input.actorUserId,
        ],
      );

      await manager.query(
        `INSERT INTO community.publisher_approval_history
           (user_id, action, previous_status, new_status, reason, actor_user_id)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          input.targetUserId,
          `STATUS_CHANGE_TO_${input.newStatus}`,
          prevStatus,
          input.newStatus,
          input.reason,
          input.actorUserId,
        ],
      );

      return rows[0];
    });
  }

  /**
   * Follow Publisher.
   */
  async followPublisher(followerUserId: string, providerUserId: string): Promise<{ followed: boolean }> {
    if (followerUserId === providerUserId) {
      throw new BadRequestException('نمی‌توانید خودتان را دنبال کنید.');
    }

    await this.dataSource.query(
      `INSERT INTO community.provider_follows (provider_user_id, follower_user_id, created_at)
       VALUES ($1, $2, now())
       ON CONFLICT (provider_user_id, follower_user_id) DO NOTHING`,
      [providerUserId, followerUserId],
    );

    return { followed: true };
  }

  /**
   * Unfollow Publisher.
   */
  async unfollowPublisher(followerUserId: string, providerUserId: string): Promise<{ unfollowed: boolean }> {
    await this.dataSource.query(
      `DELETE FROM community.provider_follows
       WHERE provider_user_id = $1 AND follower_user_id = $2`,
      [providerUserId, followerUserId],
    );
    return { unfollowed: true };
  }

  /**
   * Get Followed Publisher IDs for a user.
   */
  async getFollowedPublishers(followerUserId: string): Promise<string[]> {
    const rows = await this.dataSource
      .query<Array<{ provider_user_id: string }>>(
        `SELECT provider_user_id FROM community.provider_follows WHERE follower_user_id = $1`,
        [followerUserId],
      )
      .catch(() => []);
    return rows.map((r) => r.provider_user_id);
  }
}
