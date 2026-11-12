import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { RlsContextService } from './rls-context.service';

/** Permission codes that an applicant may exercise on their OWN private
 * onboarding/presentation surface before canonical approval. Everything else
 * under a professional role is a capability and requires current authority.
 * This is a capability boundary, not a second identity or a client flag. */
export const PROFESSIONAL_OWNER_ONLY_PERMISSIONS = new Set([
  'doctor.profile.manage',
  'pharmacist.profile.manage',
  'professional.profile.manage',
  'provider.public_profile.manage',
  'provider.registration.manage',
]);

/** Call only inside the caller's current actor/service RLS transaction. */
export async function currentProviderAuthorityWithin(
  manager: EntityManager,
  userId: string,
  serviceTypeId: string | null,
): Promise<boolean> {
  // F-003/F-001: serialize revocation with acceptance and clinical access in
  // the caller's transaction via advisory locks paired with 2021 BEFORE
  // triggers (avoiding SELECT ... FOR SHARE on UPDATE-restricted RLS tables).
  await manager.query(
    'SELECT pg_advisory_xact_lock_shared(user_profiles.provider_authority_lock_key($1))',
    [userId],
  );
  if (serviceTypeId) {
    await manager.query(
      'SELECT pg_advisory_xact_lock_shared(user_profiles.provider_service_req_lock_key($1))',
      [serviceTypeId],
    );
  }
  const rows = await manager.query<Array<{ allowed: boolean }>>(
    'SELECT user_profiles.provider_is_eligible($1,$2) AS allowed',
    [userId, serviceTypeId],
  );
  return rows.length === 1 && rows[0].allowed === true;
}

/** One live database authority. No legacy verification/JWT/client fallback and
 * no eligibility cache. Transaction-owning consumers must use within(). */
@Injectable()
export class ProviderAuthorityService {
  constructor(private readonly rls: RlsContextService) {}

  async within(
    manager: EntityManager,
    userId: string,
    serviceTypeId: string | null = null,
  ): Promise<boolean> {
    return currentProviderAuthorityWithin(manager, userId, serviceTypeId);
  }

  async delegatedCodes(userId: string): Promise<string[]> {
    return this.rls.withActor(async (m) => {
      const rows = await m.query<Array<{ code: string }>>(
        'SELECT code FROM auth.delegated_permission_codes($1)',
        [userId],
      );
      return rows.map((row) => row.code);
    }, userId);
  }
  async isEligible(
    userId: string,
    serviceTypeId: string | null = null,
  ): Promise<boolean> {
    return this.rls.withActor(
      (m) => this.within(m, userId, serviceTypeId),
      userId,
    );
  }
}
