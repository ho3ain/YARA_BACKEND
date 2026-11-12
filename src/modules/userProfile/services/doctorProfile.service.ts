import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { AuditService } from '../../audit/services/audit.service';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { Doctor } from '../../../entities/user-profiles/doctor.entity';
import { UpdateDoctorProfileDto } from '../dto/update-doctor-profile.dto';

/**
 * OPS-013 — the doctor professional profile.
 *
 * `PATCH me` is an UPSERT: a doctor user provisioned in OPS-010 has no
 * profile row until they create one, so the first update creates it (names +
 * a non-empty license required — the DB CHECK is the hard stop, the service
 * is the friendly one) and later updates edit it. Every transition writes its
 * roadmap audit event: `doctor.profile.create` / `doctor.profile.update`.
 * Verification fields are never written here — that workflow is OPS-014's.
 *
 * Object-level access lives in the controller: a doctor reaches only `me`;
 * another doctor's profile is reachable exclusively through the admin routes
 * gated by `users.manage`.
 */
@Injectable()
export class DoctorProfileService {
  constructor(
    @InjectRepository(Doctor)
    private readonly doctorRepo: Repository<Doctor>,
    private readonly audit: AuditService,
  ) {}

  async getDoctorMe(userId: string): Promise<Doctor> {
    const doctor = await this.doctorRepo.findOne({
      where: { user_id: userId },
    });
    if (!doctor) throw new NotFoundException('Doctor profile not found');
    return doctor;
  }

  async getDoctorProfileForAdmin(targetUserId: string): Promise<Doctor> {
    return this.getDoctorMe(targetUserId);
  }

  async updateDoctorMe(
    actor: AuthenticatedUser,
    dto: UpdateDoctorProfileDto,
  ): Promise<Doctor> {
    const existing = await this.doctorRepo.findOne({
      where: { user_id: actor.user_id },
    });

    if (!existing) {
      return this.createProfile(actor, dto);
    }
    return this.updateProfile(actor, existing, dto);
  }

  async updateDoctorProfileForAdmin(
    actor: AuthenticatedUser,
    targetUserId: string,
    dto: UpdateDoctorProfileDto,
  ): Promise<Doctor> {
    const existing = await this.getDoctorMe(targetUserId);
    return this.updateProfile(actor, existing, dto);
  }

  private async createProfile(
    actor: AuthenticatedUser,
    dto: UpdateDoctorProfileDto,
  ): Promise<Doctor> {
    // Creation needs the complete professional identity; partial creation
    // would violate the license CHECK anyway — fail with a readable 400.
    if (!dto.first_name || !dto.last_name || !dto.license_number?.trim()) {
      throw new BadRequestException(
        'Creating a doctor profile requires first_name, last_name and a non-empty license_number',
      );
    }

    const doctor = await this.doctorRepo.save(
      this.doctorRepo.create({
        user_id: actor.user_id,
        first_name: dto.first_name,
        last_name: dto.last_name,
        license_number: dto.license_number,
        profile_picture_url: dto.profile_picture_url ?? null,
        // OPS-014: a new professional identity enters the verification queue.
        verification_status: 'PENDING',
      }),
    );

    await this.audit.log({
      entityType: 'doctor_profile',
      entityId: doctor.doctor_id,
      action: 'doctor.profile.create',
      userId: actor.user_id,
      payload: {
        user_id: actor.user_id,
        license_number: doctor.license_number,
        created_by: actor.user_id,
      },
    });

    return doctor;
  }

  private async updateProfile(
    actor: AuthenticatedUser,
    existing: Doctor,
    dto: UpdateDoctorProfileDto,
  ): Promise<Doctor> {
    for (const field of [
      'first_name',
      'last_name',
      'license_number',
    ] as const) {
      if (
        dto[field] !== undefined &&
        (typeof dto[field] !== 'string' || !dto[field].trim())
      )
        throw new BadRequestException(`${field} cannot be empty`);
    }
    // Do not silently replace an approved identity/license with a declared
    // claim. Until a separately reviewed pending-change workflow exists,
    // both self-service and generic admin profile editing fail closed.
    if (
      existing.verification_status === 'APPROVED' &&
      (['first_name', 'last_name', 'license_number'] as const).some(
        (field) => dto[field] !== undefined && dto[field] !== existing[field],
      )
    ) {
      throw new ConflictException('VERIFIED_IDENTITY_CHANGE_REQUIRES_REVIEW');
    }
    const changes: Record<string, unknown> = {};
    if (dto.first_name !== undefined) changes.first_name = dto.first_name;
    if (dto.last_name !== undefined) changes.last_name = dto.last_name;
    if (dto.license_number !== undefined) {
      if (!dto.license_number.trim()) {
        throw new BadRequestException('license_number cannot be empty');
      }
      changes.license_number = dto.license_number;
    }
    if (dto.profile_picture_url !== undefined) {
      changes.profile_picture_url = dto.profile_picture_url;
    }

    if (Object.keys(changes).length === 0) {
      return existing;
    }

    await this.doctorRepo.update({ doctor_id: existing.doctor_id }, changes);
    const saved = await this.doctorRepo.findOne({
      where: { doctor_id: existing.doctor_id },
    });

    await this.audit.log({
      entityType: 'doctor_profile',
      entityId: existing.doctor_id,
      action: 'doctor.profile.update',
      userId: actor.user_id,
      payload: {
        user_id: existing.user_id,
        changed_fields: Object.keys(changes),
        changed_by: actor.user_id,
      },
    });

    return saved as Doctor;
  }
}
