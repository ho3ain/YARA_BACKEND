import { readFileSync } from 'fs';
import { join } from 'path';

import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { Repository } from 'typeorm';

import { PharmacyManagementService } from './pharmacyManagement.service';
import type { Pharmacy } from '../../../entities/pharmacy/pharmacy.entity';
import type { Pharmacist } from '../../../entities/user-profiles/pharmacist.entity';
import type { PharmacistContextService } from '../../prescription/services/pharmacistContext.service';

/**
 * PHR Phase-3 — pharmacy profile surface:
 *  - GET /pharmacy/me resolves the CURRENT pharmacy SERVER-SIDE (membership →
 *    ownership → legacy) — a client pharmacy id is never an input;
 *  - license_number uniqueness is race-safe: the DB unique constraint is the
 *    final arbiter and a concurrent duplicate maps to the same 409 as the
 *    pre-check (never a 500, never a silent second pharmacy);
 *  - PHA-003: cross-pharmacy writes stay rejected at the service layer.
 */

const OWNED = {
  pharmacy_id: 'ph-1',
  name: 'داروخانه یارا',
  license_number: 'LIC-1',
  address: 'تهران',
  phone_number: '02112345678',
  email: 'ph@x.example',
  latitude: '35.7',
  longitude: '51.4',
  is_active: true,
  organization_id: 'org-1',
  verification_status: 'VERIFIED',
  owner_pharmacist_id: 'p-1',
  owner_id: null,
  verified_note: 'internal',
};

function buildService(
  opts: {
    contextError?: Error;
    pharmacyRow?: Record<string, unknown> | null;
    pharmacistRow?: Record<string, unknown> | null;
    licenseTaken?: boolean;
    saveError?: Error;
  } = {},
) {
  const pharmacyRepo = {
    findOne: jest
      .fn()
      .mockResolvedValue(
        opts.pharmacyRow === undefined ? { ...OWNED } : opts.pharmacyRow,
      ),
    exist: jest.fn().mockResolvedValue(opts.licenseTaken ?? false),
    create: jest.fn((v: Record<string, unknown>) => ({ ...v })),
    save: opts.saveError
      ? jest.fn().mockRejectedValue(opts.saveError)
      : jest
          .fn()
          .mockImplementation((v: Record<string, unknown>) =>
            Promise.resolve({ pharmacy_id: 'ph-new', ...v }),
          ),
    createQueryBuilder: jest.fn(),
  } as unknown as Repository<Pharmacy>;

  const pharmacistRepo = {
    findOne: jest
      .fn()
      .mockResolvedValue(
        opts.pharmacistRow === undefined
          ? { pharmacist_id: 'p-1', user_id: 'u-1' }
          : opts.pharmacistRow,
      ),
  } as unknown as Repository<Pharmacist>;

  const pharmacistContext = {
    getPharmacistWithPharmacy: opts.contextError
      ? jest.fn().mockRejectedValue(opts.contextError)
      : jest
          .fn()
          .mockResolvedValue({ pharmacist: {}, pharmacyId: 'ph-1' }),
  } as unknown as PharmacistContextService;

  const service = new PharmacyManagementService(
    pharmacyRepo,
    pharmacistRepo,
    pharmacistContext,
  );
  return { service, pharmacyRepo, pharmacistRepo, pharmacistContext };
}

describe('PharmacyManagementService — PHR Phase-3 (scoped me + race-safe license)', () => {
  it('1. getMyPharmacy resolves the CURRENT pharmacy server-side and projects the profile fields (no internal verification notes)', async () => {
    const { service, pharmacistContext } = buildService();
    const out = await service.getMyPharmacy('u-1');
    expect(pharmacistContext.getPharmacistWithPharmacy).toHaveBeenCalledWith(
      'u-1',
    );
    expect(out).toEqual({
      pharmacy_id: 'ph-1',
      name: 'داروخانه یارا',
      license_number: 'LIC-1',
      address: 'تهران',
      phone_number: '02112345678',
      email: 'ph@x.example',
      latitude: '35.7',
      longitude: '51.4',
      is_active: true,
      organization_id: 'org-1',
      verification_status: 'VERIFIED',
    });
  });

  it('2. no resolvable pharmacy (context Forbidden) → 404 PHARMACY_NOT_FOUND — the panel renders its honest empty state', async () => {
    const { service } = buildService({
      contextError: new ForbiddenException(
        'Pharmacist has no active pharmacy membership',
      ),
    });
    await expect(service.getMyPharmacy('u-1')).rejects.toMatchObject({
      response: { error_code: 'PHARMACY_NOT_FOUND' },
    });
    await expect(service.getMyPharmacy('u-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('3. the me-projection takes ONLY the actor identity — no client pharmacy/org id anywhere on the read path (source audit)', () => {
    const source = readFileSync(
      join(__dirname, 'pharmacyManagement.service.ts'),
      'utf8',
    );
    expect(source).toMatch(/async getMyPharmacy\(actorUserId: string\)/);
    expect(source).not.toMatch(/getMyPharmacy\([^)]*pharmacyId/);
  });

  it('4. PHA-003: updatePharmacy by a NON-owner is 403 — no cross-pharmacy write, no data returned', async () => {
    const { service } = buildService({
      pharmacistRow: { pharmacist_id: 'p-OTHER', user_id: 'u-1' },
    });
    await expect(
      service.updatePharmacy('u-1', 'ph-1', { name: 'هک' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('5. duplicate license_number on update → 409 (pre-check), and re-saving the SAME license is NOT a conflict', async () => {
    const taken = buildService({ licenseTaken: true });
    await expect(
      taken.service.updatePharmacy('u-1', 'ph-1', { license_number: 'LIC-X' }),
    ).rejects.toBeInstanceOf(ConflictException);

    const same = buildService();
    const out = await same.service.updatePharmacy('u-1', 'ph-1', {
      license_number: 'LIC-1',
    });
    expect(out.license_number).toBe('LIC-1');
  });

  it('6. RACE: a concurrent duplicate license that reaches the DB unique constraint (23505) is the SAME 409 on update and create — never a 500', async () => {
    const raceError = Object.assign(
      new Error('duplicate key value violates unique constraint'),
      { code: '23505' },
    );
    const updating = buildService({ saveError: raceError });
    await expect(
      updating.service.updatePharmacy('u-1', 'ph-1', {
        license_number: 'LIC-RACE',
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    const creating = buildService({ saveError: raceError });
    await expect(
      creating.service.createPharmacy('u-1', {
        name: 'داروخانه',
        license_number: 'LIC-RACE',
      } as never),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
