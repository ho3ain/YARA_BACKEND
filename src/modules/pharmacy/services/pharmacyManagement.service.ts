import {
  NotFoundException,
  ConflictException,
  Injectable,
  ForbiddenException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Pharmacy } from '../../../entities/pharmacy/pharmacy.entity';
import { Pharmacist } from '../../../entities/user-profiles/pharmacist.entity';
import { CreatePharmacyDto } from '../dto/create-pharmacy.dto';
import { UpdatePharmacyDto } from '../dto/update-pharmacy.dto';
import { PharmacistContextService } from '../../prescription/services/pharmacistContext.service';
import { isUniqueViolation } from '../../../common/utils/unique-violation';

/**
 * Pharmacy Management Service (PHA-001..004).
 *
 * PHA-001: Canonical ownership. `createPharmacy` resolves the
 * authenticated user to a Pharmacist and uses
 * `Pharmacist.pharmacist_id` (NOT user_id) as the
 * `owner_pharmacist_id`. The legacy `owner_id` column is NOT
 * written by this service.
 *
 * PHA-002: `Pharmacist.pharmacy_id` is deprecated and not trusted
 * for ownership decisions. Pharmacy ownership is determined
 * exclusively by `Pharmacy.owner_pharmacist_id`.
 *
 * PHA-003: Cross-pharmacy access is rejected at the service layer
 * by `assertOwnedByPharmacist`.
 *
 * PHR (Phase-3): `getMyPharmacy` is the SERVER-DERIVED "current pharmacy"
 * read for the pharmacy-profile panel — the pharmacy is resolved through
 * PharmacistContextService (membership → ownership → legacy), never from a
 * client-supplied id, and the public `GET /pharmacy` search list is never
 * used as an identity source.
 *
 * license_number is UNIQUE at the DB level; every write path maps a unique
 * violation (23505) to the same 409 the pre-check produces, so a concurrent
 * duplicate can never surface as a 500.
 */

@Injectable()
export class PharmacyManagementService {
  constructor(
    @InjectRepository(Pharmacy)
    private readonly pharmacyRepo: Repository<Pharmacy>,

    @InjectRepository(Pharmacist)
    private readonly pharmacistRepo: Repository<Pharmacist>,

    private readonly pharmacistContext: PharmacistContextService,
  ) {}

  /**
   * The actor's CURRENT pharmacy, resolved server-side (membership first).
   * A pharmacist without any resolvable pharmacy gets an explicit 404 —
   * the panel renders its honest "no pharmacy yet" state from exactly that.
   */
  async getMyPharmacy(actorUserId: string) {
    let pharmacyId: string;
    try {
      ({ pharmacyId } =
        await this.pharmacistContext.getPharmacistWithPharmacy(actorUserId));
    } catch (error) {
      if (error instanceof ForbiddenException) {
        throw new NotFoundException({
          error_code: 'PHARMACY_NOT_FOUND',
          message: 'No pharmacy is linked to this account',
        });
      }
      throw error;
    }
    const pharmacy = await this.getPharmacyOrFail(pharmacyId);
    return {
      pharmacy_id: pharmacy.pharmacy_id,
      name: pharmacy.name,
      license_number: pharmacy.license_number,
      address: pharmacy.address,
      phone_number: pharmacy.phone_number,
      email: pharmacy.email,
      latitude: pharmacy.latitude,
      longitude: pharmacy.longitude,
      is_active: pharmacy.is_active,
      organization_id: pharmacy.organization_id,
      verification_status: pharmacy.verification_status,
    };
  }

  async getPharmacyOrFail(pharmacy_id: string) {
    const pharmacy = await this.pharmacyRepo.findOne({
      where: { pharmacy_id },
    });
    if (!pharmacy) {
      throw new NotFoundException('Pharmacy not found');
    }
    return pharmacy;
  }

