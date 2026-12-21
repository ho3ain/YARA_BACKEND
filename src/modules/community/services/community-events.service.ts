import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { randomUUID } from 'crypto';
import { CaseOutboxService } from '../../service-case/services/outbox.service';
import { COMMUNITY_EVENTS } from '../constants/community.constants';

@Injectable()
export class CommunityEventsService {
  constructor(private readonly outbox: CaseOutboxService) {}

  private async emit(
    manager: EntityManager,
    input: {
      eventType: string;
      communityId: string;
      recipientUserId: string;
      payload?: Record<string, unknown>;
      correlationId?: string | null;
    },
  ): Promise<void> {
    const dedupeKey = `${input.eventType}:${input.communityId}:${input.recipientUserId}:${randomUUID()}`;
    await manager.query(
      `INSERT INTO notification.notifications (
         user_id, channel, status, priority, type,
         custom_subject, custom_body, metadata, idempotency_key
       ) VALUES ($1, 'in_app', 'pending', 'MEDIUM', 'SYSTEM', $2, $3, $4::jsonb, $5)
       ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING`,
      [
        input.recipientUserId,
        `Community: ${input.eventType}`,
        JSON.stringify(input.payload ?? {}),
        JSON.stringify({
          event_type: input.eventType,
          community_id: input.communityId,
          correlation_id: input.correlationId ?? null,
          payload: input.payload ?? {},
        }),
        dedupeKey,
      ],
    );
  }

