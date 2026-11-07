import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import {
  CapabilityGuardService,
  HealthRecordBoundaryService,
  type CapabilityContext,
} from '../services/capability-guard.service';

export const ALL_ACTORS = [
  UserRole.PATIENT,
  UserRole.CAREGIVER,
  UserRole.PHARMACIST,
  UserRole.DOCTOR,
  UserRole.SUPPORT,
  UserRole.ADMIN,
  UserRole.SUPER_ADMIN,
];

/** Shared default-deny plumbing. No route, feature flag or data access. */
export abstract class OutOfScopeBaseController {
  constructor(
    protected readonly capabilities: CapabilityGuardService,
    protected readonly healthRecords: HealthRecordBoundaryService,
  ) {}

  protected context(
    caseId: string | null,
    correlationId?: string,
    source = 'api_scope_boundary',
  ): CapabilityContext {
    return { caseId, correlationId: correlationId ?? null, source };
  }

  protected async deny(
    capability: string,
    actor: AuthenticatedUser,
    context: CapabilityContext,
  ): Promise<never> {
    await this.capabilities.assertSupported(capability, actor, context);
    // Unreachable for registered out-of-scope capabilities.
    throw new Error('CAPABILITY_GUARD_DID_NOT_DENY');
  }
}
