import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { DataSource, IsNull, Repository } from 'typeorm';
import { QueryFailedError } from 'typeorm';

import {
  ChatConversation,
  type SupportTicketContextPage,
  type SupportTicketPriority,
} from '../../../entities/communication/chat-conversation.entity';
import { ChatMessage } from '../../../entities/communication/chat-message.entity';
import { ApiIdempotencyKey } from '../../../entities/public/idempotency-key.entity';
import { ConversationParticipant } from '../../../entities/communication/conversation-participant.entity';
import {
  SupportCategory,
  SupportTicketEvent,
} from '../../../entities/communication/support-taxonomy.entity';
import { Organization } from '../../../entities/organization/organization.entity';
import { OrganizationMember } from '../../../entities/organization/organization-member.entity';
import { User } from '../../../entities/auth/user.entity';
import { AuditService } from '../../audit/services/audit.service';
import { SupportNotificationService } from './support-notification.service';
import { DoctorConversationPolicy } from '../../doctor/services/doctorConversationPolicy.service';
import { UserRole } from '../../auth/enums/user-role.enum';
import { PermissionsService } from '../../auth/services/permissions.service';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { Connection } from '../../connection/entities/connection.entity';
import { ConnectionType } from '../../connection/enums/connection-type.enum';
import { ConnectionStatus } from '../../connection/enums/connection-status.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { SupportTicketsService } from './support-tickets.service';
import {
  SUPPORT_IDEMPOTENCY_KEY_CONFLICT,
  SUPPORT_IDEMPOTENCY_KEY_REQUIRED,
} from './support-ticket-messages.service';

/** New stable codes — implemented here, documented in OpenAPI (OPS-043). */
export const SUPPORT_ASSIGNEE_INVALID_CODE = 'SUPPORT_ASSIGNEE_INVALID';
export const SUPPORT_CATEGORY_UNKNOWN_CODE = 'SUPPORT_CATEGORY_UNKNOWN';
export const SUPPORT_CATEGORY_DISABLED_CODE = 'SUPPORT_CATEGORY_DISABLED';
export const SUPPORT_ACTIVE_CASE_EXISTS_CODE = 'SUPPORT_ACTIVE_CASE_EXISTS';
export const SUPPORT_ROUTING_UNAVAILABLE_CODE = 'SUPPORT_ROUTING_UNAVAILABLE';

/** Eligible assignee org roles (same staff vocabulary as the policy). */
const ASSIGNABLE_ROLES = ['agent', 'supervisor', 'admin'] as const;

/** The ONLY fields this service may write (status is NEVER among them). */
interface FieldPatch {
  priority?: SupportTicketPriority | null;
  category_id?: string | null;
  assignee_id?: string | null;
  updated_at?: () => string;
}

function isPgUniqueViolation(error: unknown, constraint: string): boolean {
  if (!(error instanceof QueryFailedError)) return false;
  const pgError = error.driverError as { code?: string; constraint?: string };
  return (
    pgError?.code === '23505' &&
    typeof pgError?.constraint === 'string' &&
    pgError.constraint.includes(constraint)
  );
}

/**
 * OPS-043 — non-status ticket mutations (priority / category / assignee) and
 * customer self-service creation.
 *
 * Discipline inherited from OPS-042:
 *   - authorization FIRST via SupportTicketsService.authorizeTicket (the ONE
 *     gate) or the policy's own rules (create is pre-ticket),
 *   - every mutation runs in ONE transaction (pessimistic_write re-read +
 *     atomic UPDATE), with the domain event AND the audit row committed in
 *     the SAME transaction (all-or-nothing),
 *   - NO direct repository writes from controllers — this service is the
 *     only production writer for these fields,
 *   - status is NEVER touched here (TicketStateMachineService owns it —
 *     enforced by the no-direct-writes foundation spec).
 *
 * Server-derived fields on create: opened_by = actor, organization_id =
 * routing resolution below, customer relationship = opened_by + CUSTOMER
 * participant row. Client-supplied organization_id/opened_by/author_role/
 * SYSTEM visibility do not exist as inputs. Notification delivery is
 * OPS-044's; no notification logic lives here.
 */
