import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

import {
  assertCaseReadAccess,
  assertCallSessionTransition,
  unwrapRow,
} from '../consultation.constants';
import { AuditService } from '../../audit/services/audit.service';
import { ConsultationEventsService } from './consultation-events.service';
import { CallTokenService } from './rtc-adapter.interface';

/**
 * CallSession service — foundation only.
 *
 * No real RTC, no recording, no vendor selection.
 * Adapter interface for future RTC provider integration.
 * Recording is hardcoded disabled.
 */
@Injectable()
export class CallSessionService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly events: ConsultationEventsService,
    private readonly tokens: CallTokenService,
  ) {}

  /**
   * Runs work with BOTH the RLS actor and the service context.
   * service_cases is actor-scoped; call_sessions is service-context
   * scoped. Both settings are required.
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

  async create(input: {
    serviceCaseId: string;
    careRequestId?: string;
    careAssignmentId?: string;
    initiatorUserId: string;
    callType: 'AUDIO' | 'VIDEO';
  }): Promise<Record<string, unknown>> {
    return this.withActor(input.initiatorUserId, async (manager) => {
      // Verify service case exists and initiator is participant
      const caseRows = await manager.query<Record<string, unknown>[]>(
        `SELECT case_id, patient_user_id, assigned_provider_user_id, status
         FROM service_case.service_cases WHERE case_id = $1`,
        [input.serviceCaseId],
      );
      if (caseRows.length === 0) {
        throw new NotFoundException('SERVICE_CASE_NOT_FOUND');
      }
      const serviceCase = caseRows[0];
      const isPatient = serviceCase.patient_user_id === input.initiatorUserId;
      const isProvider =
        serviceCase.assigned_provider_user_id === input.initiatorUserId;
      if (!isPatient && !isProvider) {
        throw new ForbiddenException('NOT_SESSION_PARTICIPANT');
      }
      if (
        serviceCase.status === 'completed' ||
        serviceCase.status === 'cancelled'
      ) {
        throw new ConflictException('SESSION_ENDED');
      }

      const rows = await manager.query<Record<string, unknown>[]>(
        `INSERT INTO service_case.call_sessions
           (service_case_id, care_request_id, care_assignment_id,
            initiator_user_id, call_type, status, recording_enabled)
         VALUES ($1, $2, $3, $4, $5, 'CREATED', false)
         RETURNING *`,
        [
          input.serviceCaseId,
          input.careRequestId ?? null,
          input.careAssignmentId ?? null,
          input.initiatorUserId,
          input.callType,
        ],
      );
      const call = unwrapRow(rows);

      // Generate short-lived token for initiator
      const tokenData = this.tokens.generateCallToken({
        callId: call.call_id as string,
        participantUserId: input.initiatorUserId,
        expiresInSeconds: 300,
      });

      // Audit
      await this.audit.log({
        entityType: 'call_session',
        entityId: call.call_id as string,
        action: 'call.created',
        userId: input.initiatorUserId,
        payload: { call_type: input.callType },
        entityManager: manager,
      });

      // Event
      const recipientId = isPatient
        ? serviceCase.assigned_provider_user_id
        : serviceCase.patient_user_id;
      if (recipientId) {
        await this.events.callCreated(manager, {
          caseId: input.serviceCaseId,
          recipientUserId: recipientId as string,
          callId: call.call_id as string,
          callType: input.callType,
        });
      }

      return {
        ...call,
        token: tokenData.token,
        token_expires_at: tokenData.expiresAt,
      };
    });
  }

  async transition(input: {
    callId: string;
    to: string;
    actorUserId: string;
    failureReason?: string;
  }): Promise<Record<string, unknown>> {
    return this.withActor(input.actorUserId, async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM service_case.call_sessions WHERE call_id = $1 FOR UPDATE`,
        [input.callId],
      );
      if (rows.length === 0) {
        throw new NotFoundException('CALL_SESSION_NOT_FOUND');
      }
      const call = unwrapRow(rows);

      // Verify actor is participant
      const caseRows = await manager.query<Record<string, unknown>[]>(
        `SELECT patient_user_id, assigned_provider_user_id
         FROM service_case.service_cases WHERE case_id = $1`,
        [call.service_case_id],
      );
      const serviceCase = caseRows[0];
      const isPatient = serviceCase.patient_user_id === input.actorUserId;
      const isProvider =
        serviceCase.assigned_provider_user_id === input.actorUserId;
      if (!isPatient && !isProvider) {
        throw new ForbiddenException('NOT_SESSION_PARTICIPANT');
      }

      assertCallSessionTransition(
        call.status as
          | 'CREATED'
          | 'PREPARING'
          | 'READY'
          | 'ACTIVE'
          | 'INTERRUPTED'
          | 'ENDED'
          | 'CANCELLED'
          | 'FAILED',
        input.to as
          | 'CREATED'
          | 'PREPARING'
          | 'READY'
          | 'ACTIVE'
          | 'INTERRUPTED'
          | 'ENDED'
          | 'CANCELLED'
          | 'FAILED',
      );

      const setClauses = [`status = $2`, `updated_at = now()`];
      const params: unknown[] = [input.callId, input.to];

      if (input.to === 'ACTIVE' && !call.started_at) {
        setClauses.push(`started_at = now()`);
      }
      if (input.to === 'ENDED' || input.to === 'CANCELLED') {
        setClauses.push(`ended_at = now()`);
      }
      if (input.failureReason) {
        setClauses.push(`failure_reason = $${params.length + 1}`);
        params.push(input.failureReason);
      }

      const updated = await manager.query<Record<string, unknown>[]>(
        `UPDATE service_case.call_sessions
         SET ${setClauses.join(', ')}
         WHERE call_id = $1
         RETURNING *`,
        params,
      );

      // Audit
      await this.audit.log({
        entityType: 'call_session',
        entityId: input.callId,
        action: `call.${input.to.toLowerCase()}`,
        userId: input.actorUserId,
        payload: { from: call.status, to: input.to },
        entityManager: manager,
      });

      // Events
      const recipientId = isPatient
        ? serviceCase.assigned_provider_user_id
        : serviceCase.patient_user_id;
      if (recipientId) {
        if (input.to === 'ACTIVE') {
          await this.events.callStarted(manager, {
            caseId: call.service_case_id as string,
            recipientUserId: recipientId as string,
            callId: input.callId,
          });
        } else if (input.to === 'ENDED') {
          await this.events.callEnded(manager, {
            caseId: call.service_case_id as string,
            recipientUserId: recipientId as string,
            callId: input.callId,
          });
        } else if (input.to === 'FAILED') {
          await this.events.callFailed(manager, {
            caseId: call.service_case_id as string,
            recipientUserId: recipientId as string,
            callId: input.callId,
            reason: input.failureReason ?? 'Unknown',
          });
        }
      }

      return unwrapRow(updated);
    });
  }

  async getById(
    callId: string,
    requesterUserId: string,
    requesterRole: string,
  ): Promise<Record<string, unknown>> {
    return this.withActor(requesterUserId, async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM service_case.call_sessions WHERE call_id = $1`,
        [callId],
      );
      if (rows.length === 0) {
        throw new NotFoundException('CALL_SESSION_NOT_FOUND');
      }
      const caseRows = await manager.query<Record<string, unknown>[]>(
        `SELECT patient_user_id, assigned_provider_user_id
         FROM service_case.service_cases WHERE case_id = $1`,
        [rows[0].service_case_id],
      );
      if (caseRows.length === 0) {
        throw new NotFoundException('SERVICE_CASE_NOT_FOUND');
      }
      assertCaseReadAccess(caseRows[0], requesterUserId, requesterRole);
      return unwrapRow(rows);
    });
  }

  async listForCase(
    serviceCaseId: string,
    requesterUserId: string,
    requesterRole: string,
  ): Promise<Record<string, unknown>[]> {
    return this.withActor(requesterUserId, async (manager) => {
      const caseRows = await manager.query<Record<string, unknown>[]>(
        `SELECT patient_user_id, assigned_provider_user_id
         FROM service_case.service_cases WHERE case_id = $1`,
        [serviceCaseId],
      );
      if (caseRows.length === 0) {
        throw new NotFoundException('SERVICE_CASE_NOT_FOUND');
      }
      assertCaseReadAccess(caseRows[0], requesterUserId, requesterRole);
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM service_case.call_sessions
         WHERE service_case_id = $1
         ORDER BY created_at DESC`,
        [serviceCaseId],
      );
      return rows;
    });
  }
}
