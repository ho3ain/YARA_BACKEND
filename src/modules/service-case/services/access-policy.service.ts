import { currentProviderAuthorityWithin } from '../../security/services/provider-authority.service';
import { ForbiddenException, Injectable } from '@nestjs/common';

import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../../auth/enums/user-role.enum';
import { MESSAGE_WRITABLE_STATUSES, isTerminal } from '../constants';
import { EntityManager } from 'typeorm';
import { User } from '../../../entities/auth/user.entity';
import { CaseConsent, ServiceCase } from '../entities/service-case.entity';
import { ServicePolicy } from '../entities/service-catalog.entity';
import { isActiveCaseConsent } from './consent-boundary.service';

export type CaseAccessOperation =
  | 'read'
  | 'read_clinical'
  | 'write_draft'
  | 'message'
  | 'upload'
  | 'download'
  | 'cancel'
  | 'consent'
  | 'feedback'
  | 'provider_read'
  | 'provider_write'
  | 'admin_metadata';

export interface AccessDecision {
  allowed: boolean;
  reason: string;
}

export interface AccessEvidence {
  /** A live, case-scoped, unexpired and unrevoked consent, when required. */
  consentActive?: boolean;
  /** Active assignment offer for the provider, when required. */
  offerActive?: boolean;
}

export const CASE_ADMIN_PERMISSION = 'service_case.admin.manage';

/**
 * Single application-level authorization choke point (RLS is the second
 * layer). Every read/write of a case, conversation, message or attachment
 * passes through here. Fail closed by default.
 */
@Injectable()
export class CaseAccessPolicyService {
  /** Clinical disclosure/write boundary. The operation-to-scope mapping is
   * supplied by the active consent policy; no question/file legal purpose is
   * invented here. Missing/ambiguous/currently unapproved configuration fails
   * closed. Policy and grant locks make revocation serialize with disclosure.
   * Caller must keep this manager transaction until response materialization. */
  async requireClinicalAccess(
    manager: EntityManager,
    actor: AuthenticatedUser,
    serviceCase: ServiceCase,
    operation: 'question' | 'messages' | 'attachments',
    options: { requireAssignment?: boolean } = {},
  ): Promise<void> {
    const professional =
      actor.role === UserRole.PHARMACIST || actor.role === UserRole.DOCTOR;
    const liveCase = professional
      ? await manager.getRepository(ServiceCase).findOne({
          where: { case_id: serviceCase.case_id },
          lock: { mode: 'pessimistic_read' },
        })
      : serviceCase;
    if (
      !liveCase ||
      liveCase.patient_user_id !== serviceCase.patient_user_id ||
      liveCase.owner_user_id !== serviceCase.owner_user_id
    )
      throw new ForbiddenException('CASE_AUTHORITY_CHANGED');
    if (options.requireAssignment !== false) {
      const decision = this.decide(actor, liveCase, 'read_clinical', {
        consentActive: true,
      });
      if (!decision.allowed) throw new ForbiddenException(decision.reason);
    }
    if (!professional) return;
    const account = await manager.getRepository(User).findOne({
      where: {
        user_id: actor.user_id,
        status: 'active',
        role: actor.role,
      },
      lock: { mode: 'pessimistic_read' },
    });
    if (!account)
      throw new ForbiddenException(
        actor.role === UserRole.PHARMACIST
          ? 'ACTIVE_PHARMACIST_ACCOUNT_REQUIRED'
          : 'ACTIVE_DOCTOR_ACCOUNT_REQUIRED',
      );
    if (
      !liveCase.service_type_id ||
      !(await currentProviderAuthorityWithin(
        manager,
        actor.user_id,
        liveCase.service_type_id,
      ))
    )
      throw new ForbiddenException('CURRENT_SERVICE_AUTHORIZATION_REQUIRED');
    const now = new Date();
    const policies = (
      await manager.getRepository(ServicePolicy).find({
        where: { domain: liveCase.domain, key: 'consent', active: true },
        lock: { mode: 'pessimistic_read' },
      })
    ).filter((p) => !p.effective_from || new Date(p.effective_from) <= now);
    if (policies.length !== 1)
      throw new ForbiddenException('CONSENT_POLICY_MISSING_OR_AMBIGUOUS');
    const policy = policies[0];
    if (
      process.env.NODE_ENV === 'production' &&
      policy.approval_status !== 'legal_approved'
    )
      throw new ForbiddenException('CONSENT_POLICY_NOT_LEGALLY_APPROVED');
    const record = (value: unknown): value is Record<string, unknown> =>
      typeof value === 'object' && value !== null && !Array.isArray(value);
    const mapping = policy.config.clinical_operation_scopes;
    const purposes = policy.config.approved_purposes;
    const version = policy.config.policy_version;
    if (
      !record(mapping) ||
      typeof mapping[operation] !== 'string' ||
      !record(purposes) ||
      typeof version !== 'string' ||
      !version
    )
      throw new ForbiddenException('CLINICAL_CONSENT_SCOPE_NOT_CONFIGURED');
    const requiredScope = mapping[operation];
    if (/health.?record/i.test(requiredScope))
      throw new ForbiddenException('HEALTH_RECORD_ACCESS_OUT_OF_SCOPE');
    const grants = await manager.getRepository(CaseConsent).find({
      where: {
        case_id: liveCase.case_id,
        patient_user_id: liveCase.patient_user_id ?? liveCase.owner_user_id,
        status: 'granted',
        policy_version: version,
      },
      lock: { mode: 'pessimistic_read' },
    });
    const applicable = grants.filter((g) => {
      const purpose = purposes[g.purpose];
      if (!record(purpose) || !Array.isArray(purpose.scopes)) return false;
      const allowedScopes = purpose.scopes as unknown[];
      return (
        isActiveCaseConsent(g, new Date()) &&
        g.scopes.includes(requiredScope) &&
        g.approved_purpose_version === version &&
        g.consent_text_version === purpose.text_version &&
        allowedScopes.includes(requiredScope) &&
        g.scopes.every((s) => allowedScopes.includes(s))
      );
    });
    if (applicable.length !== 1)
      throw new ForbiddenException('CURRENT_CASE_SCOPED_CONSENT_REQUIRED');
  }

