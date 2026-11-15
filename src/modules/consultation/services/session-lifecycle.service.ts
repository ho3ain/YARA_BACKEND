import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

import { assertCaseReadAccess, unwrapRow } from '../consultation.constants';
import { AuditService } from '../../audit/services/audit.service';
import { ConsultationEventsService } from './consultation-events.service';

/**
 * Phase 5 — Session Lifecycle Service (§4.3).
 *
 * Manages CareSession (ServiceCase) lifecycle:
 * - Session start/end transitions
 * - Auto-close conversation on session end
 * - Session state machine enforcement
 *
 * ServiceCase IS the CareSession — no parallel session entity.
 */
@Injectable()
export class SessionLifecycleService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly events: ConsultationEventsService,
  ) {}

  /**
   * Runs work with BOTH the RLS actor and the service context.
   * service_cases/conversations are actor-scoped (actor must be a case
   * participant); the service context is set for consistency.
   */
  private async withActor<T>(
    actorUserId: string,
    fn: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.dataSource.transaction(async (manager) => {
      await manager.query<Record<string, unknown>[]>(
        `SELECT set_config('app.user_id', $1, true),
                set_config('app.rls_service', $2, true)`,
        [actorUserId, 'consultation-lifecycle-ops'],
      );
      return fn(manager);
    });
  }

  /**
   * Start a session (transition ServiceCase to active).
   */
  async startSession(input: {
    serviceCaseId: string;
    actorUserId: string;
  }): Promise<Record<string, unknown>> {
    return this.withActor(input.actorUserId, async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM service_case.service_cases WHERE case_id = $1 FOR UPDATE`,
        [input.serviceCaseId],
      );
      if (rows.length === 0) {
        throw new NotFoundException('SERVICE_CASE_NOT_FOUND');
      }
      const serviceCase = rows[0];

      // Verify actor is participant
      const isPatient = serviceCase.patient_user_id === input.actorUserId;
      const isProvider =
        serviceCase.assigned_provider_user_id === input.actorUserId;
      if (!isPatient && !isProvider) {
        throw new ForbiddenException('NOT_SESSION_PARTICIPANT');
      }

      // Session must be in a startable state
      if (
        serviceCase.status === 'completed' ||
        serviceCase.status === 'cancelled'
      ) {
        throw new ConflictException('SESSION_ALREADY_ENDED');
      }

      // 'in_consultation' is the schema-valid status for a started session
      // (chk_service_cases_status). 'active' would violate the constraint.
      const updated = await manager.query<Record<string, unknown>[]>(
        `UPDATE service_case.service_cases
         SET status = 'in_consultation', updated_at = now()
         WHERE case_id = $1
         RETURNING *`,
        [input.serviceCaseId],
      );

      // Audit
      await this.audit.log({
        entityType: 'service_case',
        entityId: input.serviceCaseId,
        action: 'session.started',
        userId: input.actorUserId,
        entityManager: manager,
      });

      // Event
      const recipientId = isPatient
        ? serviceCase.assigned_provider_user_id
        : serviceCase.patient_user_id;
      if (recipientId) {
        await this.events.sessionStarted(manager, {
          caseId: input.serviceCaseId,
          recipientUserId: recipientId as string,
          sessionId: input.serviceCaseId,
        });
      }

      return unwrapRow(updated);
    });
  }

  /**
   * End a session and auto-close the conversation.
   */
  async endSession(input: {
    serviceCaseId: string;
    actorUserId: string;
    reason?: string;
  }): Promise<Record<string, unknown>> {
    return this.withActor(input.actorUserId, async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM service_case.service_cases WHERE case_id = $1 FOR UPDATE`,
        [input.serviceCaseId],
      );
      if (rows.length === 0) {
        throw new NotFoundException('SERVICE_CASE_NOT_FOUND');
      }
      const serviceCase = rows[0];

      // Verify actor is participant
      const isPatient = serviceCase.patient_user_id === input.actorUserId;
      const isProvider =
        serviceCase.assigned_provider_user_id === input.actorUserId;
      if (!isPatient && !isProvider) {
        throw new ForbiddenException('NOT_SESSION_PARTICIPANT');
      }

      if (serviceCase.status === 'completed') {
        throw new ConflictException('SESSION_ALREADY_ENDED');
      }

      // The provider_mutation_boundary trigger only allows providers to
      // transition to 'answered' (never directly to 'completed'). Patients
      // and admins may complete. Respect the existing security model:
      // provider ends the session as 'answered'; the patient/lifecycle
      // completes it via the workflow module.
      const targetStatus = isProvider ? 'answered' : 'completed';
      const updated = await manager.query<Record<string, unknown>[]>(
        `UPDATE service_case.service_cases
         SET status = $2, updated_at = now()
         WHERE case_id = $1
         RETURNING *`,
        [input.serviceCaseId, targetStatus],
      );

      // Auto-close all active conversations for this case.
      // 'open' is the legacy Phase 1-4 status and must be closed too.
      await manager.query(
        `UPDATE service_case.conversations
         SET status = 'CLOSED', closed_at = now(),
             close_reason = $2, updated_at = now()
         WHERE case_id = $1 AND status IN ('CREATED', 'ACTIVE', 'CLOSING', 'open')`,
        [input.serviceCaseId, input.reason ?? 'Session ended'],
      );

      // Audit
      await this.audit.log({
        entityType: 'service_case',
        entityId: input.serviceCaseId,
        action: 'session.ended',
        userId: input.actorUserId,
        payload: { reason: input.reason ?? 'Session ended' },
        entityManager: manager,
      });

      // Event
      const recipientId = isPatient
        ? serviceCase.assigned_provider_user_id
        : serviceCase.patient_user_id;
      if (recipientId) {
        await this.events.sessionEnded(manager, {
          caseId: input.serviceCaseId,
          recipientUserId: recipientId as string,
          sessionId: input.serviceCaseId,
        });
      }

      return unwrapRow(updated);
    });
  }

  /**
   * Get session status. Only participants (or admins) may read it.
   */
  async getSession(
    serviceCaseId: string,
    requesterUserId: string,
    requesterRole: string,
  ): Promise<Record<string, unknown>> {
    return this.withActor(requesterUserId, async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM service_case.service_cases WHERE case_id = $1`,
        [serviceCaseId],
      );
      if (rows.length === 0) {
        throw new NotFoundException('SERVICE_CASE_NOT_FOUND');
      }
      assertCaseReadAccess(rows[0], requesterUserId, requesterRole);
      return unwrapRow(rows);
    });
  }
}