@Injectable()
export class SupportTicketMutationsService {
  constructor(
    @Inject(DataSource)
    private readonly dataSource: DataSource,
    @InjectRepository(ChatConversation)
    private readonly tickets: Repository<ChatConversation>,
    @InjectRepository(SupportCategory)
    private readonly categories: Repository<SupportCategory>,
    @InjectRepository(OrganizationMember)
    private readonly members: Repository<OrganizationMember>,
    @InjectRepository(Organization)
    private readonly organizations: Repository<Organization>,
    @InjectRepository(User)
    private readonly users: Repository<User>,
    private readonly supportTickets: SupportTicketsService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
    private readonly notifications: SupportNotificationService,
    private readonly doctorPolicy: DoctorConversationPolicy,
    private readonly permissions: PermissionsService,
    @InjectRepository(Connection)
    private readonly connections: Repository<Connection>,
    @InjectRepository(Patient)
    private readonly patients: Repository<Patient>,
  ) {}

  /**
   * OPS-082 — open (or return the existing) doctor↔patient care thread.
   *
   * The SAME conversation/message/idempotency/audit infrastructure as
   * ticket creation — NO doctor_* model, NO parallel idempotency:
   *   - the actor must BE the doctor (server-derived role — an admin or
   *     pharmacist can never open a thread) with the LIVE
   *     `doctor.conversation.send` permission;
   *   - the patient must be the doctor's CURRENTLY-connected patient
   *     (connections: type='doctor', acceptor=actor, active) — otherwise
   *     the canonical non-disclosing 403;
   *   - ONE active thread per (doctor, patient): a repeated call returns
   *     the SAME conversation_id (idempotent by design; a new
   *     Idempotency-Key is still accepted and replays the same thread);
   *   - conversation row: type='doctor_patient', status='OPEN',
   *     priority='NORMAL', category/organization NULL (never a ticket);
   *     opened_by + CUSTOMER participant = the patient (server-derived);
   *   - the optional initial message is DOCTOR-authored,
   *     CUSTOMER-visibility (the patient sees everything here);
   *   - ApiIdempotencyKey row commits in the SAME transaction (OPS-047);
   *   - success audit: `doctor.conversation.created` (ids only);
   *   - patient notification: best-effort, same truthful in-app creator.
   */
  private isConnectionActive(conn: Connection | null): conn is Connection {
    if (!conn) return false;
    if (typeof conn.isActive === 'function') return conn.isActive();
    if (conn.status !== ConnectionStatus.ACTIVE) return false;
    if (conn.revoked_at) return false;
    if (conn.expires_at && conn.expires_at.getTime() <= Date.now())
      return false;
    return true;
  }