  decide(
    actor: AuthenticatedUser,
    serviceCase: ServiceCase,
    operation: CaseAccessOperation,
    evidence: AccessEvidence = {},
  ): AccessDecision {
    const isOwner =
      actor.user_id === serviceCase.owner_user_id ||
      actor.user_id === serviceCase.patient_user_id;
    const isAssignedProvider =
      actor.user_id === serviceCase.assigned_provider_user_id;

    // Consolidated owner document section 6: messages/files remain visible for
    // 72h after closure, then access is revoked for BOTH parties. Server time
    // only; an explicitly recorded expiry is required so legacy rows are not
    // silently changed by an application upgrade.
    if (
      (operation === 'read' ||
        operation === 'read_clinical' ||
        operation === 'download') &&
      serviceCase.access_expires_at &&
      new Date() > new Date(serviceCase.access_expires_at)
    ) {
      return { allowed: false, reason: 'ACCESS_WINDOW_EXPIRED' };
    }

    if (operation === 'admin_metadata') {
      return actor.permissions?.includes(CASE_ADMIN_PERMISSION) &&
        (actor.role === UserRole.ADMIN || actor.role === UserRole.SUPER_ADMIN)
        ? { allowed: true, reason: 'ADMIN_PERMISSION' }
        : { allowed: false, reason: 'ADMIN_PERMISSION_REQUIRED' };
    }

    // A professional role alone never grants access: assignment is mandatory.
    if (actor.role === UserRole.PHARMACIST || actor.role === UserRole.DOCTOR) {
      if (!isAssignedProvider) {
        return { allowed: false, reason: 'PROVIDER_NOT_ASSIGNED' };
      }
      if (operation === 'read_clinical') {
        return evidence.consentActive === true
          ? { allowed: true, reason: 'CASE_SCOPED_CONSENT' }
          : { allowed: false, reason: 'CONSENT_REQUIRED' };
      }
      if (
        operation === 'cancel' ||
        operation === 'consent' ||
        operation === 'feedback'
      ) {
        return { allowed: false, reason: 'PATIENT_ONLY_OPERATION' };
      }
      if (operation === 'write_draft') {
        return { allowed: false, reason: 'DRAFT_IS_OWNER_ONLY' };
      }
      if (
        operation === 'provider_write' ||
        operation === 'message' ||
        operation === 'upload'
      ) {
        return MESSAGE_WRITABLE_STATUSES.includes(serviceCase.status)
          ? { allowed: true, reason: 'ASSIGNED_PROVIDER_IN_OPEN_CASE' }
          : { allowed: false, reason: 'CASE_NOT_OPEN_FOR_WRITES' };
      }
      if (
        operation === 'provider_read' ||
        operation === 'read' ||
        operation === 'download'
      ) {
        return { allowed: true, reason: 'ASSIGNED_PROVIDER' };
      }
      return { allowed: false, reason: 'OPERATION_FORBIDDEN_FOR_PROVIDER' };
    }

    const isRepresentativeCaregiverOwner =
      actor.role === UserRole.CAREGIVER &&
      serviceCase.requester_type === 'representative' &&
      actor.user_id === serviceCase.owner_user_id;
    if (actor.role !== UserRole.PATIENT && !isRepresentativeCaregiverOwner) {
      return { allowed: false, reason: 'UNSUPPORTED_ROLE' };
    }
    if (!isOwner) {
      return { allowed: false, reason: 'CROSS_PATIENT_ACCESS_DENIED' };
    }

    switch (operation) {
      case 'read':
      case 'read_clinical':
      case 'download':
        return { allowed: true, reason: 'CASE_OWNER' };
      case 'write_draft':
        return serviceCase.status === 'draft'
          ? { allowed: true, reason: 'OWNER_DRAFT' }
          : { allowed: false, reason: 'DRAFT_ALREADY_SUBMITTED' };
      case 'message':
        return MESSAGE_WRITABLE_STATUSES.includes(serviceCase.status)
          ? { allowed: true, reason: 'OWNER_IN_OPEN_CASE' }
          : { allowed: false, reason: 'CASE_NOT_OPEN_FOR_WRITES' };
      case 'upload':
        return serviceCase.status === 'draft' ||
          serviceCase.status === 'awaiting_payment' ||
          MESSAGE_WRITABLE_STATUSES.includes(serviceCase.status)
          ? { allowed: true, reason: 'OWNER_UPLOAD_WINDOW' }
          : { allowed: false, reason: 'UPLOAD_WINDOW_CLOSED' };
      case 'cancel':
        return (serviceCase.status === 'draft' ||
          serviceCase.status === 'awaiting_payment') &&
          serviceCase.payment_id === null
          ? { allowed: true, reason: 'UNPAID_OWNER_CANCEL' }
          : { allowed: false, reason: 'PAID_CASE_REQUIRES_REFUND_WORKFLOW' };
      case 'consent':
        return !isTerminal(serviceCase.status)
          ? { allowed: true, reason: 'OWNER_CAN_MANAGE_CASE_CONSENT' }
          : { allowed: false, reason: 'TERMINAL_CASE' };
      case 'feedback':
        return serviceCase.status === 'completed'
          ? { allowed: true, reason: 'COMPLETED_CASE_OWNER' }
          : { allowed: false, reason: 'FEEDBACK_REQUIRES_COMPLETION' };
      default:
        return { allowed: false, reason: 'UNAUTHORIZED_OPERATION' };
    }
  }
}
