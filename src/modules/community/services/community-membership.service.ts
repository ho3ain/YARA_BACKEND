import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';
import { randomBytes } from 'crypto';
import {
  CommunityAccessMode,
  CommunityStatus,
  COMMUNITY_RLS_CONTEXT,
  MembershipRole,
  MembershipStatus,
  MembershipJoinSource,
  InvitationStatus,
  unwrapRow,
  unwrapRows,
} from '../constants/community.constants';
import {
  JoinCommunityDto,
  ReviewMembershipRequestDto,
  UpdateMemberRoleDto,
  CreateInvitationDto,
} from '../dtos/membership.dto';
import { CommunityEventsService } from './community-events.service';
import { CommunityAuditService } from './community-audit.service';

@Injectable()
export class CommunityMembershipService {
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
   * Helper: checks if user is Owner or Moderator of the community.
   */
  private async getStaffRole(
    manager: EntityManager,
    communityId: string,
    userId: string,
  ): Promise<MembershipRole | null> {
    const rows = await manager.query<Array<{ role: string; status: string }>>(
      `SELECT role, status FROM community.community_memberships
       WHERE community_id = $1 AND user_id = $2 AND status = 'ACTIVE' LIMIT 1`,
      [communityId, userId],
    );
    if (!rows.length) return null;
    const role = rows[0].role as MembershipRole;
    if (role === MembershipRole.OWNER || role === MembershipRole.MODERATOR) {
      return role;
    }
    return null;
  }