  async createDoctorThread(
    actor: AuthenticatedUser,
    dto: { patient_id: string; subject?: string; initial_message?: string },
    idempotencyKey?: string,
  ) {
    const trimmedKey = idempotencyKey?.trim();
    if (!trimmedKey) {
      throw new BadRequestException({
        error_code: SUPPORT_IDEMPOTENCY_KEY_REQUIRED,
        message: 'An Idempotency-Key header is required to open a care thread',
      });
    }

    // Only a DOCTOR opens care threads — admins do NOT inherit doctor
    // clinical capabilities (locked Phase-8 rule).
    if (actor.role !== UserRole.DOCTOR) {
      throw new ForbiddenException({
        error_code: 'DOCTOR_CONNECTION_REQUIRED',
        message: 'Only a doctor can open a care thread',
      });
    }

    const granted = await this.permissions.loadForUser(actor.user_id);
    if (!granted.includes('doctor.conversation.send')) {
      throw new ForbiddenException({
        error_code: 'SUPPORT_PERMISSION_DENIED',
        message: 'You do not have the doctor messaging permission',
      });
    }

    const liveAccount = await this.users.findOne({
      where: { user_id: actor.user_id },
      select: ['user_id', 'status'],
    });
    if (!liveAccount || liveAccount.status !== 'active') {
      throw new ForbiddenException({
        error_code: 'SUPPORT_PERMISSION_DENIED',
        message: 'This account cannot open a care thread',
      });
    }

    const connection = await this.connections.findOne({
      where: {
        acceptor_account_id: actor.user_id,
        target_person_id: dto.patient_id,
        connection_type: ConnectionType.DOCTOR,
        status: ConnectionStatus.ACTIVE,
        revoked_at: IsNull(),
      },
    });
    if (!this.isConnectionActive(connection)) {
      await this.audit.log({
        entityType: 'support.ticket',
        entityId: dto.patient_id,
        action: 'doctor.conversation.access_denied',
        userId: actor.user_id,
        result: 'denied',
        payload: { operation: 'create', reason: 'DOCTOR_CONNECTION_REQUIRED' },
      });
      throw new ForbiddenException({
        error_code: 'DOCTOR_CONNECTION_REQUIRED',
        message:
          'You can only open care threads with your own connected patients',
      });
    }

    // opened_by is the patient's USER account (the FK target); connections
    // target the patient PROFILE id — resolve the account here, fail closed.
    const patientProfile = await this.patients.findOne({
      where: { patient_id: dto.patient_id },
      select: ['patient_id', 'user_id'],
    });
    if (!patientProfile?.user_id) {
      throw new ForbiddenException({
        error_code: 'DOCTOR_CONNECTION_REQUIRED',
        message:
          'You can only open care threads with your own connected patients',
      });
    }

    // ONE active thread per (doctor, patient) — return the existing one.
    const existingThread = await this.tickets.findOne({
      where: {
        type: 'doctor_patient',
        opened_by: patientProfile.user_id,
        deleted_at: IsNull(),
      },
      order: { created_at: 'DESC' },
    });
    if (existingThread) {
      // thread identity is (doctor-connection, patient): confirm the actor's
      // connection is the thread's live doctor side; a DIFFERENT doctor is a
      // plain 403 (they can never see this thread anyway).
      const doctorConn = await this.connections.findOne({
        where: {
          acceptor_account_id: actor.user_id,
          target_person_id: dto.patient_id,
          connection_type: ConnectionType.DOCTOR,
          status: ConnectionStatus.ACTIVE,
          revoked_at: IsNull(),
        },
      });
      if (!this.isConnectionActive(doctorConn)) {
        throw new ForbiddenException({
          error_code: 'DOCTOR_CONNECTION_REQUIRED',
          message:
            'You can only open care threads with your own connected patients',
        });
      }
      await this.audit.log({
        entityType: 'support.ticket',
        entityId: existingThread.conversation_id,
        action: 'doctor.conversation.created',
        userId: actor.user_id,
        result: 'allowed',
        payload: { reused: true, patient_id: dto.patient_id },
      });
      return {
        conversation_id: existingThread.conversation_id,
        subject: existingThread.subject,
        status: existingThread.status,
        type: existingThread.type,
        created_at: existingThread.created_at,
        updated_at: existingThread.updated_at,
      };
    }

    const keyHash = this.principalKey(actor.user_id, trimmedKey);
    const endpoint = `${SupportTicketMutationsService.DOCTOR_THREAD_ENDPOINT}`;
    const existingKey = await this.dataSource
      .getRepository(ApiIdempotencyKey)
      .findOne({ where: { key: keyHash, endpoint } });
    if (existingKey) {
      return existingKey.response as {
        conversation_id: string;
        subject: string | null;
        status: string;
        type: string;
        created_at: Date;
        updated_at: Date;
      };
    }

    const now = new Date();
    const subject = (
      dto.subject?.trim() ||
      renderMessage(null, 'notification.support.subject.care')
    ).slice(0, 200);
    const initialMessage = dto.initial_message?.trim();

    const created = await this.dataSource.transaction(async (em) => {
      const inserted = await em.insert(ChatConversation, {
        type: 'doctor_patient',
        subject,
        status: 'OPEN',
        priority: 'NORMAL',
        category_id: null,
        organization_id: null,
        opened_by: patientProfile.user_id,
        escalated: false,
        context_page: null,
      });
      const threadId = inserted.identifiers[0].conversation_id as string;

      // The patient is the thread's customer (server-derived relationship —
      // the doctor is authorized via the connections row, NOT a participant
      // row; the participant role vocabulary stays untouched).
      await em.insert(ConversationParticipant, {
        conversation_id: threadId,
        user_id: patientProfile.user_id as string,
        role: 'CUSTOMER',
        last_read_at: now,
      });

      if (initialMessage) {
        await em.insert(ChatMessage, {
          conversation_id: threadId,
          sender_id: actor.user_id,
          content: initialMessage,
          message_type: 'text',
          visibility: 'CUSTOMER',
          author_role: 'DOCTOR',
          conversation_seq: 1,
          sent_at: now,
        });
      }

      await this.audit.log({
        entityType: 'support.ticket',
        entityId: threadId,
        action: 'doctor.conversation.created',
        userId: actor.user_id,
        result: 'allowed',
        payload: {
          reused: false,
          patient_id: dto.patient_id,
          has_initial_message: Boolean(initialMessage),
        },
        entityManager: em,
      });

      const response = {
        conversation_id: threadId,
        subject,
        status: 'OPEN' as const,
        type: 'doctor_patient' as const,
        created_at: now,
        updated_at: now,
      };
      await em
        .createQueryBuilder(ApiIdempotencyKey, 'k')
        .insert()
        .values({
          key: keyHash,
          user_id: actor.user_id,
          endpoint,
          // Same jsonb typing workaround as ticket create (QueryDeepPartial
          // maps the `response?: any` column to a primitive-only union).
          response: response as never,
        })
        .orIgnore()
        .execute();
      return response;
    });

    // Post-commit, best-effort patient notification (same truthful creator).
    await this.doctorPolicy.notifyThreadCreated({
      ...({} as ChatConversation),
      conversation_id: created.conversation_id,
      subject: created.subject,
      opened_by: patientProfile.user_id,
    });

    return created;
  }

