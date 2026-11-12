import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';

import { AuditService } from '../../audit/services/audit.service';
import { Connection } from '../../connection/entities/connection.entity';
import { ConnectionStatus } from '../../connection/enums/connection-status.enum';
import { ConnectionType } from '../../connection/enums/connection-type.enum';
import { ChatConversation } from '../../../entities/communication/chat-conversation.entity';
import { NotificationTemplate } from '../../../entities/notification/notification-template.entity';
import {
  NotificationPriority,
  NotificationType,
} from '../../../entities/notification/notification.entity';
import { User } from '../../../entities/auth/user.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { PermissionsService } from '../../auth/services/permissions.service';
import { SupportAccessPolicyService } from '../../support/services/support-access-policy.service';
import { NotificationCreatorService } from '../../notification/services/notificationCreator.service';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import type {
  SupportDecision,
  SupportOperation,
} from '../../support/services/support-access-policy.service';

/**
 * OPS-082 — the doctor-side policy layer for `doctor_patient` conversation
 * threads. There is NO doctor_* conversation model: this policy sits IN
 * FRONT of the existing Support conversation/message flow (the ONE
 * conversation/message model) whenever the thread's type is
 * `doctor_patient`; `support_ticket` threads NEVER reach this class.
 *
 * Decision shape mirrors SupportAccessPolicyService.decide():
 *   patient side  → the thread's OWN customer (opened_by / CUSTOMER
 *                   participant). Read by relationship (their own history),
 *                   send ALSO requires a CURRENT active doctor connection
 *                   (revocation closes messaging on the next call).
 *   doctor side   → CURRENT active `connections` row (type='doctor',
 *                   acceptor=actor, target=patient) + the LIVE workspace
 *                   permissions doctor.conversation.read / .send (resolved
 *                   per call — suspension/revocation applies immediately;
 *                   an admin is NOT a doctor and inherits nothing).
 *   support staff → 404, identical to an unknown ticket: DOCTOR_PATIENT
 *                   threads are NOT support inbox material (non-disclosure).
 *   everyone else → 404 (no existence leak), deny-audited.
 *
 * INTERNAL notes are structurally impossible on doctor_patient threads —
 * both parties are audited with customerScope=true so the data layer only
 * ever serves CUSTOMER/SYSTEM rows, and message creation rejects INTERNAL
 * outright (doctor conversation = never a support note; nothing INTERNAL
 * can leak to the patient because nothing INTERNAL exists here).
 *
 * Every denial writes ONE audit row (actor, thread id, operation, stable
 * reason — NEVER message content); the 404 path hides the thread's
 * existence from foreign actors exactly like SupportTicketsService.
 */
@Injectable()
export class DoctorConversationPolicy {
  private static readonly INTERNAL_FORBIDDEN =
    'DOCTOR_CONVERSATION_INTERNAL_FORBIDDEN';
  private static readonly CONNECTION_REQUIRED = 'DOCTOR_CONNECTION_REQUIRED';

  private readonly logger = new Logger(DoctorConversationPolicy.name);

  constructor(
    @InjectRepository(Connection)
    private readonly connections: Repository<Connection>,
    @InjectRepository(User)
    private readonly users: Repository<User>,
    @InjectRepository(Patient)
    private readonly patients: Repository<Patient>,
    @InjectRepository(NotificationTemplate)
    private readonly templates: Repository<NotificationTemplate>,
    private readonly supportPolicy: SupportAccessPolicyService,
    private readonly permissions: PermissionsService,
    private readonly creator: NotificationCreatorService,
    private readonly audit: AuditService,
  ) {}

  /** The actor's CURRENT active doctor connection to this thread's patient. */
  /** thread.opened_by is the patient USER (FK); connections target the PROFILE id. */
  private async patientProfileIdOf(
    thread: ChatConversation,
  ): Promise<string | null> {
    if (!thread.opened_by) return null;
    const row = await this.patients.findOne({
      where: { user_id: thread.opened_by },
      select: ['patient_id'],
    });
    return row?.patient_id ?? null;
  }

  private isConnectionActive(conn: Connection | null): conn is Connection {
    if (!conn) return false;
    if (typeof conn.isActive === 'function') return conn.isActive();
    if (conn.status !== ConnectionStatus.ACTIVE) return false;
    if (conn.revoked_at) return false;
    if (conn.expires_at && conn.expires_at.getTime() <= Date.now())
      return false;
    return true;
  }

