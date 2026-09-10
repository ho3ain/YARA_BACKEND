import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, IsNull, Repository } from 'typeorm';

import {
  ChatConversation,
  type SupportTicketStatus,
} from '../../../entities/communication/chat-conversation.entity';
import { SupportTicketEvent } from '../../../entities/communication/support-taxonomy.entity';
import { AuditService } from '../../audit/services/audit.service';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import {
  TICKET_CHANGED_CODE,
  TicketStateMachineService,
  type LifecyclePatch,
} from './ticket-state-machine.service';
import { SupportAccessPolicyService } from './support-access-policy.service';
import { SupportNotificationService } from './support-notification.service';

/**
 * OPS-042 — the ONLY production path that mutates ticket status. Every
 * transition is:
 *   1. authorized (SupportAccessPolicy: support.ticket.status / escalate +
 *      supervisor role for escalate|reopen),
 *   2. validated (explicit transition graph; resolve requires a written
 *      summary; reopen only RESOLVED/CLOSED within the 7-day window),
 *   3. ATOMIC (UPDATE ... WHERE status = :expected inside the transaction,
 *      row-locked read — 0 affected ⇒ 409 TICKET_CHANGED),
 *   4. TRANSACTIONALLY AUDITED: the audit row AND the domain-history row
 *      commit in the SAME transaction as the mutation — all-or-nothing
 *      (the content-era post-commit audit pattern is explicitly NOT copied).
 */