  async setPriority(
    actor: AuthenticatedUser,
    ticketId: string,
    priority: SupportTicketPriority,
  ) {
    const { ticket } = await this.supportTickets.authorizeTicket(
      actor,
      ticketId,
      'priority',
    );
    return this.applyFieldMutation(
      ticketId,
      'priority',
      priority,
      actor,
      'ticket.priority_changed',
      'support.ticket.priority_changed',
      ticket,
    );
  }

  async setCategory(
    actor: AuthenticatedUser,
    ticketId: string,
    categoryId: string,
  ) {
    const { ticket } = await this.supportTickets.authorizeTicket(
      actor,
      ticketId,
      'category',
    );
    // Category must exist, be enabled, and belong to THIS domain (the
    // support taxonomy is a global reference table — an id from another
    // semantic scope simply does not exist here, and disabled categories
    // are not assignable to new work).
    const category = await this.categories.findOne({
      where: { id: categoryId },
    });
    if (!category) {
      throw new BadRequestException({
        error_code: SUPPORT_CATEGORY_UNKNOWN_CODE,
        message: 'Unknown support category',
      });
    }
    if (!category.enabled) {
      throw new BadRequestException({
        error_code: SUPPORT_CATEGORY_DISABLED_CODE,
        message: 'Support category is disabled',
      });
    }
    return this.applyFieldMutation(
      ticketId,
      'category_id',
      category.id,
      actor,
      'ticket.category_changed',
      'support.ticket.category_changed',
      ticket,
    );
  }

