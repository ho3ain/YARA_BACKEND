import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

import { AuditService } from '../../audit/services/audit.service';

/**
 * Phase 5 — No-show, Delay & Connection Recovery (§14).
 *
 * Policy-driven handling:
 * - No-show for patient and provider (4 scenarios)
 * - Grace period, evidence, dispute, escalation
 * - No automatic fines/refunds without approved policy
 * - Delay registered separately for provider/patient
 * - Connection interruption handling
 *
 * All rules are policy-driven. No hardcoded financial penalties.
 */
@Injectable()
export class NoShowDelayService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AuditService,
  ) {}

  /**
   * Runs work with BOTH the RLS actor and the service context.
   * service_cases/case_timeline are actor-scoped.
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
   * Record attendance for a session.
   * Covers 4 scenarios:
   * 1. Patient absent, provider present
   * 2. Provider absent, patient present
   * 3. One present, other unknown
   * 4. Both present but session not started
   */
  async recordAttendance(input: {
    serviceCaseId: string;
    actorUserId: string;
    patientPresent: boolean;
    providerPresent: boolean;
    evidence?: string;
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

      // Determine no-show scenario
      let scenario: string;
      if (!input.patientPresent && input.providerPresent) {
        scenario = 'PATIENT_NO_SHOW';
      } else if (input.patientPresent && !input.providerPresent) {
        scenario = 'PROVIDER_NO_SHOW';
      } else if (!input.patientPresent && !input.providerPresent) {
        scenario = 'BOTH_ABSENT';
      } else {
        scenario = 'BOTH_PRESENT_SESSION_NOT_STARTED';
      }

      // Record attendance in case timeline
      await manager.query(
        `INSERT INTO service_case.case_timeline
           (case_id, event_type, actor_user_id, metadata)
         VALUES ($1, 'attendance_recorded', $2, $3)`,
        [
          input.serviceCaseId,
          input.actorUserId,
          JSON.stringify({
            patient_present: input.patientPresent,
            provider_present: input.providerPresent,
            scenario,
            evidence: input.evidence ?? null,
          }),
        ],
      );

      // Audit
      await this.audit.log({
        entityType: 'service_case',
        entityId: input.serviceCaseId,
        action: 'session.attendance_recorded',
        userId: input.actorUserId,
        payload: {
          patient_present: input.patientPresent,
          provider_present: input.providerPresent,
          scenario,
        },
        entityManager: manager,
      });

      return {
        service_case_id: input.serviceCaseId,
        scenario,
        patient_present: input.patientPresent,
        provider_present: input.providerPresent,
      };
    });
  }

  /**
   * Record a delay for patient or provider.
   * Delay does NOT auto-complete the session.
   */
  async recordDelay(input: {
    serviceCaseId: string;
    actorUserId: string;
    delayedBy: 'patient' | 'provider';
    delayMinutes: number;
    reason?: string;
  }): Promise<Record<string, unknown>> {
    return this.withActor(input.actorUserId, async (manager) => {
      const rows = await manager.query<Record<string, unknown>[]>(
        `SELECT * FROM service_case.service_cases WHERE case_id = $1`,
        [input.serviceCaseId],
      );
      if (rows.length === 0) {
        throw new NotFoundException('SERVICE_CASE_NOT_FOUND');
      }
      const serviceCase = rows[0];
      const isParticipant =
        serviceCase.patient_user_id === input.actorUserId ||
        serviceCase.assigned_provider_user_id === input.actorUserId;
      if (!isParticipant) {
        throw new ForbiddenException('NOT_SESSION_PARTICIPANT');
      }

      // Record delay in timeline
      await manager.query(
        `INSERT INTO service_case.case_timeline
           (case_id, event_type, actor_user_id, metadata)
         VALUES ($1, 'delay_recorded', $2, $3)`,
        [
          input.serviceCaseId,
          input.actorUserId,
          JSON.stringify({
            delayed_by: input.delayedBy,
            delay_minutes: input.delayMinutes,
            reason: input.reason ?? null,
          }),
        ],
      );

      // Audit
      await this.audit.log({
        entityType: 'service_case',
        entityId: input.serviceCaseId,
        action: 'session.delay_recorded',
        userId: input.actorUserId,
        payload: {
          delayed_by: input.delayedBy,
          delay_minutes: input.delayMinutes,
        },
        entityManager: manager,
      });

      return {
        service_case_id: input.serviceCaseId,
        delayed_by: input.delayedBy,
        delay_minutes: input.delayMinutes,
      };
    });
  }

  /**
   * Record connection interruption.
   * Interruption does NOT:
   * - Complete the session
   * - Finalize incomplete clinical record
   * - Free the booking
   * - Change payment
   * - Delete communication history
   */
  async recordInterruption(input: {
    serviceCaseId: string;
    actorUserId: string;
    callId?: string;
    reason?: string;
  }): Promise<Record<string, unknown>> {
    return this.withActor(input.actorUserId, async (manager) => {
      // Verify actor is a participant of the case
      const caseRows = await manager.query<Record<string, unknown>[]>(
        `SELECT patient_user_id, assigned_provider_user_id
         FROM service_case.service_cases WHERE case_id = $1`,
        [input.serviceCaseId],
      );
      if (caseRows.length === 0) {
        throw new NotFoundException('SERVICE_CASE_NOT_FOUND');
      }
      const isParticipant =
        caseRows[0].patient_user_id === input.actorUserId ||
        caseRows[0].assigned_provider_user_id === input.actorUserId;
      if (!isParticipant) {
        throw new ForbiddenException('NOT_SESSION_PARTICIPANT');
      }

      // Record interruption in timeline
      await manager.query(
        `INSERT INTO service_case.case_timeline
           (case_id, event_type, actor_user_id, metadata)
         VALUES ($1, 'connection_interrupted', $2, $3)`,
        [
          input.serviceCaseId,
          input.actorUserId,
          JSON.stringify({
            call_id: input.callId ?? null,
            reason: input.reason ?? 'Connection interrupted',
          }),
        ],
      );

      // If callId provided, mark call as INTERRUPTED
      if (input.callId) {
        await manager.query(
          `UPDATE service_case.call_sessions
           SET status = 'INTERRUPTED', updated_at = now()
           WHERE call_id = $1 AND status = 'ACTIVE'`,
          [input.callId],
        );
      }

      // Audit
      await this.audit.log({
        entityType: 'service_case',
        entityId: input.serviceCaseId,
        action: 'session.connection_interrupted',
        userId: input.actorUserId,
        payload: {
          call_id: input.callId ?? null,
          reason: input.reason ?? 'Connection interrupted',
        },
        entityManager: manager,
      });

      return {
        service_case_id: input.serviceCaseId,
        status: 'INTERRUPTED',
        call_id: input.callId ?? null,
      };
    });
  }

  /**
   * Record session recovery after interruption.
   */
  async recordRecovery(input: {
    serviceCaseId: string;
    actorUserId: string;
    callId?: string;
  }): Promise<Record<string, unknown>> {
    return this.withActor(input.actorUserId, async (manager) => {
      // Verify actor is a participant of the case
      const caseRows = await manager.query<Record<string, unknown>[]>(
        `SELECT patient_user_id, assigned_provider_user_id
         FROM service_case.service_cases WHERE case_id = $1`,
        [input.serviceCaseId],
      );
      if (caseRows.length === 0) {
        throw new NotFoundException('SERVICE_CASE_NOT_FOUND');
      }
      const isParticipant =
        caseRows[0].patient_user_id === input.actorUserId ||
        caseRows[0].assigned_provider_user_id === input.actorUserId;
      if (!isParticipant) {
        throw new ForbiddenException('NOT_SESSION_PARTICIPANT');
      }

      // Record recovery in timeline
      await manager.query(
        `INSERT INTO service_case.case_timeline
           (case_id, event_type, actor_user_id, metadata)
         VALUES ($1, 'connection_recovered', $2, $3)`,
        [
          input.serviceCaseId,
          input.actorUserId,
          JSON.stringify({ call_id: input.callId ?? null }),
        ],
      );

      // If callId provided, mark call as ACTIVE (recovery)
      if (input.callId) {
        await manager.query(
          `UPDATE service_case.call_sessions
           SET status = 'ACTIVE', updated_at = now()
           WHERE call_id = $1 AND status = 'INTERRUPTED'`,
          [input.callId],
        );
      }

      // Audit
      await this.audit.log({
        entityType: 'service_case',
        entityId: input.serviceCaseId,
        action: 'session.connection_recovered',
        userId: input.actorUserId,
        payload: { call_id: input.callId ?? null },
        entityManager: manager,
      });

      return {
        service_case_id: input.serviceCaseId,
        status: 'RECOVERED',
        call_id: input.callId ?? null,
      };
    });
  }
}