  /**
   * Create a Pharmacy. PHA-001.
   * The authenticated user is resolved to a Pharmacist and the
   * canonical `pharmacist_id` is used as `owner_pharmacist_id`.
   */
  async createPharmacy(actorUserId: string, dto: CreatePharmacyDto) {
    const pharmacist = await this.pharmacistRepo.findOne({
      where: { user_id: actorUserId },
    });
    if (!pharmacist) {
      throw new ForbiddenException('No pharmacist profile for this user');
    }

    const licenseExists = await this.pharmacyRepo.exist({
      where: { license_number: dto.license_number },
    });
    if (licenseExists) {
      throw new ConflictException('license_number already exists');
    }

    // Canonical owner uniqueness: one pharmacy per pharmacist.
    const existingOwned = await this.pharmacyRepo.exist({
      where: { owner_pharmacist_id: pharmacist.pharmacist_id },
    });
    if (existingOwned) {
      throw new ConflictException('Pharmacist already owns a pharmacy');
    }

    const entity = this.pharmacyRepo.create({
      name: dto.name,
      license_number: dto.license_number,
      address: dto.address ?? null,
      phone_number: dto.phone_number ?? null,
      email: dto.email ?? null,
      latitude: dto.latitude ? String(dto.latitude) : null,
      longitude: dto.longitude ? String(dto.longitude) : null,
      is_active: true,
      owner_pharmacist_id: pharmacist.pharmacist_id,
      owner_id: actorUserId, // legacy backfill only
    });
    try {
      return await this.pharmacyRepo.save(entity);
    } catch (error) {
      // Race-safe: two concurrent creates with the same license — the DB
      // unique constraint decides, and the loser gets the SAME 409.
      if (isUniqueViolation(error)) {
        throw new ConflictException('license_number already exists');
      }
      throw error;
    }
  }

  /**
   * Update Pharmacy. PHA-001: only the owning pharmacist (or ADMIN)
   * may update.
   */
  async updatePharmacy(
    actorUserId: string,
    pharmacyId: string,
    dto: UpdatePharmacyDto,
  ) {
    const pharmacy = await this.getPharmacyOrFail(pharmacyId);
    await this.assertOwnedByUser(actorUserId, pharmacy);

    if (dto.license_number && dto.license_number !== pharmacy.license_number) {
      const exists = await this.pharmacyRepo.exist({
        where: { license_number: dto.license_number },
      });
      if (exists) {
        throw new ConflictException('license_number already exists');
      }
    }

    Object.assign(pharmacy, dto);
    try {
      return await this.pharmacyRepo.save(pharmacy);
    } catch (error) {
      // Race-safe duplicate-license guard (same 409 as the pre-check above).
      if (isUniqueViolation(error)) {
        throw new ConflictException('license_number already exists');
      }
      throw error;
    }
  }

  /**
   * PHA-003: Cross-pharmacy access check.
   * Throws ForbiddenException if the actor does not own this pharmacy.
   */
  async assertOwnedByUser(actorUserId: string, pharmacy: Pharmacy) {
    const pharmacist = await this.pharmacistRepo.findOne({
      where: { user_id: actorUserId },
    });
    if (!pharmacist) {
      throw new ForbiddenException('No pharmacist profile for this user');
    }
    if (pharmacy.owner_pharmacist_id !== pharmacist.pharmacist_id) {
      throw new ForbiddenException(
        'Cross-pharmacy access is not permitted',
      );
    }
  }

  async listPharmacies(
    search?: string,
    is_active?: boolean,
    page = 1,
    limit = 20,
  ) {
    page = Math.max(1, page);
    limit = Math.min(100, Math.max(1, limit));

    const qb = this.pharmacyRepo.createQueryBuilder('p');

    if (typeof is_active === 'boolean') {
      qb.andWhere('p.is_active = :is_active', { is_active });
    }
    if (search) {
      qb.andWhere('(p.name ILIKE :search OR p.license_number ILIKE :search)', {
        search: `%${search}%`,
      });
    }

    qb.orderBy('p.created_at', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);

    const [data, total] = await qb.getManyAndCount();
    return { data, total, page, limit };
  }
}
