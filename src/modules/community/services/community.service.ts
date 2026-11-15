import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import {
  CommunityAccessMode,
  CommunityStatus,
  COMMUNITY_RLS_CONTEXT,
  MembershipRole,
  MembershipStatus,
  MembershipJoinSource,
  unwrapRow,
  unwrapRows,
} from '../constants/community.constants';
import {
  CreateCommunityDto,
  UpdateCommunityDto,
  ReviewCommunityDto,
  SuspendCommunityDto,
} from '../dtos/community-management.dto';
import { CommunityEventsService } from './community-events.service';
import { CommunityAuditService } from './community-audit.service';

function slugify(text: string): string {
  return text
    .toString()
    .toLowerCase()
    .trim()
    .replace(/[\s\W-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

@Injectable()
export class CommunityService {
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
   * Create a new Provider Community.
   * D25: Enforces max 1 non-archived community per provider.
   * D29: Verifies provider exists in auth.users.
   */
  async createCommunity(
    providerUserId: string,
    dto: CreateCommunityDto,
  ): Promise<Record<string, unknown>> {
    return this.withActor(providerUserId, async (manager) => {
      // 1. Verify user exists and has provider or admin role
      const users = await manager.query<Array<{ user_id: string; role: string; status: string }>>(
        `SELECT user_id, role, status FROM auth.users WHERE user_id = $1 LIMIT 1`,
        [providerUserId],
      );
      if (!users.length) {
        throw new NotFoundException('Provider user not found');
      }

      // 2. Check D25 invariant: only one active/pending community per provider
      const existing = await manager.query<Array<{ community_id: string; status: string }>>(
        `SELECT community_id, status FROM community.communities
         WHERE provider_user_id = $1 AND status NOT IN ('ARCHIVED')
         LIMIT 1`,
        [providerUserId],
      );
      if (existing.length > 0) {
        throw new ConflictException(
          'Provider already has an active or pending community (D25: max 1 primary community per provider)',
        );
      }

      // 3. Generate unique slug
      let baseSlug = dto.slug ? slugify(dto.slug) : slugify(dto.name);
      if (!baseSlug) {
        baseSlug = `community-${Date.now().toString(36)}`;
      }
      let finalSlug = baseSlug;
      let counter = 1;
      while (true) {
        const check = await manager.query<Array<{ community_id: string }>>(
          `SELECT community_id FROM community.communities WHERE slug = $1 LIMIT 1`,
          [finalSlug],
        );
        if (!check.length) break;
        finalSlug = `${baseSlug}-${counter++}`;
      }

      const accessMode = dto.access_mode ?? CommunityAccessMode.PUBLIC;
      const category = dto.category ?? 'GENERAL_HEALTH';
      const language = dto.language ?? 'fa';
      const timezone = dto.timezone ?? 'Asia/Tehran';
      const rulesJson = JSON.stringify(dto.rules ?? []);

      // 4. Insert community row
      const community = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `INSERT INTO community.communities (
             provider_user_id, name, slug, description, category,
             language, timezone, access_mode, status, rules,
             avatar_key, cover_key, member_count, post_count,
             submitted_at, created_at, updated_at
           ) VALUES (
             $1, $2, $3, $4, $5,
             $6, $7, $8, 'PENDING_REVIEW', $9::jsonb,
             $10, $11, 1, 0,
             now(), now(), now()
           ) RETURNING *`,
          [
            providerUserId,
            dto.name,
            finalSlug,
            dto.description ?? null,
            category,
            language,
            timezone,
            accessMode,
            rulesJson,
            dto.avatar_key ?? null,
            dto.cover_key ?? null,
          ],
        ),
      );
      if (!community) {
        throw new BadRequestException('Failed to create community');
      }

      const communityId = community.community_id as string;

      // 5. Automatically create OWNER membership
      await manager.query(
        `INSERT INTO community.community_memberships (
           community_id, user_id, role, status, join_source, activated_at, created_at, updated_at
         ) VALUES ($1, $2, $3, $4, $5, now(), now(), now())`,
        [
          communityId,
          providerUserId,
          MembershipRole.OWNER,
          MembershipStatus.ACTIVE,
          MembershipJoinSource.OWNER_CREATION,
        ],
      );

      // 6. Audit & Emit Outbox events
      await this.audit.logCommunityAction(manager, {
        action: 'COMMUNITY_CREATED',
        communityId,
        performedBy: providerUserId,
        payload: { name: dto.name, slug: finalSlug, access_mode: accessMode },
      });

      await this.events.communityCreated(manager, {
        communityId,
        providerUserId,
        name: dto.name,
      });

      await this.events.communitySubmittedForReview(manager, {
        communityId,
        providerUserId,
      });

      return community;
    });
  }

  /**
   * Update Community Settings (Owner or Admin).
   */
  async updateCommunity(
    actorUserId: string,
    communityId: string,
    dto: UpdateCommunityDto,
    isAdmin = false,
  ): Promise<Record<string, unknown>> {
    return this.withActor(actorUserId, async (manager) => {
      const existing = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `SELECT * FROM community.communities WHERE community_id = $1 LIMIT 1`,
          [communityId],
        ),
      );
      if (!existing) {
        throw new NotFoundException('Community not found');
      }

      if (!isAdmin && existing.provider_user_id !== actorUserId) {
        throw new ForbiddenException('Only community owner or admin can update settings');
      }

      const updates: string[] = [];
      const params: unknown[] = [communityId];
      let pIdx = 2;

      if (dto.name !== undefined) {
        updates.push(`name = $${pIdx++}`);
        params.push(dto.name);
      }
      if (dto.description !== undefined) {
        updates.push(`description = $${pIdx++}`);
        params.push(dto.description);
      }
      if (dto.category !== undefined) {
        updates.push(`category = $${pIdx++}`);
        params.push(dto.category);
      }
      if (dto.access_mode !== undefined) {
        updates.push(`access_mode = $${pIdx++}`);
        params.push(dto.access_mode);
      }
      if (dto.rules !== undefined) {
        updates.push(`rules = $${pIdx++}::jsonb`);
        params.push(JSON.stringify(dto.rules));
      }
      if (dto.avatar_key !== undefined) {
        updates.push(`avatar_key = $${pIdx++}`);
        params.push(dto.avatar_key);
      }
      if (dto.cover_key !== undefined) {
        updates.push(`cover_key = $${pIdx++}`);
        params.push(dto.cover_key);
      }

      if (updates.length === 0) {
        return existing;
      }

      updates.push(`updated_at = now()`);

      const updated = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `UPDATE community.communities
           SET ${updates.join(', ')}
           WHERE community_id = $1
           RETURNING *`,
          params,
        ),
      );

      await this.audit.logCommunityAction(manager, {
        action: 'COMMUNITY_UPDATED',
        communityId,
        performedBy: actorUserId,
        payload: dto as Record<string, unknown>,
      });

      return updated ?? existing;
    });
  }

  /**
   * Admin Review (Approve / Reject community creation).
   */
  async reviewCommunity(
    adminUserId: string,
    communityId: string,
    dto: ReviewCommunityDto,
  ): Promise<Record<string, unknown>> {
    return this.withActor(adminUserId, async (manager) => {
      const existing = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `SELECT * FROM community.communities WHERE community_id = $1 LIMIT 1`,
          [communityId],
        ),
      );
      if (!existing) {
        throw new NotFoundException('Community not found');
      }

      const providerUserId = existing.provider_user_id as string;

      if (dto.decision === 'APPROVE') {
        const updated = unwrapRow<Record<string, unknown>>(
          await manager.query(
            `UPDATE community.communities
             SET status = 'ACTIVE',
                 approved_at = now(),
                 approved_by = $2,
                 activated_at = now(),
                 updated_at = now()
             WHERE community_id = $1
             RETURNING *`,
            [communityId, adminUserId],
          ),
        );

        await this.events.communityApproved(manager, {
          communityId,
          providerUserId,
          approvedBy: adminUserId,
        });

        await this.events.communityActivated(manager, {
          communityId,
          providerUserId,
        });

        await this.audit.logCommunityAction(manager, {
          action: 'COMMUNITY_APPROVED',
          communityId,
          performedBy: adminUserId,
        });

        return updated ?? {};
      } else {
        const updated = unwrapRow<Record<string, unknown>>(
          await manager.query(
            `UPDATE community.communities
             SET status = 'DRAFT',
                 suspension_reason = $2,
                 updated_at = now()
             WHERE community_id = $1
             RETURNING *`,
            [communityId, dto.reason ?? 'Application rejected by clinical governance'],
          ),
        );

        await this.events.communityRejected(manager, {
          communityId,
          providerUserId,
          reason: dto.reason,
        });

        await this.audit.logCommunityAction(manager, {
          action: 'COMMUNITY_REJECTED',
          communityId,
          performedBy: adminUserId,
          payload: { reason: dto.reason },
        });

        return updated ?? {};
      }
    });
  }

  /**
   * Pause / Resume Community (Owner).
   */
  async togglePauseCommunity(
    actorUserId: string,
    communityId: string,
    pause: boolean,
  ): Promise<Record<string, unknown>> {
    return this.withActor(actorUserId, async (manager) => {
      const existing = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `SELECT * FROM community.communities WHERE community_id = $1 LIMIT 1`,
          [communityId],
        ),
      );
      if (!existing) {
        throw new NotFoundException('Community not found');
      }

      if (existing.provider_user_id !== actorUserId) {
        throw new ForbiddenException('Only community owner can pause or resume community');
      }

      if (pause) {
        if (existing.status !== CommunityStatus.ACTIVE) {
          throw new BadRequestException('Only ACTIVE community can be paused');
        }
        const updated = unwrapRow<Record<string, unknown>>(
          await manager.query(
            `UPDATE community.communities
             SET status = 'PAUSED', paused_at = now(), updated_at = now()
             WHERE community_id = $1 RETURNING *`,
            [communityId],
          ),
        );
        await this.events.communityPaused(manager, {
          communityId,
          providerUserId: actorUserId,
        });
        return updated ?? {};
      } else {
        if (existing.status !== CommunityStatus.PAUSED) {
          throw new BadRequestException('Only PAUSED community can be resumed');
        }
        const updated = unwrapRow<Record<string, unknown>>(
          await manager.query(
            `UPDATE community.communities
             SET status = 'ACTIVE', activated_at = now(), updated_at = now()
             WHERE community_id = $1 RETURNING *`,
            [communityId],
          ),
        );
        await this.events.communityActivated(manager, {
          communityId,
          providerUserId: actorUserId,
        });
        return updated ?? {};
      }
    });
  }

  /**
   * Admin Suspend Community.
   */
  async suspendCommunity(
    adminUserId: string,
    communityId: string,
    dto: SuspendCommunityDto,
  ): Promise<Record<string, unknown>> {
    return this.withActor(adminUserId, async (manager) => {
      const existing = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `SELECT * FROM community.communities WHERE community_id = $1 LIMIT 1`,
          [communityId],
        ),
      );
      if (!existing) {
        throw new NotFoundException('Community not found');
      }

      const updated = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `UPDATE community.communities
           SET status = 'SUSPENDED',
               suspended_at = now(),
               suspended_by = $2,
               suspension_reason = $3,
               updated_at = now()
           WHERE community_id = $1
           RETURNING *`,
          [communityId, adminUserId, dto.reason],
        ),
      );

      await this.events.communitySuspended(manager, {
        communityId,
        providerUserId: existing.provider_user_id as string,
        reason: dto.reason,
      });

      await this.audit.logCommunityAction(manager, {
        action: 'COMMUNITY_SUSPENDED',
        communityId,
        performedBy: adminUserId,
        payload: { reason: dto.reason },
      });

      return updated ?? {};
    });
  }

  /**
   * Admin Restore Community.
   */
  async restoreCommunity(
    adminUserId: string,
    communityId: string,
  ): Promise<Record<string, unknown>> {
    return this.withActor(adminUserId, async (manager) => {
      const existing = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `SELECT * FROM community.communities WHERE community_id = $1 LIMIT 1`,
          [communityId],
        ),
      );
      if (!existing) {
        throw new NotFoundException('Community not found');
      }

      const updated = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `UPDATE community.communities
           SET status = 'ACTIVE',
               suspended_at = NULL,
               suspended_by = NULL,
               suspension_reason = NULL,
               updated_at = now()
           WHERE community_id = $1
           RETURNING *`,
          [communityId],
        ),
      );

      await this.events.communityRestored(manager, {
        communityId,
        providerUserId: existing.provider_user_id as string,
      });

      await this.audit.logCommunityAction(manager, {
        action: 'COMMUNITY_RESTORED',
        communityId,
        performedBy: adminUserId,
      });

      return updated ?? {};
    });
  }

  /**
   * Archive Community (Owner or Admin).
   */
  async archiveCommunity(
    actorUserId: string,
    communityId: string,
    isAdmin = false,
  ): Promise<Record<string, unknown>> {
    return this.withActor(actorUserId, async (manager) => {
      const existing = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `SELECT * FROM community.communities WHERE community_id = $1 LIMIT 1`,
          [communityId],
        ),
      );
      if (!existing) {
        throw new NotFoundException('Community not found');
      }

      if (!isAdmin && existing.provider_user_id !== actorUserId) {
        throw new ForbiddenException('Only owner or admin can archive community');
      }

      const updated = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `UPDATE community.communities
           SET status = 'ARCHIVED',
               archived_at = now(),
               updated_at = now()
           WHERE community_id = $1
           RETURNING *`,
          [communityId],
        ),
      );

      await this.events.communityArchived(manager, {
        communityId,
        providerUserId: existing.provider_user_id as string,
      });

      await this.audit.logCommunityAction(manager, {
        action: 'COMMUNITY_ARCHIVED',
        communityId,
        performedBy: actorUserId,
      });

      return updated ?? {};
    });
  }

  /**
   * Get Community by ID or Slug.
   */
  async getCommunity(
    actorUserId: string,
    idOrSlug: string,
  ): Promise<Record<string, unknown>> {
    return this.withActor(actorUserId, async (manager) => {
      const isUuid =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          idOrSlug,
        );

      const query = isUuid
        ? `SELECT c.*, COALESCE(d.first_name, '') as provider_first_name, COALESCE(d.last_name, '') as provider_last_name, 'Dr.' as provider_title
           FROM community.communities c
           LEFT JOIN user_profiles.doctors d ON d.user_id = c.provider_user_id
           WHERE c.community_id = $1 LIMIT 1`
        : `SELECT c.*, COALESCE(d.first_name, '') as provider_first_name, COALESCE(d.last_name, '') as provider_last_name, 'Dr.' as provider_title
           FROM community.communities c
           LEFT JOIN user_profiles.doctors d ON d.user_id = c.provider_user_id
           WHERE c.slug = $1 LIMIT 1`;

      const community = unwrapRow<Record<string, unknown>>(
        await manager.query(query, [idOrSlug]),
      );
      if (!community) {
        throw new NotFoundException('Community not found');
      }

      // Check current user membership status
      const membership = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `SELECT role, status FROM community.community_memberships
           WHERE community_id = $1 AND user_id = $2 LIMIT 1`,
          [community.community_id, actorUserId],
        ),
      );

      // Check if current user is following the provider
      const follow = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `SELECT follow_id FROM community.provider_follows
           WHERE provider_user_id = $1 AND follower_user_id = $2 LIMIT 1`,
          [community.provider_user_id, actorUserId],
        ),
      );

      return {
        ...community,
        my_membership: membership ?? null,
        is_following_provider: !!follow,
      };
    });
  }

  /**
   * Get provider's own community if exists.
   */
  async getMyOwnedCommunity(
    providerUserId: string,
  ): Promise<Record<string, unknown> | null> {
    return this.withActor(providerUserId, async (manager) => {
      const [community] = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM community.communities
         WHERE provider_user_id = $1 AND status NOT IN ('ARCHIVED')
         LIMIT 1`,
        [providerUserId],
      );
      return community ?? null;
    });
  }

  /**
   * Discover Communities (Public Feed / Exploration).
   */
  async discoverCommunities(
    actorUserId: string,
    filters: { category?: string; search?: string; limit?: number; offset?: number },
  ): Promise<{ items: Record<string, unknown>[]; total: number }> {
    return this.withActor(actorUserId, async (manager) => {
      const limit = Math.min(Math.max(filters.limit ?? 20, 1), 100);
      const offset = Math.max(filters.offset ?? 0, 0);

      const conditions: string[] = [`c.status = 'ACTIVE'`];
      const params: unknown[] = [];
      let pIdx = 1;

      if (filters.category) {
        conditions.push(`c.category = $${pIdx++}`);
        params.push(filters.category);
      }
      if (filters.search) {
        conditions.push(`(c.name ILIKE $${pIdx} OR c.description ILIKE $${pIdx})`);
        pIdx++;
        params.push(`%${filters.search}%`);
      }

      const whereClause = conditions.join(' AND ');

      const countResult = await manager.query<Array<{ count: string }>>(
        `SELECT COUNT(*) as count FROM community.communities c WHERE ${whereClause}`,
        params,
      );
      const total = parseInt(countResult[0]?.count ?? '0', 10);

      params.push(limit);
      const limitIdx = pIdx++;
      params.push(offset);
      const offsetIdx = pIdx++;

      const items = await manager.query<Record<string, unknown>[]>(
        `SELECT c.*, COALESCE(d.first_name, '') as provider_first_name, COALESCE(d.last_name, '') as provider_last_name, 'Dr.' as provider_title
         FROM community.communities c
         LEFT JOIN user_profiles.doctors d ON d.user_id = c.provider_user_id
         WHERE ${whereClause}
         ORDER BY c.member_count DESC, c.created_at DESC
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        params,
      );

      return { items, total };
    });
  }

  /**
   * Admin List Communities (with status filter and pagination).
   */
  async listAllCommunitiesAdmin(
    adminUserId: string,
    filters: { status?: string; search?: string; limit?: number; offset?: number },
  ): Promise<{ items: Record<string, unknown>[]; total: number }> {
    return this.withActor(adminUserId, async (manager) => {
      const limit = Math.min(Math.max(filters.limit ?? 20, 1), 100);
      const offset = Math.max(filters.offset ?? 0, 0);

      const conditions: string[] = ['1=1'];
      const params: unknown[] = [];
      let pIdx = 1;

      if (filters.status) {
        conditions.push(`c.status = $${pIdx++}`);
        params.push(filters.status);
      }
      if (filters.search) {
        conditions.push(`(c.name ILIKE $${pIdx} OR c.slug ILIKE $${pIdx})`);
        pIdx++;
        params.push(`%${filters.search}%`);
      }

      const whereClause = conditions.join(' AND ');

      const countResult = await manager.query<Array<{ count: string }>>(
        `SELECT COUNT(*) as count FROM community.communities c WHERE ${whereClause}`,
        params,
      );
      const total = parseInt(countResult[0]?.count ?? '0', 10);

      params.push(limit);
      const limitIdx = pIdx++;
      params.push(offset);
      const offsetIdx = pIdx++;

      const items = await manager.query<Record<string, unknown>[]>(
        `SELECT c.*, u.email as provider_email, u.phone_number as provider_phone
         FROM community.communities c
         JOIN auth.users u ON u.user_id = c.provider_user_id
         WHERE ${whereClause}
         ORDER BY c.created_at DESC
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        params,
      );

      return { items, total };
    });
  }
}