@Injectable()
export class SupportLifecycleService {
  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    @InjectRepository(ChatConversation)
    private readonly tickets: Repository<ChatConversation>,
    private readonly stateMachine: TicketStateMachineService,
    private readonly policy: SupportAccessPolicyService,
    private readonly audit: AuditService,
    private readonly notifications: SupportNotificationService,
  ) {}

  async transition(
    actor: AuthenticatedUser,
    ticketId: string,
    target: SupportTicketStatus,
    options: { resolution_summary?: string; escalated?: boolean } = {},
  ): Promise<ChatConversation> {
    const ticket = await this.tickets.findOne({
      where: { conversation_id: ticketId, deleted_at: IsNull() },
    });
    if (!ticket) {
      throw new NotFoundException('Support ticket not found');
    }

    const isReopen =
      this.stateMachine.isReopenSource(ticket.status) && target === 'OPEN';
    const isEscalation = options.escalated === true;
    const operation = isReopen
      ? 'reopen'
      : isEscalation
        ? 'escalate'
        : 'status';

    const decision = await this.policy.decide(actor, ticket, operation);
    if (!decision.allowed) {
      await this.audit.log({
        entityType: 'support.ticket',
        entityId: ticket.conversation_id,
        action: 'support.access_denied',
        userId: actor.user_id,
        result: 'denied',
        payload: { operation, reason: decision.reason ?? 'SUPPORT_FORBIDDEN' },
      });
      if (decision.reason === 'SUPPORT_CROSS_ORG' && !decision.staff) {
        throw new NotFoundException('Support ticket not found');
      }
      throw new ForbiddenException({
        error_code: decision.reason ?? 'SUPPORT_FORBIDDEN',
        message: 'You cannot change this ticket status',
      });
    }

    if (target === 'RESOLVED') {
      this.stateMachine.assertResolutionSummary(options.resolution_summary);
    }
    if (isReopen) {
      this.stateMachine.assertReopenWindow(ticket);
    }
    // Same-status request = stale client state UNLESS it carries an
    // escalation flag (escalation is not a status move).
    if (ticket.status === target && !isEscalation) {
      throw new ConflictException({
        error_code: TICKET_CHANGED_CODE,
        message: 'The ticket already is in that status — reload and retry',
      });
    }
    if (ticket.status !== target) {
      this.stateMachine.assertTransition(ticket.status, target);
    }

    const now = new Date();
    const result = await this.dataSource.transaction(async (em) => {
      // Re-read under a row lock INSIDE the transaction so a concurrent
      // transition cannot slip between validation and the write.
      const locked = await em
        .getRepository(ChatConversation)
        .createQueryBuilder('t')
        .setLock('pessimistic_write')
        .where('t.conversation_id = :id AND t.deleted_at IS NULL', {
          id: ticketId,
        })
        .getOne();
      if (!locked) {
        throw new NotFoundException('Support ticket not found');
      }

      // Re-validate against the LOCKED row (the earlier read may be stale).
      const lockedIsReopen =
        this.stateMachine.isReopenSource(locked.status) && target === 'OPEN';
      if (locked.status === target && !isEscalation) {
        // The winner of the race already moved the ticket → the loser's
        // expectation is stale, whatever the payload said. (Same-status +
        // escalate is NOT a race: escalation is a flag, not a status move.)
        throw new ConflictException({
          error_code: TICKET_CHANGED_CODE,
          message: 'The ticket was modified concurrently — reload and retry',
        });
      }
      if (locked.status !== target) {
        this.stateMachine.assertTransition(locked.status, target);
      }
      if (target === 'RESOLVED') {
        this.stateMachine.assertResolutionSummary(options.resolution_summary);
      }
      if (lockedIsReopen) {
        this.stateMachine.assertReopenWindow(locked, now);
      }

      const patch: LifecyclePatch = { status: target };
      if (isEscalation) {
        patch.escalated = true;
      }
      // An escalation-only move keeps the current status in the WHERE guard.
      const expectedStatus = locked.status;
      void patch;
      if (target === 'RESOLVED') {
        patch.resolved_at = now;
        patch.resolution_summary = options.resolution_summary!.trim();
        patch.closed_at = null;
      }
      if (target === 'CLOSED') {
        patch.closed_at = now;
        if (locked.status === 'RESOLVED' && locked.resolution_summary) {
          patch.resolution_summary = locked.resolution_summary;
        }
      }
      if (lockedIsReopen) {
        patch.resolved_at = null;
        patch.closed_at = null;
        patch.escalated = false;
      }

      const affected = await this.stateMachine.applyTransition(
        em,
        ticketId,
        expectedStatus,
        patch,
      );
      if (affected === 0) {
        // A concurrent writer moved the ticket between lock acquisition and
        // update — treat as conflict (defensive: the row lock should make
        // this unreachable, but the invariant is enforced, not assumed).
        throw new ConflictException({
          error_code: TICKET_CHANGED_CODE,
          message: 'The ticket was modified concurrently — reload and retry',
        });
      }

      const after = {
        status: target,
        escalated:
          patch.escalated ?? (lockedIsReopen ? false : locked.escalated),
      };
      const before = { status: locked.status, escalated: locked.escalated };

      // Domain history (support_ticket_events) — NOT the audit replacement.
      await em.insert(SupportTicketEvent, {
        ticket_id: ticketId,
        actor_id: actor.user_id,
        action: lockedIsReopen
          ? 'ticket.reopened'
          : isEscalation
            ? 'ticket.escalated'
            : 'ticket.status_changed',
        before,
        after,
      });

      // Security/compliance audit — SAME transaction, all-or-nothing.
      await this.audit.log({
        entityType: 'support.ticket',
        entityId: ticketId,
        action: 'support.ticket.status_changed',
        userId: actor.user_id,
        result: 'allowed',
        organizationId: locked.organization_id ?? undefined,
        payload: { before, after },
        entityManager: em,
      });

      const projected = {
        ...locked,
        status: target,
        escalated: after.escalated,
        resolved_at:
          'resolved_at' in patch ? patch.resolved_at : locked.resolved_at,
        closed_at: 'closed_at' in patch ? patch.closed_at : locked.closed_at,
        resolution_summary:
          'resolution_summary' in patch
            ? patch.resolution_summary
            : locked.resolution_summary,
        updated_at: now,
      };
      return projected as ChatConversation;
    });

    // Post-commit fan-out (OPS-044): notifications witness committed facts —
    // the transaction itself stays mutation + domain-history + audit only.
    if (target === 'RESOLVED') {
      await this.notifications.notify('ticket.resolved', result, actor);
    } else if (isReopen || target === 'OPEN') {
      await this.notifications.notify('ticket.reopened', result, actor);
    }
    if (isEscalation) {
      await this.notifications.notify('ticket.escalated', result, actor);
    }
    return result;
  }
}
