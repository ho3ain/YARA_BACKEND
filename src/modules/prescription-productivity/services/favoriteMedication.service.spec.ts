import { BadRequestException, NotFoundException } from '@nestjs/common';

import {
  FAVORITE_MEDICATION_ERRORS,
  FavoriteMedicationService,
} from './favoriteMedication.service';
import { PharmacistFavoriteMedication } from '../../../entities/prescription/pharmacist-favorite-medication.entity';

/**
 * QUICK PRESCRIPTION — unit gate of the favorite-medication shortcut list.
 *
 * Pinned here: owner scoping on every read AND write (one pharmacist can never
 * see or modify another's stars), catalog validation before insert (the list
 * can never reference invented medication data), idempotent starring (the
 * composite PK means a double-click is not an error), honest nulls when a
 * catalog row is gone, and ONE catalog query for display resolution.
 */
describe('FavoriteMedicationService (quick prescription)', () => {
  const PHARMACIST_ID = 'ph-1';
  const OTHER_PHARMACIST = 'ph-2';
  const ACTOR = 'user-1';
  const MED_A = 'med-a';
  const MED_B = 'med-b';

  const CATALOG: Record<
    string,
    { name: string; strength: string | null; dosage_form: string | null }
  > = {
    [MED_A]: {
      name: 'Amoxicillin',
      strength: '500 mg',
      dosage_form: 'capsule',
    },
    [MED_B]: { name: 'Cetirizine', strength: '10 mg', dosage_form: 'tablet' },
  };

  function mkFavoriteRepo(
    existing: Partial<PharmacistFavoriteMedication>[] = [],
  ) {
    const state: {
      findWhere: unknown[];
      deleteWhere: unknown[];
      saved: unknown[];
    } = {
      findWhere: [],
      deleteWhere: [],
      saved: [],
    };
    const repo = {
      find: jest.fn().mockImplementation(async ({ where }) => {
        state.findWhere.push(where);
        return existing.filter(
          (row) => row.pharmacist_id === where.pharmacist_id,
        );
      }),
      findOne: jest.fn().mockImplementation(async ({ where }) => {
        state.findWhere.push(where);
        return (
          existing.find(
            (row) =>
              row.pharmacist_id === where.pharmacist_id &&
              row.medication_id === where.medication_id,
          ) ?? null
        );
      }),
      create: jest.fn().mockImplementation((partial) => partial),
      save: jest.fn().mockImplementation(async (entity) => {
        state.saved.push(entity);
        return {
          ...(entity as object),
          created_at:
            (entity as PharmacistFavoriteMedication).created_at ??
            new Date('2026-09-27T09:00:00Z'),
        } as PharmacistFavoriteMedication;
      }),
      delete: jest.fn().mockImplementation(async (where) => {
        state.deleteWhere.push(where);
        const hit = existing.find(
          (row) =>
            row.pharmacist_id === where.pharmacist_id &&
            row.medication_id === where.medication_id,
        );
        return { affected: hit ? 1 : 0 };
      }),
      __state: state,
    };
    return repo;
  }

  function mkMedicationRepo() {
    return {
      find: jest.fn().mockImplementation(async ({ where }) => {
        const ids = (where?.medication_id?._value ?? []) as string[];
        return ids
          .filter((id) => CATALOG[id])
          .map((id) => ({ medication_id: id, ...CATALOG[id] }));
      }),
      findOne: jest.fn().mockImplementation(async ({ where }) => {
        const id = where?.medication_id as string;
        return CATALOG[id]
          ? ({ medication_id: id, ...CATALOG[id] } as never)
          : null;
      }),
    };
  }

  const mkContext = (pharmacistId = PHARMACIST_ID) => ({
    getPharmacistByUserId: jest
      .fn()
      .mockResolvedValue({ pharmacist_id: pharmacistId }),
  });

  function build(
    opts: {
      existing?: Partial<PharmacistFavoriteMedication>[];
      context?: ReturnType<typeof mkContext>;
      meds?: ReturnType<typeof mkMedicationRepo>;
    } = {},
  ) {
    const favorites = mkFavoriteRepo(opts.existing ?? []);
    const meds = opts.meds ?? mkMedicationRepo();
    const service = new FavoriteMedicationService(
      favorites as never,
      meds as never,
      (opts.context ?? mkContext()) as never,
    );
    return { service, favorites, meds };
  }

  const favRow = (
    medicationId: string,
    pharmacistId = PHARMACIST_ID,
    createdAt = new Date('2026-09-20T08:00:00Z'),
  ): Partial<PharmacistFavoriteMedication> => ({
    pharmacist_id: pharmacistId,
    medication_id: medicationId,
    created_at: createdAt,
  });

  /* ───────────────────────── list ───────────────────────── */

  it("lists only the acting pharmacist's favorites with catalog display fields", async () => {
    const { service, favorites, meds } = build({
      existing: [
        favRow(MED_A),
        favRow(MED_B, OTHER_PHARMACIST), // another pharmacist's star
      ],
    });

    const rows = await service.list(ACTOR);

    // Owner scope is in the query, so the other pharmacist's row never loads.
    expect(favorites.__state.findWhere[0]).toEqual({
      pharmacist_id: PHARMACIST_ID,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      medication_id: MED_A,
      name: 'Amoxicillin',
      strength: '500 mg',
      dosage_form: 'capsule',
    });
    // ONE catalog query resolves every display field (no N+1).
    expect(meds.find).toHaveBeenCalledTimes(1);
  });

  it('returns an empty list (not an error) when nothing is starred', async () => {
    const { service, meds } = build();
    await expect(service.list(ACTOR)).resolves.toEqual([]);
    // No catalog lookup is made for an empty list.
    expect(meds.find).not.toHaveBeenCalled();
  });

  it('shows an honest null name when a starred catalog row no longer exists', async () => {
    const { service } = build({ existing: [favRow('med-gone')] });

    const rows = await service.list(ACTOR);
    expect(rows[0]).toMatchObject({
      medication_id: 'med-gone',
      name: null,
      strength: null,
      dosage_form: null,
    });
  });

  it('caps the shortcut list at a sane size', async () => {
    const many = Array.from({ length: 150 }, (_, i) =>
      favRow(MED_A, PHARMACIST_ID, new Date(i)),
    );
    const { service, favorites } = build({ existing: many });

    await service.list(ACTOR);
    expect(favorites.find).toHaveBeenCalledWith(
      expect.objectContaining({ take: 100 }),
    );
  });

  /* ───────────────────────── add ───────────────────────── */

  it('stars a catalog medication for the acting pharmacist only', async () => {
    const { service, favorites } = build();

    const row = await service.add(ACTOR, { medication_id: MED_B });

    expect(favorites.__state.saved[0]).toEqual({
      pharmacist_id: PHARMACIST_ID,
      medication_id: MED_B,
    });
    expect(row).toMatchObject({
      medication_id: MED_B,
      name: 'Cetirizine',
      strength: '10 mg',
    });
    expect(row.created_at).toBeInstanceOf(Date);
  });

  it('is idempotent: starring twice does not insert a second row', async () => {
    const { service, favorites } = build({ existing: [favRow(MED_A)] });

    const row = await service.add(ACTOR, { medication_id: MED_A });

    expect(favorites.save).not.toHaveBeenCalled();
    expect(row).toMatchObject({ medication_id: MED_A, name: 'Amoxicillin' });
  });

  it('refuses to star a medication that is not in the real catalog', async () => {
    const { service, favorites } = build();

    await expect(
      service.add(ACTOR, { medication_id: 'med-ghost' }),
    ).rejects.toThrow(new BadRequestException('Invalid medication_id'));
    expect(favorites.save).not.toHaveBeenCalled();
  });

  /* ───────────────────────── remove ───────────────────────── */

  it('removes a favorite with an owner-scoped delete', async () => {
    const { service, favorites } = build({ existing: [favRow(MED_A)] });

    await expect(service.remove(ACTOR, MED_A)).resolves.toEqual({
      medication_id: MED_A,
      removed: true,
    });
    // Both columns are in the delete clause: no cross-owner write is possible.
    expect(favorites.__state.deleteWhere[0]).toEqual({
      pharmacist_id: PHARMACIST_ID,
      medication_id: MED_A,
    });
  });

  it("answers 404 when the medication is not this pharmacist's favorite", async () => {
    const { service, favorites } = build({
      existing: [favRow(MED_A, OTHER_PHARMACIST)],
    });

    await expect(service.remove(ACTOR, MED_A)).rejects.toMatchObject({
      response: { code: FAVORITE_MEDICATION_ERRORS.NOT_FAVORITE },
    });
    await expect(service.remove(ACTOR, MED_A)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    // Nothing was deleted for the other pharmacist's row.
    expect(favorites.__state.deleteWhere[0]).toMatchObject({
      pharmacist_id: PHARMACIST_ID,
    });
  });

  /* ─────────────────── product-boundary guarantees ─────────────────── */

  it('exposes no recommendation semantics and no patient data', async () => {
    const { service } = build({ existing: [favRow(MED_A)] });

    const rows = await service.list(ACTOR);
    const serialized = JSON.stringify(rows).toLowerCase();
    for (const forbidden of [
      'recommend',
      'suggest',
      'appropriate',
      'patient',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it('fails closed for an actor without a pharmacist profile', async () => {
    const context = {
      getPharmacistByUserId: jest
        .fn()
        .mockRejectedValue(new NotFoundException('no profile')),
    };
    const { service, favorites } = build({ context: context });

    await expect(service.list(ACTOR)).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.add(ACTOR, { medication_id: MED_A }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(favorites.save).not.toHaveBeenCalled();
  });
});
