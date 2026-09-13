import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Pharmacist } from '../../../entities/user-profiles/pharmacist.entity';
import { UpdatePharmacistProfileDto } from '../dto/update-pharmacist-profile.dto';

/**
 * OPS-072 — pharmacist profile lifecycle.
 *
 * REGISTRATION GAP, CLOSED: `POST /auth/register/pharmacist` creates ONLY the
 * auth user (role pharmacist) — no user_profiles.pharmacists row exists, so a
 * freshly registered pharmacist had NO canonical home for their license
 * number and it was silently discarded. The CANONICAL persistence path is
 * PATCH /pharmacist/profile/me (the DTO already carries license_number), so
 * updatePharmacistMe now CREATES the profile row on first save
 * (create-if-absent). This is the minimal backward-compatible fix: no second
 * write path, no invented endpoint — the documented PATCH becomes the
 * one-stop profile bootstrap.
 *
 * Create rules (mirroring the real DB schema, never weaker):
 *   - first_name and last_name are REQUIRED on create (NOT NULL columns);
 *   - license_number is UNIQUE — a duplicate is a 409, checked before the
 *     write (same pattern as pharmacyManagement.updatePharmacy).
 *
 * GET keeps its 404 semantics for a not-yet-created profile (existing
 * contract); the panel renders the first-save state for exactly that case.
 */
@Injectable()
export class PharmacistProfileService {
  constructor(
    @InjectRepository(Pharmacist)
    private readonly pharmacistRepo: Repository<Pharmacist>,
  ) {}

  async getPharmacistMe(user_id: string) {
    const pharmacist = await this.pharmacistRepo.findOne({
      where: { user_id },
    });
    if (!pharmacist)
      throw new NotFoundException('Pharmacist profile not found');
    return pharmacist;
  }

  async updatePharmacistMe(user_id: string, dto: UpdatePharmacistProfileDto) {
    const existing = await this.pharmacistRepo.findOne({
      where: { user_id },
    });

    if (!existing) {
      // First save == profile creation. The NOT NULL identity columns must be
      // provided by the caller; the server never fabricates placeholder names.
      if (!dto.first_name?.trim() || !dto.last_name?.trim()) {
        throw new BadRequestException(
          'first_name and last_name are required to create the pharmacist profile',
        );
      }
      await this.assertLicenseAvailable(dto.license_number);
      await this.pharmacistRepo.insert(
        this.pharmacistRepo.create({
          user_id,
          first_name: dto.first_name,
          last_name: dto.last_name,
          ...(dto.license_number !== undefined
            ? { license_number: dto.license_number }
            : {}),
          ...(dto.profile_picture_url !== undefined
            ? { profile_picture_url: dto.profile_picture_url }
            : {}),
        }),
      );
      return this.pharmacistRepo.findOne({ where: { user_id } });
    }

    if (
      dto.license_number !== undefined &&
      dto.license_number !== existing.license_number
    ) {
      await this.assertLicenseAvailable(dto.license_number);
    }

    await this.pharmacistRepo.update(
      { pharmacist_id: existing.pharmacist_id },
      dto,
    );
    return this.pharmacistRepo.findOne({
      where: { pharmacist_id: existing.pharmacist_id },
    });
  }

  /** license_number is UNIQUE at the DB — surface a 409, not a 500. */
  private async assertLicenseAvailable(licenseNumber?: string) {
    if (!licenseNumber) return;
    const taken = await this.pharmacistRepo.exist({
      where: { license_number: licenseNumber },
    });
    if (taken) {
      throw new ConflictException('license_number already exists');
    }
  }
}
