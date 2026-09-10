import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { OrganizationMember } from '../../../entities/organization/organization-member.entity';
import { User } from '../../../entities/auth/user.entity';
import { ChatConversation } from '../../../entities/communication/chat-conversation.entity';
import { NotificationTemplate } from '../../../entities/notification/notification-template.entity';
import {
  NotificationPriority,
  NotificationType,
} from '../../../entities/notification/notification.entity';
import { NotificationCreatorService } from '../../notification/services/notificationCreator.service';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

/**
 * OPS-044 — Support notification events (the SIX locked events; no more).
 *
 * Recipient policy derives ONLY from the existing organization/membership
 * model (the same gates SupportAccessPolicy uses for staff scope:
 * organization_member active + ended_at IS NULL + account status active).
 * Recipient ids are NEVER accepted from the client, and every recipient is
 * a member of the TICKET's organization — cross-org recipients are
 * structurally impossible because the member query is org-scoped.
 *
 * Deduplication: canonical, DB-backed. The idempotency_key
 * `support:<event>:<ticket_id>:<recipient_id>` is stable per logical event,
 * skipped by the creator on replay AND backed by
 * UQ_notification_idempotency_key (partial unique) against concurrent
 * double-inserts. No in-memory ad-hoc dedupe exists here.
 *
 * Delivery truthfulness: templates declare `in_app` ONLY. The email/push/
 * sms providers in this codebase are stubs that report fake ACCEPTED
 * results — SUPPORT never routes through them, so no fake delivery state is
 * ever persisted.
 *
 * Notification failures NEVER fail the mutation that caused them
 * (best-effort, logged) — the support mutation + audit remain
 * all-or-nothing per OPS-042.
 */
export type SupportNotificationEvent =
  | 'ticket.created'
  | 'ticket.assigned'
  | 'customer_reply'
  | 'ticket.escalated'
  | 'ticket.resolved'
  | 'ticket.reopened';

const STAFF_ROLES = ['agent', 'supervisor', 'admin'] as const;
const SUPERVISOR_ROLES = ['supervisor', 'admin'] as const;

const TEMPLATE_BY_EVENT: Record<SupportNotificationEvent, string> = {
  'ticket.created': 'support.ticket.created',
  'ticket.assigned': 'support.ticket.assigned',
  customer_reply: 'support.customer_reply',
  'ticket.escalated': 'support.ticket.escalated',
  'ticket.resolved': 'support.ticket.resolved',
  'ticket.reopened': 'support.ticket.reopened',
};

const PRIORITY_BY_EVENT: Record<
  SupportNotificationEvent,
  NotificationPriority
> = {
  'ticket.created': NotificationPriority.MEDIUM,
  'ticket.assigned': NotificationPriority.MEDIUM,
  customer_reply: NotificationPriority.MEDIUM,
  'ticket.escalated': NotificationPriority.HIGH,
  'ticket.resolved': NotificationPriority.MEDIUM,
  'ticket.reopened': NotificationPriority.MEDIUM,
};

@Injectable()
export class SupportNotificationService {
  private readonly logger = new Logger(SupportNotificationService.name);

  constructor(
    @InjectRepository(OrganizationMember)
    private readonly members: Repository<OrganizationMember>,
    @InjectRepository(User)
    private readonly users: Repository<User>,
    @InjectRepository(NotificationTemplate)
    private readonly templates: Repository<NotificationTemplate>,
    private readonly creator: NotificationCreatorService,
  ) {}

  /**
   * Active (non-suspended, non-ended) members of ONE organization with the
   * given org roles and a live account — the exact staff-scope gates of the
   * support policy. Returns recipient user ids (actor excluded by caller).
   */
  private async eligibleMembers(
    organizationId: string | null,
    roles: readonly string[],
  ): Promise<string[]> {
    if (!organizationId) return [];
    const rows = await this.members
      .createQueryBuilder('m')
      .innerJoin(User, 'u', 'u.user_id = m.user_id')
      .where('m.organization_id = :org', { org: organizationId })
      .andWhere('m.status = :status', { status: 'active' })
      .andWhere('m.ended_at IS NULL')
      .andWhere('m.role_in_org IN (:...roles)', { roles: [...roles] })
      .andWhere('u.status = :live', { live: 'active' })
      .select('m.user_id', 'user_id')
      .getRawMany<{ user_id: string }>();
    return rows.map((r) => r.user_id);
  }

