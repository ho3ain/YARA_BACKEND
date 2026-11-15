import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

import {
  CONTINUITY_OPS_SERVICE,
  assertFollowUpTransition,
  assertReferralTransition,
  unwrapRow,
} from '../consultation.constants';
import { AuditService } from '../../audit/services/audit.service';
import { ConsultationEventsService } from './consultation-events.service';

/**
 * Continuity service — Referral, FollowUp, CareJourney.
 *
 * Referral requires explicit patient consent for information transfer.
 * FollowUp does NOT auto-create new consultation/booking.
 * CareJourney is a read model, not a parallel clinical record.
 */
@Injectable()
export class ContinuityService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly audit: AuditService,
    private readonly events: ConsultationEventsService,
  ) {}

  /**
   * Runs work with BOTH the RLS actor and a service context.
   * Pre-existing service_case tables are actor-scoped; continuity.* is
   * service-context scoped. Both settings are required.
   */
  private async withActor<T>(
    actorUserId: string,
    service: string,
    fn: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    return this.dataSource.transaction(async (manager) => {
      await manager.query<Record<string, unknown>[]>(
        `SELECT set_config('app.user_id', $1, true),
                set_config('app.rls_service', $2, true)`,
        [actorUserId, service],
      );
      return fn(manager);
    });
  }

  // ── Referral ─────────────────────────────────────────────────────────

  async createReferral(input: {
    caseId: string;
    actorUserId: string;
    targetDomain: string;
    targetProviderUserId?: string;
    priority?: string;
    summary?: string;
    requiredDocuments?: string;
  }): Promise<Record<string, unknown>> {
    return this.withActor(
      input.actorUserId,
      'consultation-lifecycle-ops',
      async (manager) => {
        // Verify case exists and actor is assigned provider
        const caseRows = await manager.query<Record<string, unknown>[]>(
          `SELECT case_id, assigned_provider_user_id, patient_user_id
         FROM service_case.service_cases WHERE case_id = $1`,
          [input.caseId],
        );
        if (caseRows.length === 0) {
          throw new NotFoundException('SERVICE_CASE_NOT_FOUND');
        }
        const serviceCase = caseRows[0];
        if (serviceCase.assigned_provider_user_id !== input.actorUserId) {
          throw new ForbiddenException('NOT_ASSIGNED_PROVIDER');
        }

        // reason and policy_version are NOT NULL in the schema (Phase 1-4).
        const reason = (input.summary ?? 'Referral').slice(0, 200);
        const rows = await manager.query<Record<string, unknown>[]>(
          `INSERT INTO service_case.case_referrals
           (case_id, actor_user_id, target_domain, target_provider_user_id,
            priority, summary, required_documents, status,
            reason, permitted_data, policy_version)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'DRAFT', $8, '{}'::jsonb, $9)
         RETURNING *`,
          [
            input.caseId,
            input.actorUserId,
            input.targetDomain,
            input.targetProviderUserId ?? null,
            input.priority ?? 'routine',
            input.summary ?? null,
            input.requiredDocuments ?? null,
            reason,
            'referral-policy-v1',
          ],
        );
        const referral = unwrapRow(rows);

        // Audit
        await this.audit.log({
          entityType: 'referral',
          entityId: referral.referral_id as string,
          action: 'referral.created',
          userId: input.actorUserId,
          payload: { target_domain: input.targetDomain },
          entityManager: manager,
        });

        // Event
        await this.events.referralCreated(manager, {
          caseId: input.caseId,
          recipientUserId: serviceCase.patient_user_id as string,
          referralId: referral.referral_id as string,
          targetDomain: input.targetDomain,
        });

        return referral;
      },
    );
  }

  async transitionReferral(input: {
    referralId: string;
    to: string;
    actorUserId: string;
    consentId?: string;
  }): Promise<Record<string, unknown>> {
    return this.withActor(
      input.actorUserId,
      'consultation-lifecycle-ops',
      async (manager) => {
        const rows = await manager.query<Record<string, unknown>[]>(
          `SELECT * FROM service_case.case_referrals WHERE referral_id = $1 FOR UPDATE`,
          [input.referralId],
        );
        if (rows.length === 0) {
          throw new NotFoundException('REFERRAL_NOT_FOUND');
        }
        const referral = unwrapRow(rows);

        // Verify actor is provider or patient (for consent)
        const caseRows = await manager.query<Record<string, unknown>[]>(
          `SELECT patient_user_id, assigned_provider_user_id
         FROM service_case.service_cases WHERE case_id = $1`,
          [referral.case_id],
        );
        const serviceCase = caseRows[0];
        const isPatient = serviceCase.patient_user_id === input.actorUserId;
        const isProvider =
          serviceCase.assigned_provider_user_id === input.actorUserId;
        if (!isPatient && !isProvider) {
          throw new ForbiddenException('NOT_REFERRAL_PARTICIPANT');
        }

        // Consent required for READY_FOR_TRANSFER — must be a real, granted,
        // unexpired consent belonging to this case's patient.
        if (input.to === 'READY_FOR_TRANSFER') {
          if (!input.consentId) {
            throw new ConflictException('CONSENT_REQUIRED');
          }
          const consentRows = await manager.query<Record<string, unknown>[]>(
            `SELECT consent_id, case_id, patient_user_id, status, expires_at
           FROM service_case.case_consents WHERE consent_id = $1`,
            [input.consentId],
          );
          if (consentRows.length === 0) {
            throw new ConflictException('CONSENT_INVALID');
          }
          const consent = consentRows[0];
          if (
            consent.status !== 'granted' ||
            consent.case_id !== referral.case_id ||
            consent.patient_user_id !== serviceCase.patient_user_id ||
            new Date(consent.expires_at as string).getTime() <= Date.now()
          ) {
            throw new ConflictException('CONSENT_INVALID');
          }
        }

        // Re-validate consent at SENT — it may have been revoked after
        // READY_FOR_TRANSFER.
        if (input.to === 'SENT' && referral.consent_id) {
          const consentRows = await manager.query<Record<string, unknown>[]>(
            `SELECT status, expires_at FROM service_case.case_consents
           WHERE consent_id = $1`,
            [referral.consent_id],
          );
          const consent = consentRows[0];
          if (
            !consent ||
            consent.status !== 'granted' ||
            new Date(consent.expires_at as string).getTime() <= Date.now()
          ) {
            throw new ConflictException('CONSENT_INVALID');
          }
        }

        assertReferralTransition(
          referral.status as
            | 'DRAFT'
            | 'PENDING_CONSENT'
            | 'READY_FOR_TRANSFER'
            | 'SENT'
            | 'ACCEPTED'
            | 'REJECTED'
            | 'EXPIRED'
            | 'COMPLETED'
            | 'CANCELLED',
          input.to as
            | 'DRAFT'
            | 'PENDING_CONSENT'
            | 'READY_FOR_TRANSFER'
            | 'SENT'
            | 'ACCEPTED'
            | 'REJECTED'
            | 'EXPIRED'
            | 'COMPLETED'
            | 'CANCELLED',
        );

        const setClauses = [`status = $2`];
        const params: unknown[] = [input.referralId, input.to];

        if (input.consentId) {
          setClauses.push(`consent_id = $${params.length + 1}`);
          params.push(input.consentId);
        }

        const updated = await manager.query<Record<string, unknown>[]>(
          `UPDATE service_case.case_referrals
         SET ${setClauses.join(', ')}
         WHERE referral_id = $1
         RETURNING *`,
          params,
        );

        // Audit
        await this.audit.log({
          entityType: 'referral',
          entityId: input.referralId,
          action: `referral.${input.to.toLowerCase()}`,
          userId: input.actorUserId,
          payload: { from: referral.status, to: input.to },
          entityManager: manager,
        });

        // Events
        const recipientId = isPatient
          ? serviceCase.assigned_provider_user_id
          : serviceCase.patient_user_id;
        if (recipientId) {
          if (input.to === 'SENT') {
            await this.events.referralSent(manager, {
              caseId: referral.case_id as string,
              recipientUserId: recipientId as string,
              referralId: input.referralId,
            });
          } else if (input.to === 'ACCEPTED') {
            await this.events.referralAccepted(manager, {
              caseId: referral.case_id as string,
              recipientUserId: recipientId as string,
              referralId: input.referralId,
            });
          } else if (input.to === 'REJECTED') {
            await this.events.referralRejected(manager, {
              caseId: referral.case_id as string,
              recipientUserId: recipientId as string,
              referralId: input.referralId,
            });
          } else if (input.to === 'COMPLETED') {
            await this.events.referralCompleted(manager, {
              caseId: referral.case_id as string,
              recipientUserId: recipientId as string,
              referralId: input.referralId,
            });
          }
        }

        return unwrapRow(updated);
      },
    );
  }

  // ── FollowUp ─────────────────────────────────────────────────────────

  async createFollowUp(input: {
    serviceCaseId: string;
    careRequestId?: string;
    clinicalRecordId?: string;
    createdBy: string;
    followUpType: string;
    scheduledFor?: string;
    notes?: string;
  }): Promise<Record<string, unknown>> {
    return this.withActor(
      input.createdBy,
      'consultation-lifecycle-ops',
      async (manager) => {
        // Only the assigned provider of the case may create a follow-up.
        const caseRows = await manager.query<Record<string, unknown>[]>(
          `SELECT assigned_provider_user_id FROM service_case.service_cases
         WHERE case_id = $1`,
          [input.serviceCaseId],
        );
        if (caseRows.length === 0) {
          throw new NotFoundException('SERVICE_CASE_NOT_FOUND');
        }
        if (caseRows[0].assigned_provider_user_id !== input.createdBy) {
          throw new ForbiddenException('NOT_ASSIGNED_PROVIDER');
        }

        const rows = await manager.query<Record<string, unknown>[]>(
          `INSERT INTO service_case.follow_ups
           (service_case_id, care_request_id, clinical_record_id,
            created_by, follow_up_type, scheduled_for, notes, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'SCHEDULED')
         RETURNING *`,
          [
            input.serviceCaseId,
            input.careRequestId ?? null,
            input.clinicalRecordId ?? null,
            input.createdBy,
            input.followUpType,
            input.scheduledFor ?? null,
            input.notes ?? null,
          ],
        );
        const followUp = unwrapRow(rows);

        // Audit
        await this.audit.log({
          entityType: 'follow_up',
          entityId: followUp.follow_up_id as string,
          action: 'follow_up.created',
          userId: input.createdBy,
          payload: { follow_up_type: input.followUpType },
          entityManager: manager,
        });

        // Event — FOLLOW_UP_CREATED
        await this.events.followUpCreated(manager, {
          caseId: input.serviceCaseId,
          recipientUserId: input.createdBy,
          followUpId: followUp.follow_up_id as string,
          followUpType: input.followUpType,
        });

        return followUp;
      },
    );
  }

  async transitionFollowUp(input: {
    followUpId: string;
    to: string;
    actorUserId: string;
  }): Promise<Record<string, unknown>> {
    return this.withActor(
      input.actorUserId,
      'consultation-lifecycle-ops',
      async (manager) => {
        const rows = await manager.query<Record<string, unknown>[]>(
          `SELECT * FROM service_case.follow_ups WHERE follow_up_id = $1 FOR UPDATE`,
          [input.followUpId],
        );
        if (rows.length === 0) {
          throw new NotFoundException('FOLLOW_UP_NOT_FOUND');
        }
        const followUp = unwrapRow(rows);

        // Only the assigned provider of the follow-up's case may transition it.
        const caseRows = await manager.query<Record<string, unknown>[]>(
          `SELECT assigned_provider_user_id FROM service_case.service_cases
         WHERE case_id = $1`,
          [followUp.service_case_id],
        );
        if (
          caseRows.length === 0 ||
          caseRows[0].assigned_provider_user_id !== input.actorUserId
        ) {
          throw new ForbiddenException('NOT_ASSIGNED_PROVIDER');
        }

        assertFollowUpTransition(
          followUp.status as
            'SCHEDULED' | 'PENDING' | 'COMPLETED' | 'CANCELLED',
          input.to as 'SCHEDULED' | 'PENDING' | 'COMPLETED' | 'CANCELLED',
        );

        const setClauses = [`status = $2`];
        const params: unknown[] = [input.followUpId, input.to];

        if (input.to === 'COMPLETED') {
          setClauses.push(`completed_at = now()`);
        }

        const updated = await manager.query<Record<string, unknown>[]>(
          `UPDATE service_case.follow_ups
         SET ${setClauses.join(', ')}
         WHERE follow_up_id = $1
         RETURNING *`,
          params,
        );

        // Audit
        await this.audit.log({
          entityType: 'follow_up',
          entityId: input.followUpId,
          action: `follow_up.${input.to.toLowerCase()}`,
          userId: input.actorUserId,
          payload: { from: followUp.status, to: input.to },
          entityManager: manager,
        });

        return unwrapRow(updated);
      },
    );
  }

  // ── Consent ────────────────────────────────────────────────────────

  async createConsent(input: {
    caseId: string;
    patientUserId: string;
    purpose: string;
    recipientUserId?: string;
    expiresAt?: string;
    scopes?: string[];
  }): Promise<Record<string, unknown>> {
    return this.withActor(
      input.patientUserId,
      'consultation-lifecycle-ops',
      async (manager) => {
        // Verify patient is case participant
        const caseRows = await manager.query<Record<string, unknown>[]>(
          `SELECT patient_user_id FROM service_case.service_cases WHERE case_id = $1`,
          [input.caseId],
        );
        if (caseRows.length === 0) {
          throw new NotFoundException('SERVICE_CASE_NOT_FOUND');
        }
        if (caseRows[0].patient_user_id !== input.patientUserId) {
          throw new ForbiddenException('NOT_CASE_PATIENT');
        }

        // policy_version, scopes, and expires_at are NOT NULL in the schema (Phase 1-4).
        // Default expiry: 90 days when the caller does not specify one.
        const expiresAt =
          input.expiresAt ??
          new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();
        const scopes = input.scopes ?? ['referral_transfer', 'messages'];
        // Note: case_consents has no recipient_user_id column (Phase 1-4
        // schema). The recipient scope is carried by purpose; the input
        // field is accepted for API compatibility.
        void input.recipientUserId;
        const rows = await manager.query<Record<string, unknown>[]>(
          `INSERT INTO service_case.case_consents
           (case_id, patient_user_id, purpose, scopes, status,
            expires_at, policy_version)
         VALUES ($1, $2, $3, $4, 'granted', $5, $6)
         RETURNING *`,
          [
            input.caseId,
            input.patientUserId,
            input.purpose,
            scopes,
            expiresAt,
            'consent-policy-v1',
          ],
        );
        const consent = unwrapRow(rows);

        // Audit
        await this.audit.log({
          entityType: 'consent',
          entityId: consent.consent_id as string,
          action: 'consent.granted',
          userId: input.patientUserId,
          payload: { purpose: input.purpose },
          entityManager: manager,
        });

        // Event
        await this.events.consentGranted(manager, {
          caseId: input.caseId,
          recipientUserId: input.patientUserId,
          consentId: consent.consent_id as string,
          purpose: input.purpose,
        });

        return consent;
      },
    );
  }

  async revokeConsent(input: {
    consentId: string;
    patientUserId: string;
  }): Promise<Record<string, unknown>> {
    return this.withActor(
      input.patientUserId,
      'consultation-lifecycle-ops',
      async (manager) => {
        const rows = await manager.query<Record<string, unknown>[]>(
          `SELECT * FROM service_case.case_consents WHERE consent_id = $1 FOR UPDATE`,
          [input.consentId],
        );
        if (rows.length === 0) {
          throw new NotFoundException('CONSENT_NOT_FOUND');
        }
        const consent = unwrapRow(rows);
        if (consent.patient_user_id !== input.patientUserId) {
          throw new ForbiddenException('NOT_CONSENT_OWNER');
        }

        const updated = await manager.query<Record<string, unknown>[]>(
          `UPDATE service_case.case_consents
         SET status = 'revoked', revoked_at = now()
         WHERE consent_id = $1
         RETURNING *`,
          [input.consentId],
        );

        // Audit
        await this.audit.log({
          entityType: 'consent',
          entityId: input.consentId,
          action: 'consent.revoked',
          userId: input.patientUserId,
          entityManager: manager,
        });

        // Event
        await this.events.consentRevoked(manager, {
          caseId: consent.case_id as string,
          recipientUserId: input.patientUserId,
          consentId: input.consentId,
        });

        return unwrapRow(updated);
      },
    );
  }

  // ── CareJourney ──────────────────────────────────────────────────────

  /**
   * Reads a patient's care journey. A patient may read only their own
   * journey; a provider may read it only if they are the assigned provider
   * on at least one case with that patient; admins may read any journey.
   */
  async getJourney(
    patientUserId: string,
    requesterUserId: string,
    requesterRole: string,
  ): Promise<Record<string, unknown>[]> {
    if (requesterRole !== 'admin' && requesterRole !== 'super_admin') {
      if (requesterUserId === patientUserId) {
        // Patient reading their own journey — allowed.
      } else {
        const linked = await this.withActor(
          requesterUserId,
          'consultation-lifecycle-ops',
          async (manager) => {
            const rows = await manager.query<Record<string, unknown>[]>(
              `SELECT 1 FROM service_case.service_cases
             WHERE patient_user_id = $1 AND assigned_provider_user_id = $2
             LIMIT 1`,
              [patientUserId, requesterUserId],
            );
            return rows.length > 0;
          },
        );
        if (!linked) {
          throw new ForbiddenException('NOT_JOURNEY_PARTICIPANT');
        }
      }
    }
    return this.withActor(
      requesterUserId,
      CONTINUITY_OPS_SERVICE,
      async (manager) => {
        const rows = await manager.query<Record<string, unknown>[]>(
          `SELECT * FROM continuity.care_journeys
         WHERE patient_user_id = $1
         ORDER BY created_at DESC`,
          [patientUserId],
        );
        return rows;
      },
    );
  }

  async createJourney(input: {
    patientUserId: string;
    actorUserId: string;
    careRequestId?: string;
    serviceCaseId?: string;
    journeyType?: string;
    summary?: Record<string, unknown>;
  }): Promise<Record<string, unknown>> {
    return this.withActor(
      input.actorUserId,
      CONTINUITY_OPS_SERVICE,
      async (manager) => {
        const rows = await manager.query<Record<string, unknown>[]>(
          `INSERT INTO continuity.care_journeys
           (patient_user_id, care_request_id, service_case_id,
            journey_type, summary)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
          [
            input.patientUserId,
            input.careRequestId ?? null,
            input.serviceCaseId ?? null,
            input.journeyType ?? 'CONSULTATION',
            JSON.stringify(input.summary ?? {}),
          ],
        );
        return unwrapRow(rows);
      },
    );
  }
}
