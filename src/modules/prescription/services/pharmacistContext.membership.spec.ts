import { ForbiddenException } from '@nestjs/common';

import { PharmacistContextService } from './pharmacistContext.service';
import type { Pharmacist } from '../../../entities/user-profiles/pharmacist.entity';

/**
 * OPS-012 — the pharmacy scope now derives from ACTIVE ORGANIZATION
 * MEMBERSHIP. The two older paths survive as ordered, documented fallbacks
 * (ownership column, then the deprecated legacy column) so existing consumers
 * keep working during the transition — and a suspended/removed member loses
 * the membership tier immediately, because it is resolved live per request.
 */
describe('PharmacistContextService.getPharmacistWithPharmacy — membership resolution (OPS-012)', () => {
  const pharmacist = {
    pharmacist_id: 'ph-1',
    user_id: 'u-1',
    pharmacy_id: null,
  } as unknown as Pharmacist;

  const makeService = (params: {
    memberships?: { organization_id: string; joined_at: Date }[];
    membershipPharmacies?: { pharmacy_id: string; organization_id: string }[];
    ownedPharmacy?: { pharmacy_id: string } | null;
  }) => {
    const pharmacistRepo = {
      findOne: jest.fn(async () => pharmacist),
      manager: {
        getRepository: () => ({
          findOne: jest.fn(async () => params.ownedPharmacy ?? null),
          find: jest.fn(async () => params.membershipPharmacies ?? []),
        }),
      },
    };
    const organizationContext = {
      getActiveOrganizationsByKind: jest.fn(
        async () => params.memberships ?? [],
      ),
    };
    return {
      service: new PharmacistContextService(
        pharmacistRepo as never,
        organizationContext as never,
      ),
      organizationContext,
    };
  };

  it('resolves the pharmacy from an active membership (tier 1 — canonical)', async () => {
    const { service, organizationContext } = makeService({
      memberships: [
        { organization_id: 'org-1', joined_at: new Date('2026-01-01') },
      ],
      membershipPharmacies: [{ pharmacy_id: 'rx-1', organization_id: 'org-1' }],
    });

    const result = await service.getPharmacistWithPharmacy('u-1');

    expect(result.pharmacyId).toBe('rx-1');
    expect(
      organizationContext.getActiveOrganizationsByKind,
    ).toHaveBeenCalledWith('u-1', 'pharmacy');
  });

  it('falls back to the ownership column when no membership exists (tier 2)', async () => {
    const { service } = makeService({
      memberships: [],
      ownedPharmacy: { pharmacy_id: 'rx-owned' },
    });

    const result = await service.getPharmacistWithPharmacy('u-1');

    expect(result.pharmacyId).toBe('rx-owned');
  });

  it('falls back to the deprecated legacy column last (tier 3 — compat only)', async () => {
    const legacyPharmacist = {
      ...pharmacist,
      pharmacy_id: 'rx-legacy',
    } as unknown as Pharmacist;
    const pharmacistRepo = {
      findOne: jest.fn(async () => legacyPharmacist),
      manager: {
        getRepository: () => ({
          findOne: jest.fn(async () => null),
          find: jest.fn(async () => []),
        }),
      },
    };
    const service = new PharmacistContextService(
      pharmacistRepo as never,
      {
        getActiveOrganizationsByKind: jest.fn(async () => []),
      } as never,
    );

    const result = await service.getPharmacistWithPharmacy('u-1');

    expect(result.pharmacyId).toBe('rx-legacy');
  });

  it('denies when membership, ownership AND legacy are all absent (fail closed)', async () => {
    const { service } = makeService({ memberships: [], ownedPharmacy: null });

    await expect(
      service.getPharmacistWithPharmacy('u-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('denies a member whose organization has no linked pharmacy rather than guessing', async () => {
    const { service } = makeService({
      memberships: [{ organization_id: 'org-9', joined_at: new Date() }],
      membershipPharmacies: [],
      ownedPharmacy: null,
    });

    await expect(
      service.getPharmacistWithPharmacy('u-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('denies when the pharmacist profile itself is missing (unchanged PRE-002 rule)', async () => {
    const pharmacistRepo = {
      findOne: jest.fn(async () => null),
      manager: {
        getRepository: () => ({ findOne: jest.fn(), find: jest.fn() }),
      },
    };
    const service = new PharmacistContextService(
      pharmacistRepo as never,
      {
        getActiveOrganizationsByKind: jest.fn(async () => []),
      } as never,
    );

    await expect(service.getPharmacistWithPharmacy('u-1')).rejects.toThrow(
      'No pharmacist profile for this user',
    );
  });
});
