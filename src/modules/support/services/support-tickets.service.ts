import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';

import { ChatConversation } from '../../../entities/communication/chat-conversation.entity';
import { AuditService } from '../../audit/services/audit.service';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import type {
  SupportDecision,
  SupportOperation,
} from './support-access-policy.service';
import { SupportAccessPolicyService } from './support-access-policy.service';

/**
 * OPS-041 — the single read/authorize path for support tickets. EVERY route
 * that touches a ticket by id goes through `authorizeTicket` — there is no
 * other production loader (guarded by the route-policy coverage test).
 *
 * Denial behavior:
 *   - every meaningful denial writes ONE `support.access_denied` audit row
 *     (actor, target, operation, stable reason — NO ticket content);
 *   - actors with no support-staff identity at all get 404 (no existence
 *     leak — a product customer cannot probe ticket ids);
 *   - support staff of another org get 403 SUPPORT_CROSS_ORG (they are
 *     allowed to know they lack access).
 */
@Injectable()
export class SupportTicketsService {
  constructor(
    @InjectRepository(ChatConversation)
    private readonly tickets: Repository<ChatConversation>,
    private readonly policy: SupportAccessPolicyService,
    private readonly audit: AuditService,
  ) {}

  async authorizeTicket(
    actor: AuthenticatedUser,
    ticketId: string,
    operation: SupportOperation,
  ): Promise<{ ticket: ChatConversation; decision: SupportDecision }> {
    const ticket = await this.tickets.findOne({
      where: { conversation_id: ticketId, deleted_at: IsNull() },
    });
    if (!ticket) {
      throw new NotFoundException('Support ticket not found');
    }

    const decision = await this.policy.decide(actor, ticket, operation);
    if (!decision.allowed) {
      await this.audit.log({
        entityType: 'support.ticket',
        entityId: ticket.conversation_id,
        action: 'support.access_denied',
        userId: actor.user_id,
        result: 'denied',
        payload: {
          operation,
          reason: decision.reason ?? 'SUPPORT_FORBIDDEN',
          // organization context deliberately omitted on cross-org denials —
          // the ticket's org id must not leak to a foreign actor.
        },
      });

      if (decision.reason === 'SUPPORT_CROSS_ORG' && !decision.staff) {
        throw new NotFoundException('Support ticket not found');
      }
      throw new ForbiddenException({
        error_code: decision.reason ?? 'SUPPORT_FORBIDDEN',
        message: 'You do not have access to this support ticket',
      });
    }

    return { ticket, decision };
  }

  /** OPS-041 minimal detail projection (full detail arrives with OPS-043). */
  async getTicketDetail(actor: AuthenticatedUser, ticketId: string) {
    const { ticket, decision } = await this.authorizeTicket(
      actor,
      ticketId,
      'read',
    );
    return {
      conversation_id: ticket.conversation_id,
      subject: ticket.subject,
      status: ticket.status,
      priority: ticket.priority,
      category_id: ticket.category_id,
      assignee_id: ticket.assignee_id,
      escalated: ticket.escalated,
      created_at: ticket.created_at,
      updated_at: ticket.updated_at,
      viewer: { scope: decision.customerScope ? 'customer' : 'staff' },
    };
  }
}
