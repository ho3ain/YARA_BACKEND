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
import { DoctorConversationPolicy } from '../../doctor/services/doctorConversationPolicy.service';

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
    private readonly doctorPolicy: DoctorConversationPolicy,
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

    // OPS-082 — doctor_patient threads NEVER enter the support decide():
    // the doctor conversation policy is the gate (support staff receive the
    // identical 404 as an unknown ticket — non-disclosure).
    if (ticket.type === 'doctor_patient') {
      return this.doctorPolicy.enforce(actor, ticket, operation);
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
}
