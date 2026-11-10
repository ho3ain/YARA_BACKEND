import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Pharmacist } from '../../../entities/user-profiles/pharmacist.entity';
import { User } from '../../../entities/auth/user.entity';
import { UpdatePharmacistProfileDto } from '../dto/update-pharmacist-profile.dto';
import { isUniqueViolation } from '../../../common/utils/unique-violation';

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
    @InjectRepository(User)
    private readonly usersRepo: Repository<User>,
  ) {}

  async getPharmacistMe(user_id: string) {
    const pharmacist = await this.pharmacistRepo.findOne({
      where: { user_id },
    });
    if (!pharmacist)
      throw new NotFoundException('Pharmacist profile not found');
    // PHR Phase-3 (additive): the actor's OWN contact identity (auth.users),
    // read-only for the user-profile page. Phone change has no backend
    // capability (the column is the login identity) — exposing it read-only
    // keeps the UI honest instead of rendering a dead input.
    const user = await this.usersRepo.findOne({
      where: { user_id },
      select: ['user_id', 'email', 'phone_number'],
    });
    return {
      ...pharmacist,
      email: user?.email ?? null,
      phone_number: user?.phone_number ?? null,
    };
  }

  async updatePharmacistMe(user_id: string, dto: UpdatePharmacistProfileDto) {
    const existing = await this.pharmacistRepo.findOne({
      where: { user_id },
    });

    for (const field of [
      'first_name',
      'last_name',
      'license_number',
    ] as const) {
      if (
        dto[field] !== undefined &&
        (typeof dto[field] !== 'string' || !dto[field]!.trim())
      )
        throw new BadRequestException(`${field} cannot be empty`);
    }
    if (!existing) {
      // First save == profile creation. The NOT NULL identity columns must be
      // provided by the caller; the server never fabricates placeholder names.
      if (
        !dto.first_name?.trim() ||
        !dto.last_name?.trim() ||
        !dto.license_number?.trim()
      ) {
        throw new BadRequestException(
          'first_name, last_name and license_number are required to create the pharmacist profile',
        );
      }
      await this.assertLicenseAvailable(dto.license_number);
      try {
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
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new ConflictException('license_number already exists');
        }
        throw error;
      }
      return this.getPharmacistMe(user_id);
    }

    if (
      dto.license_number !== undefined &&
      dto.license_number !== existing.license_number
    ) {
      await this.assertLicenseAvailable(dto.license_number);
    }

    try {
      await this.pharmacistRepo.update(
        { pharmacist_id: existing.pharmacist_id },
        dto,
      );
    } catch (error) {
      // Race-safe: concurrent duplicate licenses land on the DB unique
      // constraint — same 409 as the pre-check, never a 500.
      if (isUniqueViolation(error)) {
        throw new ConflictException('license_number already exists');
      }
      throw error;
    }
    return this.getPharmacistMe(user_id);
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
