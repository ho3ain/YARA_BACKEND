import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull } from 'typeorm';

import { PermissionsService } from '../../auth/services/permissions.service';

import { isWithinReopenWindow } from './ticket-state-machine.service';

import { OrganizationMember } from '../../../entities/organization/organization-member.entity';
import { Organization } from '../../../entities/organization/organization.entity';
import { User } from '../../../entities/auth/user.entity';
import { ChatConversation } from '../../../entities/communication/chat-conversation.entity';
import { ConversationParticipant } from '../../../entities/communication/conversation-participant.entity';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

/**
 * OPS-041 — the ONE centralized Support authorization decision point.
 *
 * SUPPORT IS NOT "ACCESS TO ALL USERS". Every decision derives from:
 *   authenticated actor + account state + organization membership
 *   (active, not ended) + ticket organization + participant/assignment
 *   relationship + ticket state + requested operation + permission grants.
 *
 * The route-level @Permissions gate stays; this policy adds the RELATIONSHIP
 * layer (organization isolation, customer ownership, supervisor semantics)
 * and re-verifies the permission fail-closed. Nothing may bypass it.
 *
 * Denial reason codes (only codes this policy actually emits):
 *   SUPPORT_PERMISSION_DENIED — actor lacks the operation permission or the
 *                               account is suspended
 *   SUPPORT_CROSS_ORG         — actor holds no ACTIVE membership in the
 *                               ticket's organization (covers foreign orgs,
 *                               removed and suspended members — deliberately
 *                               indistinguishable to prevent state probing)
 *   SUPPORT_FORBIDDEN         — authenticated but this operation is not
 *                               theirs (e.g. customer attempting staff ops)
 *   SUPPORT_TICKET_CLOSED     — operation rejected by ticket state
 */
export type SupportDenyReason =
  | 'SUPPORT_PERMISSION_DENIED'
  | 'SUPPORT_CROSS_ORG'
  | 'SUPPORT_FORBIDDEN'
  | 'SUPPORT_TICKET_CLOSED';

export interface SupportDecision {
  allowed: boolean;
  reason?: SupportDenyReason;
  /** True when the actor is the CUSTOMER of the ticket (projection differs). */
  customerScope: boolean;
  /**
   * True when the actor holds ANY active support-team membership. Drives the
   * 403-vs-404 existence-hiding rule for foreign actors (customers of the
   * product must not learn that a ticket id exists).
   */
  staff: boolean;
}

const STAFF_ROLES = ['agent', 'supervisor', 'admin'] as const;
/** Supervisor-level org roles (OPS-004 #6: permission model, role_in_org). */
const SUPERVISOR_ROLES = ['supervisor', 'admin'] as const;

export type SupportOperation =
  | 'read'
  | 'reply'
  | 'assign'
  | 'status'
  | 'priority'
  | 'category'
  | 'note_internal'
  | 'escalate'
  | 'reopen'
  | 'context.account'
  | 'context.product_state'
  | 'context.care_summary';

const OPERATION_PERMISSION: Record<
  Exclude<SupportOperation, 'read'>,
  string
> = {
  reply: 'support.ticket.reply',
  assign: 'support.ticket.assign',
  status: 'support.ticket.status',
  priority: 'support.ticket.priority',
  category: 'support.ticket.category',
  note_internal: 'support.ticket.note_internal',
  escalate: 'support.ticket.escalate',
  reopen: 'support.ticket.escalate',
  'context.account': 'support.context.read_basic',
  'context.product_state': 'support.context.read_basic',
  'context.care_summary': 'support.context.read_care',
};

@Injectable()
export class SupportAccessPolicyService {
  constructor(
    @InjectRepository(OrganizationMember)
    private readonly members: Repository<OrganizationMember>,
    @InjectRepository(Organization)
    private readonly organizations: Repository<Organization>,
    @InjectRepository(ConversationParticipant)
    private readonly participants: Repository<ConversationParticipant>,
    @InjectRepository(User)
    private readonly users: Repository<User>,
    private readonly permissionsService: PermissionsService,
  ) {}

  /** Does the actor hold ANY active support-team staff membership? */
  private async isSupportStaff(userId: string): Promise<boolean> {
    const staffMembership = await this.members
      .createQueryBuilder('m')
      .innerJoin(Organization, 'o', 'o.org_id = m.organization_id')
      .where('m.user_id = :userId', { userId })
      .andWhere('m.status = :status', { status: 'active' })
      .andWhere('m.ended_at IS NULL')
      .andWhere('o.kind = :kind', { kind: 'support_team' })
      .andWhere('m.role_in_org IN (:...roles)', { roles: [...STAFF_ROLES] })
      .getOne();
    return Boolean(staffMembership);
  }