  /** Live account check (a deleted/suspended recipient is never notified). */
  private async isLiveUser(userId: string | null): Promise<boolean> {
    if (!userId) return false;
    const account = await this.users.findOne({
      where: { user_id: userId },
      select: ['user_id', 'status'],
    });
    return Boolean(account && account.status === 'active');
  }

  /**
   * Recipients for one event — resolved from the ticket + membership model
   * ONLY. The actor who CAUSED the event is never a recipient.
   */
  async resolveRecipients(
    event: SupportNotificationEvent,
    ticket: ChatConversation,
    excludeUserId?: string,
  ): Promise<string[]> {
    let candidates: string[] = [];
    switch (event) {
      case 'ticket.created':
      case 'ticket.reopened':
        // The support team of the ticket's organization (reopened prefers
        // the current assignee when still live — the actual owner).
        if (
          event === 'ticket.reopened' &&
          (await this.isLiveUser(ticket.assignee_id))
        ) {
          candidates = [ticket.assignee_id as string];
          break;
        }
        candidates = await this.eligibleMembers(
          ticket.organization_id,
          STAFF_ROLES,
        );
        break;
      case 'ticket.assigned':
        // Exactly the assigned agent.
        if (await this.isLiveUser(ticket.assignee_id)) {
          candidates = [ticket.assignee_id as string];
        }
        break;
      case 'customer_reply':
        // The CURRENT assignee only; an unassigned ticket notifies nobody
        // (no invented broadcast).
        if (await this.isLiveUser(ticket.assignee_id)) {
          candidates = [ticket.assignee_id as string];
        }
        break;
      case 'ticket.escalated':
        // Eligible supervisors of the ticket's organization.
        candidates = await this.eligibleMembers(
          ticket.organization_id,
          SUPERVISOR_ROLES,
        );
        break;
      case 'ticket.resolved':
        // The actual ticket customer.
        if (await this.isLiveUser(ticket.opened_by)) {
          candidates = [ticket.opened_by as string];
        }
        break;
    }
    return candidates.filter((id) => id && id !== excludeUserId);
  }

  /**
   * Emit one event. Returns the number of notification rows actually
   * created (0 = deduped / no eligible recipient). Best-effort by design.
   */
  async notify(
    event: SupportNotificationEvent,
    ticket: ChatConversation,
    actor?: Pick<AuthenticatedUser, 'user_id'>,
  ): Promise<number> {
    try {
      const template = await this.templates.findOne({
        where: { name: TEMPLATE_BY_EVENT[event] },
      });
      if (!template) {
        // The catalog migration seeds all six — a missing template is a
        // deployment error, reported honestly instead of silently skipped.
        this.logger.warn(
          `support notification template missing: ${TEMPLATE_BY_EVENT[event]}`,
        );
        return 0;
      }

      const recipients = await this.resolveRecipients(
        event,
        ticket,
        actor?.user_id,
      );
      let created = 0;
      for (const userId of recipients) {
        const rows = await this.creator.create({
          user_id: userId,
          template_id: template.template_id,
          // custom subject/body come from the template (catalog), with the
          // ticket subject interpolated into the body — no health data.
          custom_subject: template.subject,
          custom_body: template.body_template.replace(
            /\{\{subject\}\}/g,
            ticket.subject ?? '',
          ),
          type: NotificationType.SUPPORT,
          priority: PRIORITY_BY_EVENT[event],
          metadata: {
            ticket_id: ticket.conversation_id,
            event,
          },
          idempotency_key: `support:${event}:${ticket.conversation_id}:${userId}`,
        });
        created += rows.length;
      }
      return created;
    } catch (error) {
      this.logger.error(
        `support notification failed (${event}, ticket ${ticket.conversation_id}): ${String(error)}`,
      );
      return 0;
    }
  }

  /** Test/ops visibility: dedupe key for one logical event + recipient. */
  dedupeKeyFor(
    event: SupportNotificationEvent,
    ticketId: string,
    userId: string,
  ): string {
    return `support:${event}:${ticketId}:${userId}`;
  }
}
