import { ForbiddenException, Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';

import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { CaseConsent } from '../entities/service-case.entity';
import {
  CapabilityGuardService,
  type CapabilityContext,
} from './capability-guard.service';

/**
 * Technical consent boundary. NO legal wording, purpose or scope is invented.
 * Production consent requires `legal_approved`; engineering-validated rows are
 * usable only in non-production tests. Health-record scopes are denied even if
 * a legacy/test grant happens to contain them.
 */
@Injectable()
export class ConsentBoundaryService {
  constructor(private readonly capabilities: CapabilityGuardService) {}

  isActive(consent: CaseConsent, now = new Date()): boolean {
    return isActiveCaseConsent(consent, now);
  }

  assertActive(
    consent: CaseConsent,
    actor: AuthenticatedUser,
    context: CapabilityContext = {},
    manager?: EntityManager,
  ): void {
    if (!this.isActive(consent)) {
      throw new ForbiddenException('CONSENT_NOT_ACTIVE_OR_APPROVED');
    }
    void actor;
    void context;
    void manager;
  }

  async assertScope(
    consent: CaseConsent,
    requestedScope: string,
    actor: AuthenticatedUser,
    context: CapabilityContext = {},
    manager?: EntityManager,
  ): Promise<void> {
    this.assertActive(consent, actor, context, manager);
    if (/health.?record/i.test(requestedScope)) {
      await this.capabilities.assertSupported(
        'health_record_read',
        actor,
        {
          ...context,
          source: 'consent_boundary',
        },
        manager,
      );
      throw new ForbiddenException('HEALTH_RECORD_ACCESS_OUT_OF_SCOPE');
    }
    if (!consent.scopes.includes(requestedScope)) {
      throw new ForbiddenException('CONSENT_SCOPE_NOT_GRANTED');
    }
  }

  async assertNoImplicitHealthRecordAccess(
    actor: AuthenticatedUser,
    context: CapabilityContext = {},
    manager?: EntityManager,
  ): Promise<never> {
    await this.capabilities.assertSupported(
      'health_record_read',
      actor,
      {
        ...context,
        source: 'health_record_boundary',
      },
      manager,
    );
    throw new ForbiddenException('HEALTH_RECORD_ACCESS_OUT_OF_SCOPE');
  }
}

/** Shared validity predicate; no caller may treat assignment as consent. */
export function isActiveCaseConsent(
  consent: CaseConsent,
  now = new Date(),
): boolean {
  if (consent.status !== 'granted' || consent.revoked_at) return false;
  const expires = new Date(consent.expires_at).getTime();
  const granted = new Date(consent.granted_at).getTime();
  if (
    !Number.isFinite(expires) ||
    !Number.isFinite(granted) ||
    expires <= now.getTime() ||
    granted > now.getTime()
  )
    return false;
  if (
    process.env.NODE_ENV === 'production' &&
    consent.approval_status !== 'legal_approved'
  )
    return false;
  if (
    !Array.isArray(consent.scopes) ||
    consent.scopes.some(
      (scope) => typeof scope !== 'string' || /health.?record/i.test(scope),
    ) ||
    typeof consent.purpose !== 'string' ||
    /health.?record/i.test(consent.purpose)
  )
    return false;
  return true;
}