  /**
   * OPS-043 — live permission check for surfaces WITHOUT a route-level
   * @Permissions gate (dual-audience: the ticket's own customer must pass).
   * The grant set is resolved LIVE when not already attached by the guard —
   * permission removal denies immediately, fail-closed.
   */
  async hasLivePermission(
    userId: string,
    code: string,
    granted?: string[],
  ): Promise<boolean> {
    const set = granted ?? (await this.permissionsService.loadForUser(userId));
    return set.includes(code);
  }

  /**
   * THE decision point. Route guards keep enforcing @Permissions; this
   * method additionally enforces relationship + state + permission
   * fail-closed for every Support operation.
   */
  async decide(
    actor: Pick<AuthenticatedUser, 'user_id' | 'permissions'>,
    ticket: ChatConversation,
    operation: SupportOperation,
  ): Promise<SupportDecision> {
    // OPS-082 backstop — doctor_patient threads NEVER take the support
    // decision path (authorizeTicket delegates to the doctor conversation
    // policy; this is the fail-closed guard for any direct decide() call:
    // support workflow operations are structurally meaningless on them).
    if (ticket.type === 'doctor_patient') {
      return {
        allowed: false,
        reason: 'SUPPORT_FORBIDDEN',
        customerScope: false,
        staff: false,
      };
    }

    const staff = await this.isSupportStaff(actor.user_id);

    // 1) Customer scope first: the ticket's own customer (opened_by) or an
    //    explicit CUSTOMER participant may read/reply — nothing else.
    if (ticket.opened_by === actor.user_id) {
      return this.customerDecision(ticket, operation, staff);
    }
    const participant = await this.participants.findOne({
      where: {
        conversation_id: ticket.conversation_id,
        user_id: actor.user_id,
      },
    });
    if (participant?.role === 'CUSTOMER') {
      return this.customerDecision(ticket, operation, staff);
    }

    // 2) Suspended ACCOUNTS fail closed (live check — tokens outlive bans).
    const account = await this.users.findOne({
      where: { user_id: actor.user_id },
      select: ['user_id', 'status'],
    });
    if (!account || account.status !== 'active') {
      return this.deny('SUPPORT_PERMISSION_DENIED', false, staff);
    }

    // 3) ACTIVE membership in the ticket's organization (staff path).
    const membership = await this.members.findOne({
      where: {
        user_id: actor.user_id,
        organization_id: ticket.organization_id ?? '',
        status: 'active',
        ended_at: IsNull(),
      },
    });
    if (
      !membership ||
      !(STAFF_ROLES as readonly string[]).includes(membership.role_in_org)
    ) {
      return this.deny('SUPPORT_CROSS_ORG', false, staff);
    }

    // 5) Permission — resolved LIVE when the guard did not already attach
    //    the grant set (dual-audience routes carry no route-level gate);
    //    fail-closed on every path.
    const required =
      operation === 'read'
        ? 'support.ticket.read'
        : OPERATION_PERMISSION[operation];
    const granted =
      actor.permissions ??
      (await this.permissionsService.loadForUser(actor.user_id));
    if (!granted.includes(required)) {
      return this.deny('SUPPORT_PERMISSION_DENIED', false, staff);
    }

    // 6) Supervisor-only operations.
    if (operation === 'escalate' || operation === 'reopen') {
      if (
        !(SUPERVISOR_ROLES as readonly string[]).includes(
          membership.role_in_org,
        )
      ) {
        return this.deny('SUPPORT_FORBIDDEN', false, staff);
      }
    }

    // 7) Closed tickets accept no further replies (staff included — reopening
    //    is the explicit, supervised path back).
    if (ticket.status === 'CLOSED' && operation === 'reply') {
      return this.deny('SUPPORT_TICKET_CLOSED', false, staff);
    }

    return { allowed: true, customerScope: false, staff };
  }

  private customerDecision(
    ticket: ChatConversation,
    operation: SupportOperation,
    staff: boolean,
  ): SupportDecision {
    if (operation === 'read') {
      return { allowed: true, customerScope: true, staff };
    }
    if (operation === 'reply') {
      if (ticket.status === 'CLOSED') {
        return this.deny('SUPPORT_TICKET_CLOSED', true, staff);
      }
      return { allowed: true, customerScope: true, staff };
    }
    return this.deny('SUPPORT_FORBIDDEN', true, staff);
  }

