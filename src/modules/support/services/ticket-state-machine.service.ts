import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';

import {
  SUPPORT_REOPEN_SOURCES,
  SUPPORT_TICKET_STATUSES,
  SUPPORT_TICKET_TRANSITIONS,
  ChatConversation,
  type SupportTicketStatus,
} from '../../../entities/communication/chat-conversation.entity';

/** OPS-004 decision #3 — reopen RESOLVED/CLOSED within 7 days, else new ticket. */
export const SUPPORT_REOPEN_WINDOW_DAYS = 7;

/**
 * Pure reopen-window predicate (OPS-043): shared by assertReopenWindow (the
 * enforced gate) and SupportAccessPolicyService.allowedActions (the honest
 * capability projection) so the two can never drift.
 */
export function isWithinReopenWindow(
  ticket: Pick<
    ChatConversation,
    'status' | 'resolved_at' | 'closed_at' | 'updated_at' | 'created_at'
  >,
  now = new Date(),
): boolean {
  if (!isReopenSourceStatus(ticket.status)) {
    return false;
  }
  const reference =
    ticket.resolved_at ??
    ticket.closed_at ??
    ticket.updated_at ??
    ticket.created_at;
  if (!reference) {
    return true;
  }
  const ageDays = (now.getTime() - new Date(reference).getTime()) / 86_400_000;
  return ageDays <= SUPPORT_REOPEN_WINDOW_DAYS;
}

function isReopenSourceStatus(status: SupportTicketStatus): boolean {
  return (SUPPORT_REOPEN_SOURCES as readonly string[]).includes(status);
}

export const TICKET_CHANGED_CODE = 'TICKET_CHANGED';
export const INVALID_TICKET_TRANSITION_CODE = 'INVALID_TICKET_TRANSITION';
export const TICKET_REOPEN_WINDOW_EXPIRED_CODE = 'TICKET_REOPEN_WINDOW_EXPIRED';
export const RESOLUTION_SUMMARY_REQUIRED_CODE = 'RESOLUTION_SUMMARY_REQUIRED';

/** Additive status-mutation payload (always paired with the expected status). */
export interface LifecyclePatch {
  status?: SupportTicketStatus;
  escalated?: boolean;
  resolved_at?: Date | null;
  closed_at?: Date | null;
  first_response_at?: Date | null;
  resolution_summary?: string | null;
}

/**
 * OPS-042 — the ONLY sanctioned ticket-lifecycle decision point (structural
 * reference: PrescriptionStateMachineService / PRE-004 — never copied
 * blindly: Support has an explicit, window-gated REOPEN from RESOLVED/CLOSED
 * where prescriptions have hard-terminal states).
 *
 * assertTransition is NON-MUTATING: the caller persists via the atomic
 * `UPDATE ... WHERE conversation_id = :id AND status = :expected` pattern —
 * 0 affected rows means a concurrent writer moved the ticket → 409
 * TICKET_CHANGED (never a silent overwrite).
 */
@Injectable()
export class TicketStateMachineService {
  constructor(
    @InjectRepository(ChatConversation)
    private readonly tickets: Repository<ChatConversation>,
  ) {}

  isReopenSource(status: SupportTicketStatus): boolean {
    return isReopenSourceStatus(status);
  }

  validNextStatuses(from: SupportTicketStatus): readonly SupportTicketStatus[] {
    return SUPPORT_TICKET_TRANSITIONS[from] ?? [];
  }

  assertTransition(from: SupportTicketStatus, to: SupportTicketStatus): void {
    if (from === to) {
      throw new BadRequestException({
        error_code: INVALID_TICKET_TRANSITION_CODE,
        message: `Ticket is already ${from}`,
      });
    }
    const allowed = this.validNextStatuses(from);
    if (!allowed.includes(to)) {
      throw new BadRequestException({
        error_code: INVALID_TICKET_TRANSITION_CODE,
        message: `Illegal ticket transition ${from} -> ${to}. Allowed: ${allowed.join(', ') || '(none)'}`,
      });
    }
  }

  /**
   * Reopen window: only RESOLVED/CLOSED reopen, within the configured
   * window measured from resolved_at ?? closed_at ?? updated_at.
   */
  assertReopenWindow(ticket: ChatConversation, now = new Date()): void {
    if (!this.isReopenSource(ticket.status)) {
      throw new BadRequestException({
        error_code: INVALID_TICKET_TRANSITION_CODE,
        message: `Reopen is only allowed from ${SUPPORT_REOPEN_SOURCES.join('/')}`,
      });
    }
    if (!isWithinReopenWindow(ticket, now)) {
      throw new BadRequestException({
        error_code: TICKET_REOPEN_WINDOW_EXPIRED_CODE,
        message: `Reopen window (${SUPPORT_REOPEN_WINDOW_DAYS} days) has expired — please open a new ticket`,
      });
    }
  }

  /** resolve() REQUIRES a non-empty written summary. */
  assertResolutionSummary(summary: string | undefined | null): void {
    if (!summary || !summary.trim()) {
      throw new BadRequestException({
        error_code: RESOLUTION_SUMMARY_REQUIRED_CODE,
        message: 'A resolution summary is required to resolve a ticket',
      });
    }
  }

  /**
   * The atomic status mutation. Runs INSIDE the caller's transaction
   * (entityManager) with the expected-status WHERE clause — 0 affected rows
   * ⇒ concurrent change ⇒ caller raises 409 TICKET_CHANGED.
   */
  async applyTransition(
    entityManager: import('typeorm').EntityManager,
    ticketId: string,
    expectedCurrentStatus: SupportTicketStatus,
    patch: {
      status?: SupportTicketStatus;
      escalated?: boolean;
      resolved_at?: Date | null;
      closed_at?: Date | null;
      first_response_at?: Date | null;
      resolution_summary?: string | null;
    },
  ): Promise<number> {
    const result = await entityManager
      .createQueryBuilder()
      .update(ChatConversation)
      .set({ ...patch, updated_at: () => 'now()' })
      .where(
        'conversation_id = :id AND status = :expected AND deleted_at IS NULL',
        {
          id: ticketId,
          expected: expectedCurrentStatus,
        },
      )
      .execute();
    return result.affected ?? 0;
  }

  /** Every defined status appears in the transition map (foundation probe). */
  allStatusesCovered(): boolean {
    return SUPPORT_TICKET_STATUSES.every((s) =>
      Array.isArray(SUPPORT_TICKET_TRANSITIONS[s]),
    );
  }

  /** Loader that respects soft delete (single production path). */
  findLiveTicket(ticketId: string): Promise<ChatConversation | null> {
    return this.tickets.findOne({
      where: { conversation_id: ticketId, deleted_at: IsNull() },
    });
  }
}
