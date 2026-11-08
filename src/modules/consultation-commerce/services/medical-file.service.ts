import { ForbiddenException, Injectable } from '@nestjs/common';
import { isTerminalCaseStatus } from '../constants';
import { EntityManager, Repository } from 'typeorm';

import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { UserRole } from '../../auth/enums/user-role.enum';
import { MedicalFileGrant } from '../entities/commerce.entity';
import { CommercePolicyService } from './policy.service';

export interface MedicalFileAccessInput {
  actor: AuthenticatedUser;
  serviceCase: {
    owner_user_id: string;
    patient_user_id?: string | null;
    assigned_provider_user_id?: string | null;
    status: string;
    access_expires_at?: Date | string | null;
  };
  operation: 'viewer' | 'download';
  mimeType?: string | null;
  allowedMimeTypes: readonly string[];
  downloadDirectDisabled: boolean;
  grant?: { revokedAt: Date | null; expiresAt: Date } | null;
  accessExpiresAt?: Date | string | null;
  now?: Date;
}

export interface MedicalFileAccessDecision {
  allowed: boolean;
  reason: string;
}

/**
 * §8 + §9 pure, DI-free policy: called from the existing attachment service so
 * every path (including tokens issued before a ticket was closed) is covered.
 * Admin/support never receive general clinical-content access. No absolute
 * screenshot-prevention claim is made.
 */
export function assertCommerceMedicalFileAccess(
  input: MedicalFileAccessInput,
): MedicalFileAccessDecision {
  const now = input.now ?? new Date();
  const rawExpiry =
    input.accessExpiresAt ?? input.serviceCase.access_expires_at ?? null;
  const accessExpires = rawExpiry ? new Date(rawExpiry) : null;
  const isOwner =
    input.actor.user_id === input.serviceCase.owner_user_id ||
    input.actor.user_id === input.serviceCase.patient_user_id;

  if (input.mimeType && !input.allowedMimeTypes.includes(input.mimeType)) {
    return { allowed: false, reason: 'FILE_TYPE_NOT_ALLOWED' };
  }
  if (input.grant) {
    if (
      input.grant.revokedAt !== null ||
      input.grant.expiresAt.getTime() <= now.getTime()
    ) {
      return { allowed: false, reason: 'MEDICAL_FILE_GRANT_REVOKED' };
    }
  }
  if (
    input.actor.role === UserRole.ADMIN ||
    input.actor.role === UserRole.SUPER_ADMIN ||
    input.actor.role === UserRole.SUPPORT
  ) {
    return { allowed: false, reason: 'CLINICAL_CONTENT_ACCESS_DENIED' };
  }
  // Launch-readiness: terminal status alone must NOT revoke the 72-hour
  // post-closure access window. Both parties are denied only after the
  // server-recorded expiry. Legacy rows without an explicit expiry fail closed.
  if (accessExpires && now.getTime() >= accessExpires.getTime()) {
    return { allowed: false, reason: 'ACCESS_WINDOW_EXPIRED' };
  }
  // An OPEN case has no post-closure window yet; that is normal. A TERMINAL
  // case without an explicit window is a legacy row and must fail closed.
  if (!accessExpires && isTerminalCaseStatus(input.serviceCase.status)) {
    return { allowed: false, reason: 'ACCESS_WINDOW_NOT_CONFIGURED' };
  }
  if (!isOwner) {
    if (input.actor.role !== UserRole.PHARMACIST) {
      return { allowed: false, reason: 'CROSS_PATIENT_ACCESS_DENIED' };
    }
    if (input.actor.user_id !== input.serviceCase.assigned_provider_user_id) {
      return { allowed: false, reason: 'PROVIDER_NOT_ASSIGNED' };
    }
    if (input.downloadDirectDisabled && input.operation === 'download') {
      return { allowed: false, reason: 'DIRECT_DOWNLOAD_DISABLED_USE_VIEWER' };
    }
    return { allowed: true, reason: 'CASE_SCOPED_VIEWER_GRANT' };
  }
  return { allowed: true, reason: 'OWNER_PRIVATE_ARCHIVE' };
}

type FilesPolicy = Record<string, unknown> & {
  allowed_mime_types: string[];
  viewer_ttl_seconds: number | null;
  download_direct_disabled: boolean;
};

@Injectable()
export class MedicalFileAccessService {
  constructor(private readonly policies: CommercePolicyService) {}

  private grants(manager: EntityManager): Repository<MedicalFileGrant> {
    return manager.getRepository(MedicalFileGrant);
  }

  async issueViewerGrant(
    manager: EntityManager,
    input: {
      actor: AuthenticatedUser;
      serviceCase: Parameters<
        typeof assertCommerceMedicalFileAccess
      >[0]['serviceCase'];
      caseId: string;
      attachmentId: string;
      mimeType: string;
      now?: Date;
    },
  ): Promise<MedicalFileGrant> {
    const now = input.now ?? new Date();
    const policy = await this.policies.effective<FilesPolicy>(
      manager,
      'files',
      now,
    );
    const decision = assertCommerceMedicalFileAccess({
      actor: input.actor,
      serviceCase: input.serviceCase,
      operation: 'viewer',
      mimeType: input.mimeType,
      allowedMimeTypes: policy.allowed_mime_types,
      downloadDirectDisabled: policy.download_direct_disabled,
      accessExpiresAt: input.serviceCase.access_expires_at ?? null,
      now,
    });
    if (!decision.allowed) throw new ForbiddenException(decision.reason);
    if (policy.viewer_ttl_seconds === null) {
      throw new ForbiddenException('VIEWER_TTL_NOT_CONFIGURED');
    }
    return this.grants(manager).save({
      case_id: input.caseId,
      attachment_id: input.attachmentId,
      owner_user_id: input.serviceCase.owner_user_id,
      provider_user_id:
        input.actor.role === UserRole.PHARMACIST ? input.actor.user_id : null,
      mode: 'viewer',
      expires_at: new Date(now.getTime() + policy.viewer_ttl_seconds * 1000),
      revoked_at: null,
    } as unknown as MedicalFileGrant);
  }

  /** §8: closing a ticket invalidates every previously issued link/session. */
  async revokeCaseGrants(
    manager: EntityManager,
    caseId: string,
    now = new Date(),
  ): Promise<number> {
    const rows = await this.grants(manager).find({
      where: { case_id: caseId },
    });
    let revoked = 0;
    for (const row of rows) {
      if (row.revoked_at === null) {
        row.revoked_at = now;
        await this.grants(manager).save(row);
        revoked += 1;
      }
    }
    return revoked;
  }
}
