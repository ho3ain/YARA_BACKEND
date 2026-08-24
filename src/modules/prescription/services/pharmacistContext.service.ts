import { Injectable, ForbiddenException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Pharmacist } from '../../../entities/user-profiles/pharmacist.entity';

/**
 * Pharmacist Context Service.
 *
 * PRE-002: Resolves the canonical Pharmacist identity for an
 * authenticated User. Returns the Pharmacist entity (with
 * pharmacist_id), not a user_id. Services that need a
 * pharmacist_id MUST go through this service.
 *
 * Also exposes a permission check: a pharmacist belongs to a
 * pharmacy only via the canonical `Pharmacy.owner_pharmacist_id`
 * relation. The legacy `Pharmacist.pharmacy_id` column is NOT
 * consulted by this service (deprecated in PHA-002).
 */
@Injectable()
export class PharmacistContextService {
  constructor(
    @InjectRepository(Pharmacist)
    private readonly pharmacistRepo: Repository<Pharmacist>,
  ) {}

  /**
   * Returns the canonical Pharmacist for a User.
   * Throws ForbiddenException if no Pharmacist row exists.
   */
  async getPharmacistByUserId(userId: string): Promise<Pharmacist> {
    const pharmacist = await this.pharmacistRepo.findOne({
      where: { user_id: userId },
    });
    if (!pharmacist) {
      throw new ForbiddenException('No pharmacist profile for this user');
    }
    return pharmacist;
  }

  /**
   * Returns the canonical Pharmacist for a User, asserting that
   * the pharmacist owns (or is staff of) a Pharmacy.
   *
   * The owning pharmacy is determined by `Pharmacy.owner_pharmacist_id`.
   * If you need a staff-of check, extend this method to use
   * `PharmacyBranch.pharmacist_id` (a future column).
   */
  async getPharmacistWithPharmacy(userId: string): Promise<{
    pharmacist: Pharmacist;
    pharmacyId: string;
  }> {
    const pharmacist = await this.getPharmacistByUserId(userId);

    // Use the canonical ownership column. The legacy pharmacist.pharmacy_id
    // is NOT trusted for authorization.
    const pharmacyId = await this.findOwnedPharmacy(pharmacist.pharmacist_id);
    if (!pharmacyId) {
      throw new ForbiddenException(
        'Pharmacist is not the owner of any pharmacy',
      );
    }
    return { pharmacist, pharmacyId };
  }

  /**
   * Find the pharmacy owned by the given pharmacist. This intentionally
   * avoids the deprecated `Pharmacist.pharmacy_id` column.
   */
  private async findOwnedPharmacy(
    pharmacistId: string,
  ): Promise<string | null> {
    // Lazy import to avoid circular module references at construction time.
    const { Pharmacy } = await import(
      '../../../entities/pharmacy/pharmacy.entity'
    );
    const { pharmacistRepo } = await import(
      '../../../entities/user-profiles/pharmacist.entity'
    );
    const repo = this.pharmacistRepo.manager.getRepository(Pharmacy);
    const owned = await repo.findOne({
      where: { owner_pharmacist_id: pharmacistId },
    });
    void pharmacistRepo;
    return owned?.pharmacy_id ?? null;
  }
}