  // ── Community Lifecycle Events ─────────────────────────────────────
  async communityCreated(
    manager: EntityManager,
    input: { communityId: string; providerUserId: string; name: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: COMMUNITY_EVENTS.COMMUNITY_CREATED,
      communityId: input.communityId,
      recipientUserId: input.providerUserId,
      payload: { name: input.name },
    });
  }

  async communitySubmittedForReview(
    manager: EntityManager,
    input: { communityId: string; providerUserId: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: COMMUNITY_EVENTS.COMMUNITY_SUBMITTED_FOR_REVIEW,
      communityId: input.communityId,
      recipientUserId: input.providerUserId,
    });
  }

  async communityApproved(
    manager: EntityManager,
    input: { communityId: string; providerUserId: string; approvedBy: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: COMMUNITY_EVENTS.COMMUNITY_APPROVED,
      communityId: input.communityId,
      recipientUserId: input.providerUserId,
      payload: { approved_by: input.approvedBy },
    });
  }

  async communityRejected(
    manager: EntityManager,
    input: { communityId: string; providerUserId: string; reason?: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: COMMUNITY_EVENTS.COMMUNITY_REJECTED,
      communityId: input.communityId,
      recipientUserId: input.providerUserId,
      payload: { reason: input.reason },
    });
  }

  async communityActivated(
    manager: EntityManager,
    input: { communityId: string; providerUserId: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: COMMUNITY_EVENTS.COMMUNITY_ACTIVATED,
      communityId: input.communityId,
      recipientUserId: input.providerUserId,
    });
  }

  async communityPaused(
    manager: EntityManager,
    input: { communityId: string; providerUserId: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: COMMUNITY_EVENTS.COMMUNITY_PAUSED,
      communityId: input.communityId,
      recipientUserId: input.providerUserId,
    });
  }

  async communitySuspended(
    manager: EntityManager,
    input: { communityId: string; providerUserId: string; reason: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: COMMUNITY_EVENTS.COMMUNITY_SUSPENDED,
      communityId: input.communityId,
      recipientUserId: input.providerUserId,
      payload: { reason: input.reason },
    });
  }

  async communityRestored(
    manager: EntityManager,
    input: { communityId: string; providerUserId: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: COMMUNITY_EVENTS.COMMUNITY_RESTORED,
      communityId: input.communityId,
      recipientUserId: input.providerUserId,
    });
  }

  async communityArchived(
    manager: EntityManager,
    input: { communityId: string; providerUserId: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: COMMUNITY_EVENTS.COMMUNITY_ARCHIVED,
      communityId: input.communityId,
      recipientUserId: input.providerUserId,
    });
  }

  // ── Membership Events ──────────────────────────────────────────────
  async membershipRequested(
    manager: EntityManager,
    input: { communityId: string; ownerUserId: string; requesterUserId: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: COMMUNITY_EVENTS.MEMBERSHIP_REQUESTED,
      communityId: input.communityId,
      recipientUserId: input.ownerUserId,
      payload: { requester_user_id: input.requesterUserId },
    });
  }

  async membershipApproved(
    manager: EntityManager,
    input: { communityId: string; memberUserId: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: COMMUNITY_EVENTS.MEMBERSHIP_APPROVED,
      communityId: input.communityId,
      recipientUserId: input.memberUserId,
    });
  }

  async membershipRejected(
    manager: EntityManager,
    input: { communityId: string; memberUserId: string; reason?: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: COMMUNITY_EVENTS.MEMBERSHIP_REJECTED,
      communityId: input.communityId,
      recipientUserId: input.memberUserId,
      payload: { reason: input.reason },
    });
  }

  async membershipJoined(
    manager: EntityManager,
    input: { communityId: string; memberUserId: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: COMMUNITY_EVENTS.MEMBERSHIP_JOINED,
      communityId: input.communityId,
      recipientUserId: input.memberUserId,
    });
  }

  async membershipLeft(
    manager: EntityManager,
    input: { communityId: string; memberUserId: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: COMMUNITY_EVENTS.MEMBERSHIP_LEFT,
      communityId: input.communityId,
      recipientUserId: input.memberUserId,
    });
  }

  async membershipRemoved(
    manager: EntityManager,
    input: { communityId: string; memberUserId: string; reason?: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: COMMUNITY_EVENTS.MEMBERSHIP_REMOVED,
      communityId: input.communityId,
      recipientUserId: input.memberUserId,
      payload: { reason: input.reason },
    });
  }

  async membershipBanned(
    manager: EntityManager,
    input: { communityId: string; memberUserId: string; reason: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: COMMUNITY_EVENTS.MEMBERSHIP_BANNED,
      communityId: input.communityId,
      recipientUserId: input.memberUserId,
      payload: { reason: input.reason },
    });
  }

  // ── Invitation Events ──────────────────────────────────────────────
  async invitationCreated(
    manager: EntityManager,
    input: { communityId: string; inviteeUserId: string; inviteCode: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: COMMUNITY_EVENTS.INVITATION_CREATED,
      communityId: input.communityId,
      recipientUserId: input.inviteeUserId,
      payload: { invite_code: input.inviteCode },
    });
  }

  // ── Follow Events ──────────────────────────────────────────────────
  async followCreated(
    manager: EntityManager,
    input: { providerUserId: string; followerUserId: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: COMMUNITY_EVENTS.FOLLOW_CREATED,
      communityId: input.providerUserId,
      recipientUserId: input.providerUserId,
      payload: { follower_user_id: input.followerUserId },
    });
  }

  // ── Content Events ─────────────────────────────────────────────────
  async postPublished(
    manager: EntityManager,
    input: { communityId: string; postId: string; authorUserId: string; postType: string; title?: string | null },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: COMMUNITY_EVENTS.POST_PUBLISHED,
      communityId: input.communityId,
      recipientUserId: input.authorUserId,
      payload: { post_id: input.postId, post_type: input.postType, title: input.title },
    });
  }

  async postPendingApproval(
    manager: EntityManager,
    input: { communityId?: string; postId: string; authorUserId: string; postType: string; title?: string | null },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: 'COMMUNITY_POST_PENDING_APPROVAL',
      communityId: input.communityId ?? input.postId,
      recipientUserId: input.authorUserId,
      payload: { post_id: input.postId, post_type: input.postType, title: input.title },
    });
  }

  async commentCreated(
    manager: EntityManager,
    input: { communityId: string; postId: string; commentId: string; recipientUserId: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: COMMUNITY_EVENTS.COMMENT_CREATED,
      communityId: input.communityId,
      recipientUserId: input.recipientUserId,
      payload: { post_id: input.postId, comment_id: input.commentId },
    });
  }

  // ── Moderation Events ──────────────────────────────────────────────
  async reportSubmitted(
    manager: EntityManager,
    input: { communityId: string; reportId: string; targetType: string; targetId: string; recipientUserId: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: COMMUNITY_EVENTS.REPORT_SUBMITTED,
      communityId: input.communityId,
      recipientUserId: input.recipientUserId,
      payload: { report_id: input.reportId, target_type: input.targetType, target_id: input.targetId },
    });
  }

  async moderationActionTaken(
    manager: EntityManager,
    input: { communityId: string; actionId: string; targetUserId: string; actionType: string; reason: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: COMMUNITY_EVENTS.MODERATION_ACTION_TAKEN,
      communityId: input.communityId,
      recipientUserId: input.targetUserId,
      payload: { action_id: input.actionId, action_type: input.actionType, reason: input.reason },
    });
  }

  async appealSubmitted(
    manager: EntityManager,
    input: { communityId: string; appealId: string; appellantUserId: string },
  ): Promise<void> {
    await this.emit(manager, {
      eventType: COMMUNITY_EVENTS.MODERATION_APPEAL_SUBMITTED,
      communityId: input.communityId,
      recipientUserId: input.appellantUserId,
      payload: { appeal_id: input.appealId },
    });
  }
}
