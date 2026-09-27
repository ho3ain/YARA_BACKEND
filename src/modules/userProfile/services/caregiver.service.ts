import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, MoreThan, Repository } from 'typeorm';
import { createHash, randomBytes } from 'crypto';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { Caregiver } from '../../../entities/user-profiles/caregiver.entity';
import { PatientCaregiver } from '../../../entities/user-profiles/patient-caregiver.entity';
import { CaregiverInvite } from '../../../entities/user-profiles/caregiver-invite.entity';
import { PatientCaregiverAuditLog } from '../../../entities/user-profiles/patient-caregiver-audit-logs.entity';
import { UpdateCaregiverProfileDto } from '../dto/update-caregiver-profile.dto';
import {
  CaregiverPermission,
  normalizeCaregiverPermission,
} from '../enums/caregiver-permission.enum';
import { ProfileEventsService } from './profileEvents.service';

@Injectable()
export class CaregiverService {
  constructor(
    @InjectRepository(Patient)
    private readonly patientRepo: Repository<Patient>,
    @InjectRepository(Caregiver)
    private readonly caregiverRepo: Repository<Caregiver>,
    @InjectRepository(PatientCaregiver)
    private readonly patientCaregiverRepo: Repository<PatientCaregiver>,
    @InjectRepository(CaregiverInvite)
    private readonly inviteRepo: Repository<CaregiverInvite>,
    @InjectRepository(PatientCaregiverAuditLog)
    private readonly auditRepo: Repository<PatientCaregiverAuditLog>,
    private readonly profileEvents: ProfileEventsService,
  ) {}

  private normalizePermissions(
    permissions: readonly unknown[],
  ): CaregiverPermission[] {
    const normalized = permissions.map(normalizeCaregiverPermission);
    if (normalized.some((permission) => permission === null)) {
      throw new BadRequestException('Invalid caregiver permission');
    }

    return [...new Set(normalized as CaregiverPermission[])];
  }