  private deny(
    reason: SupportDenyReason,
    customerScope: boolean,
    staff: boolean,
  ): SupportDecision {
    return { allowed: false, reason, customerScope, staff };
  }

  /**
   * OPS-043 — org ids where the actor holds an ACTIVE support-team staff
   * membership (same gates as decide(): status=active, ended_at IS NULL,
   * org.kind=support_team, staff role). The LIST endpoint's server-derived
   * scope — never a client-supplied organization_id.
   */
  async staffOrganizationIds(userId: string): Promise<string[]> {
    const rows = await this.members
      .createQueryBuilder('m')
      .innerJoin(Organization, 'o', 'o.org_id = m.organization_id')
      .where('m.user_id = :userId', { userId })
      .andWhere('m.status = :status', { status: 'active' })
      .andWhere('m.ended_at IS NULL')
      .andWhere('o.kind = :kind', { kind: 'support_team' })
      .andWhere('m.role_in_org IN (:...roles)', { roles: [...STAFF_ROLES] })
      .select('m.organization_id', 'org_id')
      .getRawMany<{ org_id: string }>();
    return rows.map((r) => r.org_id);
  }

  /**
   * OPS-043 — backend-calculated capability list for one ticket + actor
   * (the frontend NEVER infers authorization). Mirrors decide() EXACTLY —
   * customer-first scope, suspended accounts fail closed, active org
   * membership, live permission, supervisor-only escalate/reopen, the
   * CLOSED-blocks-reply rule — computed against one shared load so the
   * detail endpoint stays bounded. An empty list means "no actionable
   * surface for this actor".
   *
   * Action vocabulary (ONLY operations actually supported by the policy):
   * reply, assign, change_status, change_priority, change_category,
   * add_internal_note, escalate, reopen.
   */
  async allowedActions(
    actor: Pick<AuthenticatedUser, 'user_id' | 'permissions'>,
    ticket: ChatConversation,
  ): Promise<string[]> {
    // Customer scope FIRST — identical order to decide().
    if (ticket.opened_by === actor.user_id) {
      return ticket.status === 'CLOSED' ? [] : ['reply'];
    }
    const participant = await this.participants.findOne({
      where: {
        conversation_id: ticket.conversation_id,
        user_id: actor.user_id,
      },
    });
    if (participant?.role === 'CUSTOMER') {
      return ticket.status === 'CLOSED' ? [] : ['reply'];
    }

    // Suspended/unknown accounts fail closed.
    const account = await this.users.findOne({
      where: { user_id: actor.user_id },
      select: ['user_id', 'status'],
    });
    if (!account || account.status !== 'active') {
      return [];
    }

    // ACTIVE staff membership in the ticket's organization.
    const membership = await this.members.findOne({
      where: {
        user_id: actor.user_id,
        organization_id: ticket.organization_id ?? '',
        status: 'active',
        ended_at: IsNull(),
      },
    });
    if (
      !membership ||
      !(STAFF_ROLES as readonly string[]).includes(membership.role_in_org)
    ) {
      return [];
    }

    const granted =
      actor.permissions ??
      (await this.permissionsService.loadForUser(actor.user_id));
    const has = (code: string): boolean => granted.includes(code);
    const supervisor = (SUPERVISOR_ROLES as readonly string[]).includes(
      membership.role_in_org,
    );

    const actions: string[] = [];
    // CLOSED blocks replies (staff included) — same rule as decide().
    if (ticket.status !== 'CLOSED' && has('support.ticket.reply')) {
      actions.push('reply');
    }
    if (has('support.ticket.assign')) {
      actions.push('assign');
    }
    // A CLOSED ticket only supports reopen — reflected as `reopen`, not
    // `change_status` (the transition graph has no other CLOSED move).
    if (ticket.status !== 'CLOSED' && has('support.ticket.status')) {
      actions.push('change_status');
    }
    if (has('support.ticket.priority')) {
      actions.push('change_priority');
    }
    if (has('support.ticket.category')) {
      actions.push('change_category');
    }
    if (has('support.ticket.note_internal')) {
      actions.push('add_internal_note');
    }
    if (supervisor && has('support.ticket.escalate')) {
      actions.push('escalate');
      // reopen = escalate permission + supervisor role + RESOLVED/CLOSED
      // within the 7-day window (the pure predicate the state machine's
      // enforced gate also uses).
      if (isWithinReopenWindow(ticket)) {
        actions.push('reopen');
      }
    }
    return actions;
  }
}