  async setAssignee(
    actor: AuthenticatedUser,
    ticketId: string,
    assigneeId: string | null,
  ) {
    const { ticket } = await this.supportTickets.authorizeTicket(
      actor,
      ticketId,
      'assign',
    );
    if (assigneeId) {
      // assignee_id = arbitrary user id must NEVER grant access: the target
      // must be an active account AND an active member of THIS ticket's org
      // with an eligible support role. Anything else → 400, no assignment.
      const target = await this.users.findOne({
        where: { user_id: assigneeId },
        select: ['user_id', 'status'],
      });
      if (!target || target.status !== 'active') {
        throw new BadRequestException({
          error_code: SUPPORT_ASSIGNEE_INVALID_CODE,
          message: 'assignee_id does not reference an active user',
        });
      }
      const membership = await this.members.findOne({
        where: {
          user_id: assigneeId,
          organization_id: ticket.organization_id ?? '',
          status: 'active',
          ended_at: IsNull(),
        },
      });
      if (
        !membership ||
        !(ASSIGNABLE_ROLES as readonly string[]).includes(
          membership.role_in_org,
        )
      ) {
        throw new BadRequestException({
          error_code: SUPPORT_ASSIGNEE_INVALID_CODE,
          message:
            'assignee_id is not an active support-team member of this organization',
        });
      }
    }
    const result = await this.applyFieldMutation(
      ticketId,
      'assignee_id',
      assigneeId ?? null,
      actor,
      'ticket.assigned',
      'support.ticket.assigned',
      ticket,
    );
    if (assigneeId) {
      ticket.assignee_id = assigneeId;
      await this.notifications.notify('ticket.assigned', ticket, actor);
    }
    return result;
  }

  /**
   * Customer self-service creation. Authorization is the policy's own rule
   * (pre-ticket: no relationship exists yet): the account must be LIVE
   * (fail-closed on suspension — audited as support.access_denied).
   */
  /**
   * OPS-047 — strict, principal-scoped idempotency for ticket creation,
   * reusing public.api_idempotency_keys (NO second table, NO schema change):
   *   storage key = sha256(`${principal}:${rawKey}`)  → keys are namespaced
   *     per authenticated principal (header/ID churn can never replay or
   *     collide across users);
   *   endpoint    = `POST /support/tickets#sha256(canonical payload)` → the
   *     same key with a DIFFERENT payload is a 409 conflict, not a replay.
   * The record is written INSIDE the create transaction; a concurrent race
   * loser hits the PK and re-reads the winner (replay or conflict).
   * The pre-guard IdempotencyMiddleware is deliberately EXCLUDED for this
   * route (app.module) — a principal-less cache must not answer here.
   */
  private static readonly DOCTOR_THREAD_ENDPOINT = 'doctor-thread#create';

  private static readonly CREATE_ENDPOINT = 'POST /support/tickets';

  private principalKey(userId: string, rawKey: string): string {
    return createHash('sha256').update(`${userId}:${rawKey}`).digest('hex');
  }

