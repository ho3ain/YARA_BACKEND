import { Injectable, ForbiddenException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import { Pharmacist } from '../../../entities/user-profiles/pharmacist.entity';
import { Pharmacy } from '../../../entities/pharmacy/pharmacy.entity';
import { OrganizationContextService } from '../../organization/services/organization-context.service';

/**
 * Pharmacist Context Service.
 *
 * PRE-002: Resolves the canonical Pharmacist identity for an
 * authenticated User. Returns the Pharmacist entity (with
 * pharmacist_id), not a user_id. Services that need a
 * pharmacist_id MUST go through this service.
 *
 * OPS-012: the pharmacy scope is now derived from ORGANIZATION MEMBERSHIP —
 * an active `organization_member` row whose organization is linked to a
 * pharmacy via `pharmacies.organization_id`. That is the single
 * authorization source (the Phase 0.5 lock). Two older paths survive ONLY as
 * explicit, ordered fallbacks so existing consumers keep working during the
 * transition, in this order:
 *
 *   1. membership (canonical — owners are members through the backfill);
 *   2. `Pharmacy.owner_pharmacist_id` (canonical since PHA-001, for rows the
 *      backfill could not mirror);
 *   3. `Pharmacist.pharmacy_id` (deprecated PHA-002 compat path, read-only).
 *
 * When none matches, access is denied — fail closed.
 */
@Injectable()
export class PharmacistContextService {
  constructor(
    @InjectRepository(Pharmacist)
    private readonly pharmacistRepo: Repository<Pharmacist>,
    private readonly organizationContext: OrganizationContextService,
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
   * Returns the canonical Pharmacist for a User and the pharmacy whose data
   * this actor may work on. Resolution order: membership → ownership →
   * deprecated legacy column (see the class doc — tiers 2 and 3 are
   * transition fallbacks with a documented retirement).
   */
  async getPharmacistWithPharmacy(userId: string): Promise<{
    pharmacist: Pharmacist;
    pharmacyId: string;
  }> {
    const pharmacist = await this.getPharmacistByUserId(userId);

    // Tier 1 (canonical): active membership in a pharmacy organization.
    const membershipPharmacyId = await this.findMembershipPharmacy(userId);
    if (membershipPharmacyId) {
      return { pharmacist, pharmacyId: membershipPharmacyId };
    }

    // Tier 2 (fallback): direct ownership, the pre-OPS-012 canonical path.
    const ownedPharmacyId = await this.findOwnedPharmacy(
      pharmacist.pharmacist_id,
    );
    if (ownedPharmacyId) {
      return { pharmacist, pharmacyId: ownedPharmacyId };
    }

    // Tier 3 (deprecated compat): the legacy column, read-only. New rows
    // must never rely on this tier.
    if (pharmacist.pharmacy_id) {
      return { pharmacist, pharmacyId: pharmacist.pharmacy_id };
    }

    throw new ForbiddenException(
      'Pharmacist has no active pharmacy membership',
    );
  }

  /**
   * The membership path: the actor's active pharmacy-organization
   * memberships, resolved to linked pharmacies (oldest membership first, a
   * deterministic order while multi-pharmacy membership has no consumer).
   */
  private async findMembershipPharmacy(userId: string): Promise<string | null> {
    const memberships =
      await this.organizationContext.getActiveOrganizationsByKind(
        userId,
        'pharmacy',
      );
    if (!memberships.length) return null;

    const orgIds = memberships.map((m) => m.organization_id);
    const pharmacies = await this.pharmacistRepo.manager
      .getRepository(Pharmacy)
      .find({
        where: { organization_id: In(orgIds) },
      });
    if (!pharmacies.length) return null;

    const oldestFirst = memberships.sort(
      (a, b) => a.joined_at.getTime() - b.joined_at.getTime(),
    );
    for (const membership of oldestFirst) {
      const match = pharmacies.find(
        (p) => p.organization_id === membership.organization_id,
      );
      if (match) return match.pharmacy_id;
    }
    return null;
  }

  /**
   * Tier-2 fallback only: the direct-ownership column. New authorization
   * decisions must not grow new uses of this method.
   */
  private async findOwnedPharmacy(
    pharmacistId: string,
  ): Promise<string | null> {
    const repo = this.pharmacistRepo.manager.getRepository(Pharmacy);
    const owned = await repo.findOne({
      where: { owner_pharmacist_id: pharmacistId },
    });
    return owned?.pharmacy_id ?? null;
  }
}
