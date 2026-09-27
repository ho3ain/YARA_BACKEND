import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';

import { PharmacistFavoriteMedication } from '../../../entities/prescription/pharmacist-favorite-medication.entity';
import { Medication } from '../../../entities/medication/medication.entity';
import { PharmacistContextService } from '../../prescription/services/pharmacistContext.service';
import { AddFavoriteMedicationDto } from '../dto/add-favorite-medication.dto';

/** One starred medication with its catalog display fields resolved. */
export interface FavoriteMedicationRow {
  medication_id: string;
  name: string | null;
  strength: string | null;
  dosage_form: string | null;
  created_at: Date;
}

export const FAVORITE_MEDICATION_ERRORS = {
  NOT_FAVORITE: 'FAVORITE_MEDICATION_NOT_FOUND',
} as const;

/**
 * FavoriteMedicationService — QUICK PRESCRIPTION (P1, §19).
 *
 * An explicit, pharmacist-controlled shortcut list: "the medications I keep
 * prescribing, one click away". It is a productivity affordance only. Nothing
 * is inferred from patient data, diagnosis, indication or suitability, and the
 * UI never presents a favorite as a recommendation (§2.1, §3).
 *
 * SECURITY (§38, §39): every read and write is filtered by the acting
 * pharmacist's canonical id. There is no pharmacy-wide or shared favorite list
 * in this product, so none is exposed — one pharmacist never sees another's
 * stars. Medication ids are validated against the real catalog before
 * insertion, so the list can never contain invented medication data (§20).
 */
@Injectable()
export class FavoriteMedicationService {
  constructor(
    @InjectRepository(PharmacistFavoriteMedication)
    private readonly favoriteRepo: Repository<PharmacistFavoriteMedication>,
    @InjectRepository(Medication)
    private readonly medicationRepo: Repository<Medication>,
    private readonly pharmacistContext: PharmacistContextService,
  ) {}

  /**
   * The owner's starred medications, newest first, with catalog display fields
   * resolved in ONE query (no N+1). A catalog row that no longer exists comes
   * back with a null name — the UI shows an honest "unavailable" label rather
   * than a fabricated one.
   */
  async list(actorUserId: string): Promise<FavoriteMedicationRow[]> {
    const pharmacist =
      await this.pharmacistContext.getPharmacistByUserId(actorUserId);

    const favorites = await this.favoriteRepo.find({
      where: { pharmacist_id: pharmacist.pharmacist_id },
      order: { created_at: 'DESC' },
      take: 100,
    });
    if (!favorites.length) return [];

    const meds = await this.medicationRepo.find({
      where: { medication_id: In(favorites.map((f) => f.medication_id)) },
      select: ['medication_id', 'name', 'strength', 'dosage_form'],
    });
    const byId = new Map(meds.map((m) => [m.medication_id, m]));

    return favorites.map((f) => ({
      medication_id: f.medication_id,
      name: byId.get(f.medication_id)?.name ?? null,
      strength: byId.get(f.medication_id)?.strength ?? null,
      dosage_form: byId.get(f.medication_id)?.dosage_form ?? null,
      created_at: f.created_at,
    }));
  }

  /**
   * Star a medication. Idempotent by design: the composite primary key means a
   * repeated star returns the same row instead of failing, so a double-click
   * is never surfaced as an error.
   */
  async add(
    actorUserId: string,
    dto: AddFavoriteMedicationDto,
  ): Promise<FavoriteMedicationRow> {
    const pharmacist =
      await this.pharmacistContext.getPharmacistByUserId(actorUserId);

    const medication = await this.medicationRepo.findOne({
      where: { medication_id: dto.medication_id },
      select: ['medication_id', 'name', 'strength', 'dosage_form'],
    });
    if (!medication) {
      // Same authority as the prescription create path: never persist a
      // reference to medication data that does not exist.
      throw new BadRequestException('Invalid medication_id');
    }

    const existing = await this.favoriteRepo.findOne({
      where: {
        pharmacist_id: pharmacist.pharmacist_id,
        medication_id: dto.medication_id,
      },
    });
    const row =
      existing ??
      (await this.favoriteRepo.save(
        this.favoriteRepo.create({
          pharmacist_id: pharmacist.pharmacist_id,
          medication_id: dto.medication_id,
        }),
      ));

    return {
      medication_id: row.medication_id,
      name: medication.name,
      strength: medication.strength,
      dosage_form: medication.dosage_form,
      created_at: row.created_at,
    };
  }

  /**
   * Un-star. Owner-scoped: a medication that is not this pharmacist's favorite
   * answers 404 (nothing is deleted, no cross-owner write is possible).
   */
  async remove(
    actorUserId: string,
    medicationId: string,
  ): Promise<{ medication_id: string; removed: true }> {
    const pharmacist =
      await this.pharmacistContext.getPharmacistByUserId(actorUserId);

    const result = await this.favoriteRepo.delete({
      pharmacist_id: pharmacist.pharmacist_id,
      medication_id: medicationId,
    });
    if (!result.affected) {
      throw new NotFoundException({
        code: FAVORITE_MEDICATION_ERRORS.NOT_FAVORITE,
        message: "Medication is not in this pharmacist's favorites",
      });
    }
    return { medication_id: medicationId, removed: true };
  }
}