  private isUniqueViolation(error: unknown): boolean {
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      error.code === '23505'
    );
  }

  private async getPatientByUserIdOrFail(user_id: string) {
    const patient = await this.patientRepo.findOne({ where: { user_id } });
    if (!patient) throw new NotFoundException('Patient profile not found');
    return patient;
  }

  private async getCaregiverByUserIdOrFail(user_id: string) {
    const caregiver = await this.caregiverRepo.findOne({ where: { user_id } });
    if (!caregiver) throw new NotFoundException('Caregiver profile not found');
    return caregiver;
  }

  async getCaregiverMe(user_id: string) {
    return this.getCaregiverByUserIdOrFail(user_id);
  }

  async updateCaregiverMe(user_id: string, dto: UpdateCaregiverProfileDto) {
    const caregiver = await this.getCaregiverByUserIdOrFail(user_id);
    // B8 — defense in depth: the DTO whitelist + ValidationPipe(strip/whitelist)
    // is the first gate, but the write itself names ONLY the fields this
    // endpoint owns — a hostile or future-added key can never reach the
    // repository update, and the caregiver can never mutate another row's
    // identity fields (the row is scoped by THEIR user_id above).
    const patch: UpdateCaregiverProfileDto = {};
    if (dto.first_name !== undefined) patch.first_name = dto.first_name;
    if (dto.last_name !== undefined) patch.last_name = dto.last_name;
    if (dto.relationship_to_patient !== undefined)
      patch.relationship_to_patient = dto.relationship_to_patient;
    if (dto.profile_picture_url !== undefined)
      patch.profile_picture_url = dto.profile_picture_url;
    if (dto.avatar_color !== undefined) patch.avatar_color = dto.avatar_color;
    if (dto.avatar_icon !== undefined) patch.avatar_icon = dto.avatar_icon;
    await this.caregiverRepo.update(
      { caregiver_id: caregiver.caregiver_id },
      patch,
    );
    return this.caregiverRepo.findOne({
      where: { caregiver_id: caregiver.caregiver_id },
    });
  }

  async listPatientCaregivers(patient_user_id: string, page = 1, limit = 10) {
    const patient = await this.getPatientByUserIdOrFail(patient_user_id);
    const [data, total] = await this.patientCaregiverRepo.findAndCount({
      where: { patient_id: patient.patient_id, deleted_at: IsNull() },
      relations: ['caregiver'],
      skip: (page - 1) * limit,
      take: limit,
      order: { created_at: 'DESC' },
    });

    return {
      data,
      meta: { total, page, last_page: Math.ceil(total / limit) },
    };
  }

  async addPatientCaregiver(
    patient_user_id: string,
    caregiver_id: string,
    permissions: CaregiverPermission[],
  ) {
    const normalizedPermissions = this.normalizePermissions(permissions);
    const patient = await this.getPatientByUserIdOrFail(patient_user_id);
    const caregiver = await this.caregiverRepo.findOne({
      where: { caregiver_id },
    });
    if (!caregiver) throw new NotFoundException('Caregiver not found');

    return this.patientCaregiverRepo.manager.transaction(async (manager) => {
      const relationRepo = manager.getRepository(PatientCaregiver);
      const auditRepo = manager.getRepository(PatientCaregiverAuditLog);
      const existing = await relationRepo.findOne({
        where: { patient_id: patient.patient_id, caregiver_id },
        withDeleted: true,
      });

      if (existing && !existing.deleted_at) return existing;

      let relationship: PatientCaregiver;
      let action: 'ADD_CAREGIVER' | 'RESTORE_CAREGIVER';

      if (existing) {
        existing.deleted_at = null;
        existing.permissions = normalizedPermissions;
        relationship = await relationRepo.save(existing);
        action = 'RESTORE_CAREGIVER';
      } else {
        try {
          relationship = await relationRepo.save(
            relationRepo.create({
              patient_id: patient.patient_id,
              caregiver_id,
              permissions: normalizedPermissions,
            }),
          );
        } catch (error: unknown) {
          if (this.isUniqueViolation(error)) {
            throw new BadRequestException(
              'Caregiver relationship already exists',
            );
          }
          throw error;
        }
        action = 'ADD_CAREGIVER';
      }

      await auditRepo.save({
        patient_id: patient.patient_id,
        caregiver_id,
        action,
        performed_by: patient_user_id,
        new_permissions: normalizedPermissions,
      });

      this.profileEvents.emitCaregiverAdded({
        patient_id: patient.patient_id,
        caregiver_id,
        added_by: patient_user_id,
        permissions: normalizedPermissions,
        timestamp: new Date(),
      });

      return relationship;
    });
  }

  async updatePatientCaregiverPermissions(
    patient_user_id: string,
    caregiver_id: string,
    permissions: CaregiverPermission[],
  ) {
    const normalizedPermissions = this.normalizePermissions(permissions);
    const patient = await this.getPatientByUserIdOrFail(patient_user_id);

    return this.patientCaregiverRepo.manager.transaction(async (manager) => {
      const relationRepo = manager.getRepository(PatientCaregiver);
      const auditRepo = manager.getRepository(PatientCaregiverAuditLog);
      const existing = await relationRepo.findOne({
        where: {
          patient_id: patient.patient_id,
          caregiver_id,
          deleted_at: IsNull(),
        },
      });
      if (!existing) {
        throw new NotFoundException('Caregiver relation not found');
      }

      const old_permissions = existing.permissions ?? [];
      existing.permissions = normalizedPermissions;
      const saved = await relationRepo.save(existing);

      await auditRepo.save({
        patient_id: patient.patient_id,
        caregiver_id,
        action: 'UPDATE_PERMISSIONS',
        performed_by: patient_user_id,
        old_permissions,
        new_permissions: normalizedPermissions,
      });
      return saved;
    });
  }

  async deletePatientCaregiver(patient_user_id: string, caregiver_id: string) {
    const patient = await this.getPatientByUserIdOrFail(patient_user_id);

    return this.patientCaregiverRepo.manager.transaction(async (manager) => {
      const relationRepo = manager.getRepository(PatientCaregiver);
      const auditRepo = manager.getRepository(PatientCaregiverAuditLog);
      const existing = await relationRepo.findOne({
        where: { patient_id: patient.patient_id, caregiver_id },
        withDeleted: true,
      });
      if (!existing) {
        throw new NotFoundException('Caregiver relation not found');
      }
      if (existing.deleted_at) {
        return { deleted: true, already_revoked: true };
      }

      await relationRepo.softDelete({
        patient_id: patient.patient_id,
        caregiver_id,
      });
      await auditRepo.save({
        patient_id: patient.patient_id,
        caregiver_id,
        action: 'REVOKE_CAREGIVER',
        performed_by: patient_user_id,
        old_permissions: existing.permissions,
      });
      this.profileEvents.emitCaregiverRemoved({
        patient_id: patient.patient_id,
        caregiver_id,
        removed_by: patient_user_id,
        timestamp: new Date(),
      });
      return { deleted: true, already_revoked: false };
    });
  }

  async inviteCaregiver(
    patient_user_id: string,
    email: string,
    permissions: CaregiverPermission[],
  ) {
    const normalizedPermissions = this.normalizePermissions(permissions);
    const patient = await this.getPatientByUserIdOrFail(patient_user_id);

    return this.inviteRepo.manager.transaction(async (manager) => {
      const inviteRepo = manager.getRepository(CaregiverInvite);
      const auditRepo = manager.getRepository(PatientCaregiverAuditLog);
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const inviteCountToday = await inviteRepo.count({
        where: {
          patient_id: patient.patient_id,
          created_at: MoreThan(today),
        },
      });
      if (inviteCountToday >= 5) {
        throw new BadRequestException('Invite limit reached for today');
      }

      const existingPending = await inviteRepo.findOne({
        where: { patient_id: patient.patient_id, email, status: 'pending' },
      });
      if (existingPending) {
        throw new BadRequestException('Pending invite already exists');
      }

      const rawToken = randomBytes(32).toString('hex');
      const hashedToken = createHash('sha256').update(rawToken).digest('hex');
      const saved = await inviteRepo.save(
        inviteRepo.create({
          patient_id: patient.patient_id,
          email,
          token: hashedToken,
          permissions: normalizedPermissions,
          expires_at: new Date(Date.now() + 1000 * 60 * 60 * 24),
          status: 'pending',
        }),
      );

      await auditRepo.save({
        patient_id: patient.patient_id,
        action: 'INVITE_SENT',
        performed_by: patient_user_id,
        new_permissions: normalizedPermissions,
      });
      this.profileEvents.emitCaregiverInviteSent({
        patient_id: patient.patient_id,
        email,
        invited_by: patient_user_id,
        invite_id: saved.id,
        timestamp: new Date(),
      });

      return {
        invite_id: saved.id,
        invite_token: rawToken,
        expires_at: saved.expires_at,
      };
    });
  }

  async acceptCaregiverInvite(token: string, caregiver_user_id: string) {
    return this.inviteRepo.manager.transaction(async (manager) => {
      const inviteRepo = manager.getRepository(CaregiverInvite);
      const relationRepo = manager.getRepository(PatientCaregiver);
      const auditRepo = manager.getRepository(PatientCaregiverAuditLog);
      const caregiverRepo = manager.getRepository(Caregiver);
      const hashedToken = createHash('sha256').update(token).digest('hex');
      const invite = await inviteRepo
        .createQueryBuilder('invite')
        .setLock('pessimistic_write')
        .where('invite.token = :token', { token: hashedToken })
        .getOne();

      if (!invite) throw new NotFoundException('Invite not found');
      if (invite.status !== 'pending') {
        throw new BadRequestException('Invite already used');
      }
      if (invite.expires_at < new Date()) {
        throw new BadRequestException('Invite expired');
      }

      const caregiver = await caregiverRepo.findOne({
        where: { user_id: caregiver_user_id },
      });
      if (!caregiver) throw new NotFoundException('Caregiver not found');

      const normalizedPermissions = this.normalizePermissions(
        invite.permissions ?? [],
      );
      const existing = await relationRepo.findOne({
        where: {
          patient_id: invite.patient_id,
          caregiver_id: caregiver.caregiver_id,
        },
        withDeleted: true,
      });
      if (existing && !existing.deleted_at) {
        throw new BadRequestException('Caregiver already linked');
      }

      let relationship: PatientCaregiver;
      let action = 'INVITE_ACCEPTED';
      if (existing) {
        existing.deleted_at = null;
        existing.permissions = normalizedPermissions;
        relationship = await relationRepo.save(existing);
        action = 'INVITE_ACCEPTED_RESTORED';
      } else {
        try {
          relationship = await relationRepo.save(
            relationRepo.create({
              patient_id: invite.patient_id,
              caregiver_id: caregiver.caregiver_id,
              permissions: normalizedPermissions,
            }),
          );
        } catch (error: unknown) {
          if (this.isUniqueViolation(error)) {
            throw new BadRequestException(
              'Caregiver relationship already exists',
            );
          }
          throw error;
        }
      }

      invite.status = 'accepted';
      invite.accepted_at = new Date();
      await inviteRepo.save(invite);
      await auditRepo.save({
        patient_id: invite.patient_id,
        caregiver_id: caregiver.caregiver_id,
        action,
        performed_by: caregiver.user_id,
        new_permissions: normalizedPermissions,
      });
      this.profileEvents.emitCaregiverInviteAccepted({
        patient_id: invite.patient_id,
        caregiver_id: caregiver.caregiver_id,
        invite_id: invite.id,
        timestamp: new Date(),
      });
      return relationship;
    });
  }
}
