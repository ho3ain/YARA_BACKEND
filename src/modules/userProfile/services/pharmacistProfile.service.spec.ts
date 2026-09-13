import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';

import { PharmacistProfileService } from './pharmacistProfile.service';
import type { Repository } from 'typeorm';
import type { Pharmacist } from '../../../entities/user-profiles/pharmacist.entity';

/**
 * OPS-072 gate — pharmacist profile lifecycle (create-if-absent).
 *
 * Registration creates ONLY the auth user; the CANONICAL persistence path for
 * license_number is PATCH /pharmacist/profile/me, which now CREATES the row
 * on first save. These unit gates pin the lifecycle rules; the DB write→read
 * persistence proof lives in the e2e suite (real PostgreSQL).
 */

function buildService(rows: Record<string, Record<string, unknown>> = {}) {
  const store = new Map<string, Record<string, unknown>>(Object.entries(rows));
  let idSeq = 0;

  const pharmacistRepo = {
    findOne: jest.fn(
      ({ where }: { where: { user_id?: string; pharmacist_id?: string } }) => {
        for (const row of store.values()) {
          if (
            (where.user_id && row.user_id === where.user_id) ||
            (where.pharmacist_id && row.pharmacist_id === where.pharmacist_id)
          ) {
            return Promise.resolve({ ...row });
          }
        }
        return Promise.resolve(null);
      },
    ),
    exist: jest.fn(({ where }: { where: { license_number: string } }) =>
      Promise.resolve(
        [...store.values()].some(
          (r) => r.license_number === where.license_number,
        ),
      ),
    ),
    create: jest.fn((entity: Record<string, unknown>) => ({ ...entity })),
    insert: jest.fn((entity: Record<string, unknown>) => {
      idSeq += 1;
      store.set(`p-${idSeq}`, {
        pharmacist_id: `p-${idSeq}`,
        ...entity,
      });
      return Promise.resolve({ identifiers: [] });
    }),
    update: jest.fn(
      (
        { pharmacist_id }: { pharmacist_id: string },
        patch: Record<string, unknown>,
      ) => {
        for (const [key, row] of store.entries()) {
          if (row.pharmacist_id === pharmacist_id) {
            store.set(key, { ...row, ...patch });
          }
        }
        return Promise.resolve({});
      },
    ),
  } as unknown as Repository<Pharmacist>;

  return {
    service: new PharmacistProfileService(pharmacistRepo),
    store,
  };
}

describe('PharmacistProfileService — OPS-072 create-if-absent lifecycle', () => {
  it('1. a profile-less pharmacist CAN save: first PATCH creates the row (license_number not discarded)', async () => {
    const { service } = buildService();
    const created = await service.updatePharmacistMe('u-1', {
      first_name: 'زهرا',
      last_name: 'کاویانی',
      license_number: 'PH-12345',
    });
    expect(created).toMatchObject({
      user_id: 'u-1',
      first_name: 'زهرا',
      last_name: 'کاویانی',
      license_number: 'PH-12345',
    });
  });

  it('2. creation WITHOUT identity names is a 400 — the server never fabricates placeholder names', async () => {
    const { service } = buildService();
    await expect(
      service.updatePharmacistMe('u-1', { license_number: 'PH-12345' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('3. a duplicate license_number on create → 409 (UNIQUE constraint surfaced honestly)', async () => {
    const { service } = buildService({
      p0: {
        pharmacist_id: 'p-0',
        user_id: 'u-other',
        first_name: 'الف',
        last_name: 'ب',
        license_number: 'PH-12345',
      },
    });
    await expect(
      service.updatePharmacistMe('u-1', {
        first_name: 'ج',
        last_name: 'د',
        license_number: 'PH-12345',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('4. a duplicate license_number on UPDATE → 409 as well', async () => {
    const { service } = buildService({
      p0: {
        pharmacist_id: 'p-0',
        user_id: 'u-other',
        first_name: 'الف',
        last_name: 'ب',
        license_number: 'PH-OTHER',
      },
      p1: {
        pharmacist_id: 'p-1',
        user_id: 'u-1',
        first_name: 'ج',
        last_name: 'د',
        license_number: 'PH-MINE',
      },
    });
    await expect(
      service.updatePharmacistMe('u-1', { license_number: 'PH-OTHER' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('5. re-saving the SAME license_number is not a conflict (idempotent save)', async () => {
    const { service } = buildService({
      p1: {
        pharmacist_id: 'p-1',
        user_id: 'u-1',
        first_name: 'ج',
        last_name: 'د',
        license_number: 'PH-MINE',
      },
    });
    const out = await service.updatePharmacistMe('u-1', {
      license_number: 'PH-MINE',
    });
    expect(out?.license_number).toBe('PH-MINE');
  });

  it('6. GET keeps its 404 contract for a not-yet-created profile', async () => {
    const { service } = buildService();
    await expect(service.getPharmacistMe('u-missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