  private async activeDoctorConnection(
    doctorUserId: string,
    patientId: string,
  ): Promise<Connection | null> {
    if (!doctorUserId || !patientId) return null; // never query with '' (uuid)
    const conn = await this.connections.findOne({
      where: {
        acceptor_account_id: doctorUserId,
        target_person_id: patientId,
        connection_type: ConnectionType.DOCTOR,
        status: ConnectionStatus.ACTIVE,
        revoked_at: IsNull(),
      },
    });
    return this.isConnectionActive(conn) ? conn : null;
  }

  private async deny(
    actor: AuthenticatedUser,
    ticket: ChatConversation,
    operation: string,
    reason: string,
    discloseExistence: boolean,
  ): Promise<never> {
    await this.audit.log({
      entityType: 'support.ticket',
      entityId: ticket.conversation_id,
      action: 'doctor.conversation.access_denied',
      userId: actor.user_id,
      result: 'denied',
      payload: {
        operation,
        reason,
        thread_type: 'doctor_patient',
        // NEVER message content, NEVER the peer's identity
      },
    });
    if (discloseExistence) {
      throw new ForbiddenException({
        error_code: reason,
        message: 'You do not have access to this conversation',
      });
    }
    throw new NotFoundException('Support ticket not found');
  }

  /**
   * THE gate for doctor_patient threads. Returns the SAME decision shape
   * Support's authorizeTicket returns, so SupportTicketQueriesService and
   * SupportTicketMessagesService keep working unchanged (both parties are
   * served with customerScope=true — CUSTOMER/SYSTEM visibility only).
   */
  async enforce(
    actor: AuthenticatedUser,
    ticket: ChatConversation,
    operation: SupportOperation,
  ): Promise<{ ticket: ChatConversation; decision: SupportDecision }> {
    // Only reading and replying exist on a doctor_patient thread — support
    // workflow operations (assign/status/priority/note_internal/…) are
    // structurally meaningless here and fail closed (non-disclosing).
    if (operation !== 'read' && operation !== 'reply') {
      await this.deny(actor, ticket, operation, 'SUPPORT_FORBIDDEN', false);
    }
    // Support staff can NEVER touch doctor_patient threads (their inbox is
    // support_ticket-only) — 404, exactly like an unknown ticket id.
    // staffOrganizationIds() uses the SAME membership gates as the support
    // decide() path (active + ended_at IS NULL + support-team org) — an
    // empty result means the actor holds NO support-staff identity.
    const staffOrgs = await this.supportPolicy.staffOrganizationIds(
      actor.user_id,
    );
    if (staffOrgs.length > 0) {
      await this.deny(actor, ticket, operation, 'SUPPORT_FORBIDDEN', false);
    }

    const account = await this.users.findOne({
      where: { user_id: actor.user_id },
      select: ['user_id', 'status'],
    });
    if (!account || account.status !== 'active') {
      // suspended accounts fail closed (live check — tokens outlive bans)
      await this.deny(
        actor,
        ticket,
        operation,
        'SUPPORT_PERMISSION_DENIED',
        ticket.opened_by === actor.user_id,
      );
    }

    // ---- patient side: the thread's own customer -------------------------
    if (ticket.opened_by === actor.user_id) {
      if (operation === 'read') {
        return {
          ticket,
          decision: { allowed: true, customerScope: true, staff: false },
        };
      }
      // reply: the relationship must STILL be current
      const profileId = await this.patientProfileIdOf(ticket);
      const connection = profileId
        ? await this.activeDoctorConnection(
            await this.doctorUserIdOf(profileId),
            profileId,
          )
        : null;
      if (!connection) {
        await this.deny(
          actor,
          ticket,
          operation,
          DoctorConversationPolicy.CONNECTION_REQUIRED,
          true,
        );
      }
      return {
        ticket,
        decision: { allowed: true, customerScope: true, staff: false },
      };
    }

    // ---- doctor side: live relationship + live workspace permission ------
    const granted = await this.permissions.loadForUser(actor.user_id);
    const required =
      operation === 'read'
        ? 'doctor.conversation.read'
        : 'doctor.conversation.send';
    if (!granted.includes(required)) {
      await this.deny(
        actor,
        ticket,
        operation,
        'SUPPORT_PERMISSION_DENIED',
        false,
      );
    }
    const profileId = await this.patientProfileIdOf(ticket);
    const connection = profileId
      ? await this.activeDoctorConnection(actor.user_id, profileId)
      : null;
    if (!connection) {
      await this.deny(
        actor,
        ticket,
        operation,
        DoctorConversationPolicy.CONNECTION_REQUIRED,
        false,
      );
    }
    return {
      ticket,
      decision: { allowed: true, customerScope: true, staff: false },
    };
  }

