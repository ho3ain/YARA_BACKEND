import { Injectable } from '@nestjs/common';

import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../../auth/enums/user-role.enum';
import { MESSAGE_WRITABLE_STATUSES, isTerminal } from '../constants';
import type { ServiceCase } from '../entities/service-case.entity';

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

    // A pharmacist role alone never grants access: assignment is mandatory.
    if (actor.role === UserRole.PHARMACIST) {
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

    if (actor.role !== UserRole.PATIENT) {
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
