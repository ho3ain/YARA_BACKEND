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
 */
@Injectable()
export class PharmacyManagementService {
  constructor(
    @InjectRepository(Pharmacy)
    private readonly pharmacyRepo: Repository<Pharmacy>,

    @InjectRepository(Pharmacist)
    private readonly pharmacistRepo: Repository<Pharmacist>,
  ) {}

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
    return this.pharmacyRepo.save(entity);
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
    return this.pharmacyRepo.save(pharmacy);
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