  /** The thread's doctor = the acceptor of the patient's active doctor connection. */
  private async doctorUserIdOf(patientProfileId: string): Promise<string> {
    const row = await this.connections.findOne({
      where: {
        target_person_id: patientProfileId,
        connection_type: ConnectionType.DOCTOR,
        status: ConnectionStatus.ACTIVE,
        revoked_at: IsNull(),
      },
      order: { created_at: 'DESC' },
    });
    return this.isConnectionActive(row) ? row.acceptor_account_id : '';
  }

  /**
   * Post-commit, best-effort peer notification (the SAME truthful in-app
   * abstraction Support uses — NotificationCreatorService with seeded
   * templates, DB-backed idempotency dedupe, failures NEVER fail the
   * message). The recipient is the OTHER party, server-derived:
   * doctor-authored → the patient; patient-authored → the doctor.
   */
  async notifyPeer(
    ticket: ChatConversation,
    senderUserId: string,
    senderIsDoctor: boolean,
    messageId: string,
  ): Promise<void> {
    try {
      const templateName = senderIsDoctor
        ? 'doctor.message.from_doctor'
        : 'doctor.message.from_patient';
      const template = await this.templates.findOne({
        where: { name: templateName },
      });
      if (!template) {
        this.logger.warn(
          `doctor thread notification template missing: ${templateName}`,
        );
        return;
      }
      let recipientUserId: string | null = null;
      if (senderIsDoctor) {
        recipientUserId = ticket.opened_by ?? null; // the patient USER
      } else {
        const profileId = await this.patientProfileIdOf(ticket);
        recipientUserId = profileId
          ? await this.doctorUserIdOf(profileId)
          : null;
      }
      if (!recipientUserId) return;
      const live = await this.users.findOne({
        where: { user_id: recipientUserId },
        select: ['user_id', 'status'],
      });
      if (!live || live.status !== 'active') return;

      await this.creator.create({
        user_id: recipientUserId,
        template_id: template.template_id,
        custom_subject: template.subject,
        custom_body: template.body_template.replace(
          /\{\{subject\}\}/g,
          ticket.subject ?? '',
        ),
        type: NotificationType.SUPPORT,
        priority: NotificationPriority.MEDIUM,
        metadata: {
          ticket_id: ticket.conversation_id,
          message_id: messageId,
          event: templateName,
        },
        // per-LOGICAL-EVENT dedupe: exactly one notification per message
        idempotency_key: `${templateName}:${ticket.conversation_id}:${messageId}`,
      });
    } catch (error) {
      this.logger.error(
        `doctor thread notification failed (thread ${ticket.conversation_id}): ${String(error)}`,
      );
    }
  }

  /** Best-effort "a care thread was opened with you" notification. */
  async notifyThreadCreated(ticket: ChatConversation): Promise<void> {
    try {
      const template = await this.templates.findOne({
        where: { name: 'doctor.thread.created' },
      });
      if (!template || !ticket.opened_by) return;
      const live = await this.users.findOne({
        where: { user_id: ticket.opened_by },
        select: ['user_id', 'status'],
      });
      if (!live || live.status !== 'active') return;
      await this.creator.create({
        user_id: ticket.opened_by,
        template_id: template.template_id,
        custom_subject: template.subject,
        custom_body: template.body_template.replace(
          /\{\{subject\}\}/g,
          ticket.subject ?? '',
        ),
        type: NotificationType.SUPPORT,
        priority: NotificationPriority.MEDIUM,
        metadata: {
          ticket_id: ticket.conversation_id,
          event: 'doctor.thread.created',
        },
        idempotency_key: `doctor.thread.created:${ticket.conversation_id}`,
      });
    } catch (error) {
      this.logger.error(
        `doctor thread-created notification failed (thread ${ticket.conversation_id}): ${String(error)}`,
      );
    }
  }
}