  /**
   * Join or Request to Join a Community.
   * D22: Entirely voluntary, independent from consultations.
   */
  async joinCommunity(
    userId: string,
    communityId: string,
    dto: JoinCommunityDto,
  ): Promise<Record<string, unknown>> {
    return this.withActor(userId, async (manager) => {
      const community = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `SELECT * FROM community.communities WHERE community_id = $1 LIMIT 1`,
          [communityId],
        ),
      );
      if (!community) {
        throw new NotFoundException('Community not found');
      }

      if (community.status !== CommunityStatus.ACTIVE) {
        throw new BadRequestException('Community is not active');
      }

      // Check existing membership
      const existing = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `SELECT * FROM community.community_memberships
           WHERE community_id = $1 AND user_id = $2 LIMIT 1`,
          [communityId, userId],
        ),
      );

      if (existing) {
        if (existing.status === MembershipStatus.BANNED) {
          throw new ForbiddenException('User is banned from this community');
        }
        if (existing.status === MembershipStatus.ACTIVE) {
          return existing;
        }
        if (existing.status === MembershipStatus.PENDING_APPROVAL) {
          throw new ConflictException('Membership request is already pending approval');
        }
      }

      const accessMode = community.access_mode as CommunityAccessMode;

      if (accessMode === CommunityAccessMode.INVITE_ONLY) {
        if (!dto.invite_code) {
          throw new ForbiddenException('This community requires an invitation code');
        }
        // Verify invitation
        const invite = unwrapRow<Record<string, unknown>>(
          await manager.query(
            `SELECT * FROM community.community_invitations
             WHERE community_id = $1 AND invite_code = $2 AND status = 'PENDING' AND expires_at > now()
             LIMIT 1`,
            [communityId, dto.invite_code],
          ),
        );
        if (!invite) {
          throw new BadRequestException('Invalid or expired invitation code');
        }

        // Accept invitation
        await manager.query(
          `UPDATE community.community_invitations
           SET status = 'ACCEPTED', accepted_at = now()
           WHERE invitation_id = $1`,
          [invite.invitation_id],
        );

        // Upsert active membership
        const membership = unwrapRow<Record<string, unknown>>(
          await manager.query(
            `INSERT INTO community.community_memberships (
               community_id, user_id, role, status, join_source, invitation_id, activated_at, created_at, updated_at
             ) VALUES ($1, $2, 'MEMBER', 'ACTIVE', 'INVITATION', $3, now(), now(), now())
             ON CONFLICT (community_id, user_id)
             DO UPDATE SET
               status = 'ACTIVE',
               join_source = 'INVITATION',
               invitation_id = EXCLUDED.invitation_id,
               activated_at = now(),
               exit_at = NULL,
               updated_at = now()
             RETURNING *`,
            [communityId, userId, invite.invitation_id],
          ),
        );

        await manager.query(
          `UPDATE community.communities SET member_count = member_count + 1 WHERE community_id = $1`,
          [communityId],
        );

        await this.events.membershipJoined(manager, { communityId, memberUserId: userId });
        return membership ?? {};
      }

      if (accessMode === CommunityAccessMode.APPROVAL_REQUIRED) {
        const membership = unwrapRow<Record<string, unknown>>(
          await manager.query(
            `INSERT INTO community.community_memberships (
               community_id, user_id, role, status, join_source, requested_at, created_at, updated_at
             ) VALUES ($1, $2, 'MEMBER', 'PENDING_APPROVAL', 'APPROVAL_REQUEST', now(), now(), now())
             ON CONFLICT (community_id, user_id)
             DO UPDATE SET
               status = 'PENDING_APPROVAL',
               join_source = 'APPROVAL_REQUEST',
               requested_at = now(),
               exit_at = NULL,
               updated_at = now()
             RETURNING *`,
            [communityId, userId],
          ),
        );

        await this.events.membershipRequested(manager, {
          communityId,
          ownerUserId: community.provider_user_id as string,
          requesterUserId: userId,
        });

        return membership ?? {};
      }

      // PUBLIC access
      const membership = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `INSERT INTO community.community_memberships (
             community_id, user_id, role, status, join_source, activated_at, created_at, updated_at
           ) VALUES ($1, $2, 'MEMBER', 'ACTIVE', 'DIRECT', now(), now(), now())
           ON CONFLICT (community_id, user_id)
           DO UPDATE SET
             status = 'ACTIVE',
             join_source = 'DIRECT',
             activated_at = now(),
             exit_at = NULL,
             updated_at = now()
           RETURNING *`,
          [communityId, userId],
        ),
      );

      await manager.query(
        `UPDATE community.communities SET member_count = member_count + 1 WHERE community_id = $1`,
        [communityId],
      );

      await this.events.membershipJoined(manager, { communityId, memberUserId: userId });
      return membership ?? {};
    });
  }

  /**
   * Review pending membership request (Owner/Moderator).
   */
  async reviewMembershipRequest(
    actorUserId: string,
    communityId: string,
    targetUserId: string,
    dto: ReviewMembershipRequestDto,
  ): Promise<Record<string, unknown>> {
    return this.withActor(actorUserId, async (manager) => {
      const staffRole = await this.getStaffRole(manager, communityId, actorUserId);
      if (!staffRole) {
        throw new ForbiddenException('Only community staff can review membership requests');
      }

      const membership = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `SELECT * FROM community.community_memberships
           WHERE community_id = $1 AND user_id = $2 AND status = 'PENDING_APPROVAL' LIMIT 1`,
          [communityId, targetUserId],
        ),
      );
      if (!membership) {
        throw new NotFoundException('Pending membership request not found');
      }

      if (dto.decision === 'APPROVE') {
        const updated = unwrapRow<Record<string, unknown>>(
          await manager.query(
            `UPDATE community.community_memberships
             SET status = 'ACTIVE',
                 approved_at = now(),
                 approved_by = $3,
                 activated_at = now(),
                 updated_at = now()
             WHERE community_id = $1 AND user_id = $2
             RETURNING *`,
            [communityId, targetUserId, actorUserId],
          ),
        );

        await manager.query(
          `UPDATE community.communities SET member_count = member_count + 1 WHERE community_id = $1`,
          [communityId],
        );

        await this.events.membershipApproved(manager, { communityId, memberUserId: targetUserId });
        return updated ?? {};
      } else {
        const updated = unwrapRow<Record<string, unknown>>(
          await manager.query(
            `UPDATE community.community_memberships
             SET status = 'REMOVED',
                 exit_at = now(),
                 updated_at = now()
             WHERE community_id = $1 AND user_id = $2
             RETURNING *`,
            [communityId, targetUserId],
          ),
        );

        await this.events.membershipRejected(manager, {
          communityId,
          memberUserId: targetUserId,
          reason: dto.reason,
        });
        return updated ?? {};
      }
    });
  }

  /**
   * Leave Community (Voluntary exit).
   */
  async leaveCommunity(
    userId: string,
    communityId: string,
  ): Promise<Record<string, unknown>> {
    return this.withActor(userId, async (manager) => {
      const membership = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `SELECT * FROM community.community_memberships
           WHERE community_id = $1 AND user_id = $2 AND status = 'ACTIVE' LIMIT 1`,
          [communityId, userId],
        ),
      );
      if (!membership) {
        throw new NotFoundException('Active membership not found');
      }

      if (membership.role === MembershipRole.OWNER) {
        throw new BadRequestException('Community owner cannot leave their community without transferring ownership');
      }

      const updated = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `UPDATE community.community_memberships
           SET status = 'LEFT', exit_at = now(), updated_at = now()
           WHERE community_id = $1 AND user_id = $2
           RETURNING *`,
          [communityId, userId],
        ),
      );

      await manager.query(
        `UPDATE community.communities SET member_count = GREATEST(0, member_count - 1) WHERE community_id = $1`,
        [communityId],
      );

      await this.events.membershipLeft(manager, { communityId, memberUserId: userId });
      return updated ?? {};
    });
  }

  /**
   * Remove or Ban member (Owner/Moderator).
   */
  async removeOrBanMember(
    actorUserId: string,
    communityId: string,
    targetUserId: string,
    action: 'REMOVE' | 'BAN',
    reason?: string,
  ): Promise<Record<string, unknown>> {
    return this.withActor(actorUserId, async (manager) => {
      const staffRole = await this.getStaffRole(manager, communityId, actorUserId);
      if (!staffRole) {
        throw new ForbiddenException('Only community staff can remove or ban members');
      }

      const target = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `SELECT * FROM community.community_memberships
           WHERE community_id = $1 AND user_id = $2 LIMIT 1`,
          [communityId, targetUserId],
        ),
      );
      if (!target) {
        throw new NotFoundException('Member not found');
      }

      if (target.role === MembershipRole.OWNER) {
        throw new ForbiddenException('Cannot remove or ban the community owner');
      }

      const newStatus = action === 'BAN' ? MembershipStatus.BANNED : MembershipStatus.REMOVED;
      const wasActive = target.status === MembershipStatus.ACTIVE;

      const updated = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `UPDATE community.community_memberships
           SET status = $3,
               restriction_reason = $4,
               exit_at = now(),
               updated_at = now()
           WHERE community_id = $1 AND user_id = $2
           RETURNING *`,
          [communityId, targetUserId, newStatus, reason ?? null],
        ),
      );

      if (wasActive) {
        await manager.query(
          `UPDATE community.communities SET member_count = GREATEST(0, member_count - 1) WHERE community_id = $1`,
          [communityId],
        );
      }

      if (action === 'BAN') {
        await this.events.membershipBanned(manager, {
          communityId,
          memberUserId: targetUserId,
          reason: reason ?? 'Banned by moderator',
        });
      } else {
        await this.events.membershipRemoved(manager, {
          communityId,
          memberUserId: targetUserId,
          reason,
        });
      }

      return updated ?? {};
    });
  }

  /**
   * Update Member Role (Owner only: promote/demote MODERATOR / MEMBER).
   */
  async updateMemberRole(
    actorUserId: string,
    communityId: string,
    targetUserId: string,
    dto: UpdateMemberRoleDto,
  ): Promise<Record<string, unknown>> {
    return this.withActor(actorUserId, async (manager) => {
      const community = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `SELECT provider_user_id FROM community.communities WHERE community_id = $1 LIMIT 1`,
          [communityId],
        ),
      );
      if (!community) {
        throw new NotFoundException('Community not found');
      }

      if (community.provider_user_id !== actorUserId) {
        throw new ForbiddenException('Only community owner can change member roles');
      }

      if (targetUserId === actorUserId) {
        throw new BadRequestException('Owner cannot change their own role');
      }

      const updated = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `UPDATE community.community_memberships
           SET role = $3, updated_at = now()
           WHERE community_id = $1 AND user_id = $2 AND status = 'ACTIVE'
           RETURNING *`,
          [communityId, targetUserId, dto.role],
        ),
      );
      if (!updated) {
        throw new NotFoundException('Active member not found');
      }

      return updated;
    });
  }

  /**
   * Create Invitation (Owner/Moderator).
   */
  async createInvitation(
    actorUserId: string,
    communityId: string,
    dto: CreateInvitationDto,
  ): Promise<Record<string, unknown>> {
    return this.withActor(actorUserId, async (manager) => {
      const staffRole = await this.getStaffRole(manager, communityId, actorUserId);
      if (!staffRole) {
        throw new ForbiddenException('Only community staff can create invitations');
      }

      const inviteCode = randomBytes(16).toString('hex');
      const expiresInDays = dto.expires_in_days ?? 7;
      const expiresAt = new Date(Date.now() + expiresInDays * 24 * 3600 * 1000);

      const invitation = unwrapRow<Record<string, unknown>>(
        await manager.query(
          `INSERT INTO community.community_invitations (
             community_id, inviter_user_id, invitee_user_id, invite_code, status, expires_at, created_at
           ) VALUES ($1, $2, $3, $4, 'PENDING', $5, now())
           RETURNING *`,
          [communityId, actorUserId, dto.invitee_user_id ?? null, inviteCode, expiresAt],
        ),
      );
      if (!invitation) {
        throw new BadRequestException('Failed to create invitation');
      }

      if (dto.invitee_user_id) {
        await this.events.invitationCreated(manager, {
          communityId,
          inviteeUserId: dto.invitee_user_id,
          inviteCode,
        });
      }

      return invitation;
    });
  }

  /**
   * Get Community Member List.
   * D26: Member lists are restricted to Owner and Moderators.
   */
  async listMembers(
    actorUserId: string,
    communityId: string,
    filters: { role?: string; status?: string; limit?: number; offset?: number },
    isAdmin = false,
  ): Promise<{ items: Record<string, unknown>[]; total: number }> {
    return this.withActor(actorUserId, async (manager) => {
      if (!isAdmin) {
        const staffRole = await this.getStaffRole(manager, communityId, actorUserId);
        if (!staffRole) {
          throw new ForbiddenException('Member lists are private to staff (D26)');
        }
      }

      const limit = Math.min(Math.max(filters.limit ?? 20, 1), 100);
      const offset = Math.max(filters.offset ?? 0, 0);

      const conditions: string[] = [`m.community_id = $1`];
      const params: unknown[] = [communityId];
      let pIdx = 2;

      if (filters.role) {
        conditions.push(`m.role = $${pIdx++}`);
        params.push(filters.role);
      }
      if (filters.status) {
        conditions.push(`m.status = $${pIdx++}`);
        params.push(filters.status);
      }

      const whereClause = conditions.join(' AND ');

      const countResult = await manager.query<Array<{ count: string }>>(
        `SELECT COUNT(*) as count FROM community.community_memberships m WHERE ${whereClause}`,
        params,
      );
      const total = parseInt(countResult[0]?.count ?? '0', 10);

      params.push(limit);
      const limitIdx = pIdx++;
      params.push(offset);
      const offsetIdx = pIdx++;

      const items = await manager.query<Record<string, unknown>[]>(
        `SELECT m.*, COALESCE(pat.first_name, d.first_name, '') as first_name, COALESCE(pat.last_name, d.last_name, '') as last_name, CASE WHEN d.doctor_id IS NOT NULL THEN 'Dr.' ELSE '' END as title
         FROM community.community_memberships m
         LEFT JOIN user_profiles.patients pat ON pat.user_id = m.user_id
         LEFT JOIN user_profiles.doctors d ON d.user_id = m.user_id
         WHERE ${whereClause}
         ORDER BY m.created_at DESC
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        params,
      );

      return { items, total };
    });
  }

  /**
   * Get User's Memberships (My Communities).
   */
  async getMyMemberships(
    userId: string,
  ): Promise<Record<string, unknown>[]> {
    return this.withActor(userId, async (manager) => {
      const items = await manager.query<Record<string, unknown>[]>(
        `SELECT m.membership_id, m.role, m.status as membership_status, m.activated_at,
                c.community_id, c.name, c.slug, c.description, c.category, c.status as community_status,
                c.avatar_key, c.cover_key, c.member_count, c.post_count,
                COALESCE(d.first_name, '') as provider_first_name, COALESCE(d.last_name, '') as provider_last_name, 'Dr.' as provider_title
         FROM community.community_memberships m
         JOIN community.communities c ON c.community_id = m.community_id
         LEFT JOIN user_profiles.doctors d ON d.user_id = c.provider_user_id
         WHERE m.user_id = $1 AND m.status = 'ACTIVE' AND c.status = 'ACTIVE'
         ORDER BY m.activated_at DESC`,
        [userId],
      );
      return items;
    });
  }
}