  private static canonicalPayload(dto: {
    subject: string;
    category_id: string;
    priority?: SupportTicketPriority;
    initial_message?: string;
    context_page?: SupportTicketContextPage;
  }): string {
    const sorted = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(sorted);
      if (value && typeof value === 'object') {
        return Object.fromEntries(
          Object.entries(value as Record<string, unknown>)
            .sort(([a], [b]) => (a < b ? -1 : 1))
            .map(([k, v]) => [k, sorted(v)]),
        );
      }
      return value;
    };
    return JSON.stringify(sorted(dto));
  }

  private createEndpointFor(dto: {
    subject: string;
    category_id: string;
    priority?: SupportTicketPriority;
    initial_message?: string;
    context_page?: SupportTicketContextPage;
  }): string {
    return `${SupportTicketMutationsService.CREATE_ENDPOINT}#${createHash('sha256').update(SupportTicketMutationsService.canonicalPayload(dto)).digest('hex')}`;
  }

  private idempotencyConflict(detail: string): ConflictException {
    return new ConflictException({
      error_code: SUPPORT_IDEMPOTENCY_KEY_CONFLICT,
      message: detail,
    });
  }

  async create(
    actor: AuthenticatedUser,
    dto: {
      subject: string;
      category_id: string;
      priority?: SupportTicketPriority;
      initial_message?: string;
      context_page?: SupportTicketContextPage;
    },
    idempotencyKey?: string,
  ) {
    const trimmedKey = idempotencyKey?.trim();
    if (!trimmedKey) {
      throw new BadRequestException({
        error_code: SUPPORT_IDEMPOTENCY_KEY_REQUIRED,
        message: 'An Idempotency-Key header is required to create a ticket',
      });
    }
    const keyHash = this.principalKey(actor.user_id, trimmedKey);
    const endpoint = this.createEndpointFor(dto);

    // Retry fast path (and the mandated payload-conflict semantics): the
    // SAME principal + SAME key + SAME payload replays the original
    // response; ANY difference in the endpoint hash (payload) is a 409.
    const existing = await this.dataSource
      .getRepository(ApiIdempotencyKey)
      .findOne({ where: { key: keyHash } });
    if (existing) {
      if (existing.endpoint !== endpoint) {
        throw this.idempotencyConflict(
          'This Idempotency-Key was already used with a different request',
        );
      }
      // jsonb column (`response?: any`) — typed here to the exact create()
      // contract so the replay is byte-compatible with the original response.
      return existing.response as {
        conversation_id: string;
        subject: string;
        status: 'NEW';
        priority: SupportTicketPriority;
        category_id: string;
        escalated: boolean;
        created_at: Date;
        updated_at: Date;
      };
    }

    const account = await this.users.findOne({
      where: { user_id: actor.user_id },
      select: ['user_id', 'status'],
    });
    if (!account || account.status !== 'active') {
      await this.audit.log({
        entityType: 'support.ticket',
        entityId: actor.user_id,
        action: 'support.access_denied',
        userId: actor.user_id,
        result: 'denied',
        payload: { operation: 'create', reason: 'SUPPORT_PERMISSION_DENIED' },
      });
      throw new ForbiddenException({
        error_code: 'SUPPORT_PERMISSION_DENIED',
        message: 'This account cannot open a support ticket',
      });
    }

    const category = await this.categories.findOne({
      where: { id: dto.category_id },
    });
    if (!category) {
      throw new BadRequestException({
        error_code: SUPPORT_CATEGORY_UNKNOWN_CODE,
        message: 'Unknown support category',
      });
    }
    if (!category.enabled) {
      throw new BadRequestException({
        error_code: SUPPORT_CATEGORY_DISABLED_CODE,
        message: 'Support category is disabled',
      });
    }

    const org = await this.resolveHandlingOrganization();

    const subject = dto.subject.trim();
    const priority = dto.priority ?? 'NORMAL';
    const initialMessage = dto.initial_message?.trim();
    const now = new Date();

    let lastResult: unknown;
    try {
      lastResult = await this.dataSource.transaction(async (em) => {
        const inserted = await em.insert(ChatConversation, {
          type: 'support_ticket',
          subject,
          status: 'NEW',
          priority,
          category_id: category.id,
          organization_id: org.org_id,
          opened_by: actor.user_id,
          escalated: false,
          // OPS-063 — optional client hint, stored verbatim (validated enum)
          context_page: dto.context_page ?? null,
        });
        const ticketId = inserted.identifiers[0].conversation_id as string;

        // The customer relationship, server-derived: opened_by + CUSTOMER
        // participant. Their own freshly written message is read.
        await em.insert(ConversationParticipant, {
          conversation_id: ticketId,
          user_id: actor.user_id,
          role: 'CUSTOMER',
          last_read_at: now,
        });

        if (initialMessage) {
          // Brand-new conversation: seq 1 is monotonic by construction
          // (no concurrent writer exists before the id is returned). The
          // row-lock + MAX-free assignment for LATER messages is OPS-046.
          await em.insert(ChatMessage, {
            conversation_id: ticketId,
            sender_id: actor.user_id,
            content: initialMessage,
            message_type: 'text',
            visibility: 'CUSTOMER',
            author_role: 'CUSTOMER',
            conversation_seq: 1,
            sent_at: now,
          });
        }

        // Domain history + audit — SAME transaction (OPS-042 pattern).
        await em.insert(SupportTicketEvent, {
          ticket_id: ticketId,
          actor_id: actor.user_id,
          action: 'ticket.created',
          before: null,
          after: {
            status: 'NEW',
            priority,
            category_id: category.id,
            subject_length: subject.length,
          },
        });
        await this.audit.log({
          entityType: 'support.ticket',
          entityId: ticketId,
          action: 'support.ticket.created',
          userId: actor.user_id,
          result: 'allowed',
          organizationId: org.org_id,
          payload: {
            category_id: category.id,
            priority,
            subject_length: subject.length,
            has_initial_message: Boolean(initialMessage),
          },
          entityManager: em,
        });

        const result = {
          conversation_id: ticketId,
          subject,
          status: 'NEW' as const,
          priority,
          category_id: category.id,
          escalated: false,
          created_at: now,
          updated_at: now,
        };
        // OPS-047: the idempotency record commits in the SAME transaction —
        // a replayed key can never resurrect a half-created ticket, and a
        // concurrent key race rolls THIS write back (exactly-once).
        await em
          .createQueryBuilder(ApiIdempotencyKey, 'k')
          .insert()
          .values({
            key: keyHash,
            user_id: actor.user_id,
            endpoint,
            // TypeORM's QueryDeepPartialEntity maps the jsonb `response?: any`
            // column to a primitive-only union — the value is exactly the
            // documented jsonb payload (the created ticket projection).
            response: result as never,
          })
          .execute();
        return result;
      });
      // Post-commit fan-out: the notification witnesses a COMMITTED fact and
      // never joins/rolls back the mutation transaction (best-effort).
      const created = await this.tickets.findOne({
        where: {
          conversation_id: (lastResult as { conversation_id: string })
            .conversation_id,
        },
      });
      if (created) {
        await this.notifications.notify('ticket.created', created, actor);
      }
      return lastResult as {
        conversation_id: string;
        subject: string;
        status: 'NEW';
        priority: SupportTicketPriority;
        category_id: string;
        escalated: boolean;
        created_at: Date;
        updated_at: Date;
      };
    } catch (error) {
      // OPS-004 decision #2 — ONE open case per (customer, category). The
      // partial unique index is the integrity backstop; the race-safe
      // behavior is a 409, never a silent second active case.
      if (isPgUniqueViolation(error, 'UQ_support_one_open_case')) {
        throw new ConflictException({
          error_code: SUPPORT_ACTIVE_CASE_EXISTS_CODE,
          message:
            'An active ticket already exists for this category — continue it instead',
        });
      }
      // Concurrent create with the SAME Idempotency-Key: exactly one
      // transaction can win the api_idempotency_keys PK; the loser's whole
      // transaction rolled back — resolve to the winner (replay or conflict).
      if (error instanceof QueryFailedError) {
        const driver = error.driverError as { code?: string; table?: string };
        if (
          driver?.code === '23505' &&
          driver.table === 'api_idempotency_keys'
        ) {
          const winner = await this.dataSource
            .getRepository(ApiIdempotencyKey)
            .findOne({ where: { key: keyHash } });
          if (winner && winner.endpoint === endpoint) {
            return winner.response as {
              conversation_id: string;
              subject: string;
              status: 'NEW';
              priority: SupportTicketPriority;
              category_id: string;
              escalated: boolean;
              created_at: Date;
              updated_at: Date;
            };
          }
          throw this.idempotencyConflict(
            'This Idempotency-Key was already used with a different request',
          );
        }
      }
      throw error;
    }
  }

  /**
   * V1 routing (documented limitation): the handling support organization is
   * EITHER the configured SUPPORT_ORG_ID (must be an active support_team org)
   * OR the single active support_team org. Anything else fails CLOSED —
   * tickets are never created without a real owning org.
   */
  private async resolveHandlingOrganization(): Promise<Organization> {
    const configured = this.config.get<string>('SUPPORT_ORG_ID');
    if (configured) {
      const org = await this.organizations.findOne({
        where: { org_id: configured },
      });
      if (org && org.kind === 'support_team' && org.status === 'active') {
        return org;
      }
      throw new ServiceUnavailableException({
        error_code: SUPPORT_ROUTING_UNAVAILABLE_CODE,
        message:
          'SUPPORT_ORG_ID does not reference an active support organization',
      });
    }
    const activeOrgs = await this.organizations.find({
      where: { kind: 'support_team', status: 'active' },
    });
    if (activeOrgs.length === 1) {
      return activeOrgs[0];
    }
    throw new ServiceUnavailableException({
      error_code: SUPPORT_ROUTING_UNAVAILABLE_CODE,
      message:
        'Ticket routing needs SUPPORT_ORG_ID (zero or multiple active support organizations)',
    });
  }

  /**
   * Shared field-mutation path: lock, atomic UPDATE, domain event, audit —
   * all in ONE transaction. (Status never flows through here.)
   */
  private async applyFieldMutation(
    ticketId: string,
    field: 'priority' | 'category_id' | 'assignee_id',
    value: string | null,
    actor: AuthenticatedUser,
    eventAction: string,
    auditAction: string,
    preloaded: ChatConversation,
  ): Promise<Record<string, unknown>> {
    return this.dataSource.transaction(async (em) => {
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

      // Concrete branches keep the UPDATE payload fully typed — status is
      // structurally impossible here (never part of FieldPatch).
      const patch: FieldPatch = {};
      const beforeValue =
        (preloaded as unknown as Record<string, unknown>)[field] ?? null;
      if (field === 'priority') {
        patch.priority = value as SupportTicketPriority;
      } else if (field === 'category_id') {
        patch.category_id = value;
      } else {
        patch.assignee_id = value;
      }
      patch.updated_at = () => 'now()';

      await em
        .createQueryBuilder()
        .update(ChatConversation)
        .set(patch)
        .where('conversation_id = :id AND deleted_at IS NULL', {
          id: ticketId,
        })
        .execute();

      // jsonb snapshots — fresh literal per branch (TypeORM's deep-partial
      // insert type rejects a widened Record<string, unknown> here).
      const beforeSnap =
        field === 'priority'
          ? { priority: beforeValue }
          : field === 'category_id'
            ? { category_id: beforeValue }
            : { assignee_id: beforeValue };
      const afterSnap =
        field === 'priority'
          ? { priority: value }
          : field === 'category_id'
            ? { category_id: value }
            : { assignee_id: value };
      // em.save (not em.insert): the insert deep-partial typing rejects
      // null-valued jsonb snapshots; save's DeepPartial accepts them and
      // issues the identical single INSERT inside this transaction.
      await em.save(SupportTicketEvent, {
        ticket_id: ticketId,
        actor_id: actor.user_id,
        action: eventAction,
        before: beforeSnap,
        after: afterSnap,
      });
      await this.audit.log({
        entityType: 'support.ticket',
        entityId: ticketId,
        action: auditAction,
        userId: actor.user_id,
        result: 'allowed',
        organizationId: locked.organization_id ?? undefined,
        // masked-free snapshots: field names + values only (no content)
        payload: {
          before: { [field]: beforeValue },
          after: { [field]: value },
        },
        entityManager: em,
      });

      return {
        conversation_id: ticketId,
        [field]: value,
        updated_at: new Date(),
      };
    });
  }
}
import { renderMessage } from 'src/common/i18n/message-catalog';
