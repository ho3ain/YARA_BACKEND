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
import { Connection } from '../../../modules/connection/entities/connection.entity';
import { ConnectionStatus } from '../../../modules/connection/enums/connection-status.enum';
import { ConnectionType } from '../../../modules/connection/enums/connection-type.enum';
import { UpdateCaregiverProfileDto } from '../dto/update-caregiver-profile.dto';
import {
  CaregiverPermission,
  DEFAULT_OFF_PERMISSIONS,
  expandLegacyPermissions,
  impliedViewPermissions,
  isDefaultOffPermission,
  normalizeCaregiverPermission,
  normalizeCaregiverPermissionInput,
  PERMISSION_TIERS,
} from '../enums/caregiver-permission.enum';
import { ProfileEventsService } from './profileEvents.service';

/**
 * CaregiverService — manages Patient–Caregiver relationships.
 *
 * ARCHITECTURE NOTE: `Connection` is the single Source of Truth for all
 * patient↔caregiver relationships. `PatientCaregiver` is kept as
 * backward-compatible legacy for V1.0.0-frozen clients; no new business
 * logic writes to it directly.
 *
 * All caregiver relationship operations now flow through the generic
 * `Connection` system (requester=patient, acceptor=caregiver,
 * target=patient, connection_type=CAREGIVER).
 */
@Injectable()
export class CaregiverService {
  constructor(
    @InjectRepository(Patient)
    private readonly patientRepo: Repository<Patient>,
    @InjectRepository(Caregiver)
    private readonly caregiverRepo: Repository<Caregiver>,
    @InjectRepository(PatientCaregiver)
    private readonly patientCaregiverRepo: Repository<PatientCaregiver>,
    @InjectRepository(Connection)
    private readonly connectionRepo: Repository<Connection>,
    @InjectRepository(CaregiverInvite)
    private readonly inviteRepo: Repository<CaregiverInvite>,
    @InjectRepository(PatientCaregiverAuditLog)
    private readonly auditRepo: Repository<PatientCaregiverAuditLog>,
    private readonly profileEvents: ProfileEventsService,
  ) {}

  /* ═════════════════════════════════════════════════════════════════════
   * Permission normalization (new granular model with legacy compatibility)
   * ═════════════════════════════════════════════════════════════════════ */

  private normalizePermissions(
    permissions: readonly unknown[],
  ): CaregiverPermission[] {
    const normalized = permissions.map(normalizeCaregiverPermission);
    if (normalized.some((permission) => permission === null)) {
      throw new BadRequestException('Invalid caregiver permission');
    }
    return [...new Set(normalized as CaregiverPermission[])];
  }

  /**
   * Accept legacy VIEW_*/EDIT_* permission strings and expand them into the
   * new granular model. Default-off permissions are NOT auto-granted.
   */
  private expandAndNormalize(
    permissions: readonly unknown[],
  ): CaregiverPermission[] {
    const asStrings = permissions.map((p) => String(p));
    const expanded = expandLegacyPermissions(asStrings);
    const normalized = this.normalizePermissions(permissions);

    // Union of legacy expansion + explicitly provided normalized values
    const all = new Set([...expanded, ...normalized]);

    // Default-off permissions must be explicitly requested — do not grant
    // them through legacy mapping unless they were explicitly provided.
    const result: CaregiverPermission[] = [];
    for (const p of all) {
      if (isDefaultOffPermission(p) && !normalized.includes(p)) {
        continue; // skip default-off unless explicitly requested
      }
      result.push(p);
    }
    return result;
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

  /* ═════════════════════════════════════════════════════════════════════
   * Caregiver profile CRUD (unchanged)
   * ═════════════════════════════════════════════════════════════════════ */

  async getCaregiverMe(user_id: string) {
    return this.getCaregiverByUserIdOrFail(user_id);
  }

  async updateCaregiverMe(user_id: string, dto: UpdateCaregiverProfileDto) {
    const caregiver = await this.getCaregiverByUserIdOrFail(user_id);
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

  /* ═════════════════════════════════════════════════════════════════════
   * Relationship listing (reads from Connection as Source of Truth,
   * falls back to PatientCaregiver for legacy V1 clients)
   * ═════════════════════════════════════════════════════════════════════ */

  async listPatientCaregivers(patient_user_id: string, page = 1, limit = 10) {
    const patient = await this.getPatientByUserIdOrFail(patient_user_id);

    // Primary: Connection system (Source of Truth)
    const [connItems, connTotal] = await this.connectionRepo.findAndCount({
      where: {
        target_person_id: patient.patient_id,
        connection_type: ConnectionType.CAREGIVER,
        status: ConnectionStatus.ACTIVE,
      },
      relations: [],
      skip: (page - 1) * limit,
      take: limit,
      order: { created_at: 'DESC' },
    });

    // Legacy: PatientCaregiver (V1 frozen clients)
    const [legacyItems, legacyTotal] = await this.patientCaregiverRepo.findAndCount({
      where: { patient_id: patient.patient_id, deleted_at: IsNull() },
      relations: ['caregiver'],
      skip: (page - 1) * limit,
      take: limit,
      order: { created_at: 'DESC' },
    });

    // Merge: prefer Connection entries, deduplicate by caregiver_id
    const seen = new Set<string>();
    const merged: Array<{
      caregiver_id: string;
      permissions: string[] | null;
      created_at: Date;
      source: 'connection' | 'legacy';
    }> = [];

    for (const c of connItems) {
      if (seen.has(c.acceptor_person_id)) continue;
      seen.add(c.acceptor_person_id);
      merged.push({
        caregiver_id: c.acceptor_person_id,
        permissions: c.permissions,
        created_at: c.created_at,
        source: 'connection',
      });
    }

    for (const l of legacyItems) {
      if (seen.has(l.caregiver_id)) continue;
      seen.add(l.caregiver_id);
      merged.push({
        caregiver_id: l.caregiver_id,
        permissions: l.permissions ?? [],
        created_at: l.created_at,
        source: 'legacy',
      });
    }

    merged.sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
    const sliced = merged.slice((page - 1) * limit, page * limit);

    return {
      data: sliced,
      meta: {
        total: merged.length,
        page,
        last_page: Math.ceil(merged.length / limit),
      },
    };
  }

  /* ═════════════════════════════════════════════════════════════════════
   * Add caregiver — writes to Connection (Source of Truth),
   * keeps PatientCaregiver in sync for legacy readers
   * ═════════════════════════════════════════════════════════════════════ */

  async addPatientCaregiver(
    patient_user_id: string,
    caregiver_id: string,
    permissions: CaregiverPermission[],
  ) {
    const normalizedPermissions = this.expandAndNormalize(permissions);
    const patient = await this.getPatientByUserIdOrFail(patient_user_id);
    const caregiver = await this.caregiverRepo.findOne({
      where: { caregiver_id },
    });
    if (!caregiver) throw new NotFoundException('Caregiver not found');

    return this.connectionRepo.manager.transaction(async (manager) => {
      const connRepo = manager.getRepository(Connection);
      const auditRepo = manager.getRepository(PatientCaregiverAuditLog);
      const legacyRepo = manager.getRepository(PatientCaregiver);

      // Check for existing active connection
      const existingConn = await connRepo.findOne({
        where: {
          requester_person_id: patient.patient_id,
          acceptor_person_id: caregiver.caregiver_id,
          connection_type: ConnectionType.CAREGIVER,
          status: ConnectionStatus.ACTIVE,
        },
      });

      if (existingConn) {
        // Update permissions if changed
        const existingPerms = new Set(
          Array.isArray(existingConn.permissions)
            ? existingConn.permissions
            : [],
        );
        const newPerms = new Set(normalizedPermissions);
        const permsChanged =
          existingPerms.size !== newPerms.size ||
          [...existingPerms].some((p) => !newPerms.has(p));

        if (permsChanged) {
          existingConn.permissions = normalizedPermissions as unknown as string[];
          await connRepo.save(existingConn);
          await auditRepo.save({
            patient_id: patient.patient_id,
            caregiver_id: caregiver.caregiver_id,
            action: 'UPDATE_PERMISSIONS',
            performed_by: patient_user_id,
            old_permissions: [...existingPerms] as CaregiverPermission[],
            new_permissions: normalizedPermissions,
          });
        }
        return existingConn;
      }

      // Check for revoked connection (restore)
      const revokedConn = await connRepo.findOne({
        where: {
          requester_person_id: patient.patient_id,
          acceptor_person_id: caregiver.caregiver_id,
          connection_type: ConnectionType.CAREGIVER,
          status: ConnectionStatus.REVOKED,
        },
      });

      let connection: Connection;
      let action: 'ADD_CAREGIVER' | 'RESTORE_CAREGIVER';

      if (revokedConn) {
        revokedConn.status = ConnectionStatus.ACTIVE;
        revokedConn.revoked_at = null;
        revokedConn.permissions = normalizedPermissions as unknown as string[];
        connection = await connRepo.save(revokedConn);
        action = 'RESTORE_CAREGIVER';
      } else {
        try {
          connection = await connRepo.save(
            connRepo.create({
              requester_person_id: patient.patient_id,
              acceptor_account_id: caregiver.user_id,
              acceptor_person_id: caregiver.caregiver_id,
              target_person_id: patient.patient_id,
              connection_type: ConnectionType.CAREGIVER,
              permissions: normalizedPermissions as unknown as string[],
              status: ConnectionStatus.ACTIVE,
              revoked_at: null,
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

      // Keep PatientCaregiver in sync for legacy V1 readers
      const existingLegacy = await legacyRepo.findOne({
        where: { patient_id: patient.patient_id, caregiver_id },
        withDeleted: true,
      });
      if (existingLegacy) {
        existingLegacy.deleted_at = null;
        existingLegacy.permissions = normalizedPermissions;
        await legacyRepo.save(existingLegacy);
      } else {
        try {
          await legacyRepo.save(
            legacyRepo.create({
              patient_id: patient.patient_id,
              caregiver_id,
              permissions: normalizedPermissions,
            }),
          );
        } catch (error: unknown) {
          if (!this.isUniqueViolation(error)) throw error;
        }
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

      return connection;
    });
  }

  /* ═════════════════════════════════════════════════════════════════════
   * Update caregiver permissions — Connection Source of Truth
   * ═════════════════════════════════════════════════════════════════════ */

  async updatePatientCaregiverPermissions(
    patient_user_id: string,
    caregiver_id: string,
    permissions: CaregiverPermission[],
  ) {
    const normalizedPermissions = this.expandAndNormalize(permissions);
    const patient = await this.getPatientByUserIdOrFail(patient_user_id);

    return this.connectionRepo.manager.transaction(async (manager) => {
      const connRepo = manager.getRepository(Connection);
      const auditRepo = manager.getRepository(PatientCaregiverAuditLog);
      const legacyRepo = manager.getRepository(PatientCaregiver);

      const existing = await connRepo.findOne({
        where: {
          requester_person_id: patient.patient_id,
          caregiver_id,
          connection_type: ConnectionType.CAREGIVER,
          status: ConnectionStatus.ACTIVE,
        },
      });
      if (!existing) {
        throw new NotFoundException('Caregiver relation not found');
      }

      const old_permissions = (existing.permissions ?? []) as CaregiverPermission[];
      existing.permissions = normalizedPermissions as unknown as string[];
      const saved = await connRepo.save(existing);

      // Sync legacy
      const legacy = await legacyRepo.findOne({
        where: { patient_id: patient.patient_id, caregiver_id, deleted_at: IsNull() },
      });
      if (legacy) {
        legacy.permissions = normalizedPermissions;
        await legacyRepo.save(legacy);
      }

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

  /* ═════════════════════════════════════════════════════════════════════
   * Revoke caregiver — Connection Source of Truth
   * ═════════════════════════════════════════════════════════════════════ */

  async deletePatientCaregiver(patient_user_id: string, caregiver_id: string) {
    const patient = await this.getPatientByUserIdOrFail(patient_user_id);

    return this.connectionRepo.manager.transaction(async (manager) => {
      const connRepo = manager.getRepository(Connection);
      const auditRepo = manager.getRepository(PatientCaregiverAuditLog);
      const legacyRepo = manager.getRepository(PatientCaregiver);

      const existing = await connRepo.findOne({
        where: {
          requester_person_id: patient.patient_id,
          caregiver_id,
          connection_type: ConnectionType.CAREGIVER,
          status: ConnectionStatus.ACTIVE,
        },
      });
      if (!existing) {
        // Check if already revoked
        const alreadyRevoked = await connRepo.findOne({
          where: {
            requester_person_id: patient.patient_id,
            caregiver_id,
            connection_type: ConnectionType.CAREGIVER,
            status: ConnectionStatus.REVOKED,
          },
        });
        if (alreadyRevoked) {
          return { deleted: true, already_revoked: true };
        }
        throw new NotFoundException('Caregiver relation not found');
      }

      existing.status = ConnectionStatus.REVOKED;
      existing.revoked_at = new Date();
      await connRepo.save(existing);

      // Soft-delete legacy
      await legacyRepo.softDelete({
        patient_id: patient.patient_id,
        caregiver_id,
      });

      await auditRepo.save({
        patient_id: patient.patient_id,
        caregiver_id,
        action: 'REVOKE_CAREGIVER',
        performed_by: patient_user_id,
        old_permissions: (existing.permissions ?? []) as CaregiverPermission[],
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

  /* ═════════════════════════════════════════════════════════════════════
   * Invite caregiver — unchanged (uses CaregiverInvite, creates Connection on accept)
   * ═════════════════════════════════════════════════════════════════════ */

  async inviteCaregiver(
    patient_user_id: string,
    email: string,
    permissions: CaregiverPermission[],
  ) {
    const normalizedPermissions = this.expandAndNormalize(permissions);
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

  /* ═════════════════════════════════════════════════════════════════════
   * Accept invite — creates Connection (Source of Truth),
   * keeps PatientCaregiver in sync for legacy readers
   * ═════════════════════════════════════════════════════════════════════ */

  async acceptCaregiverInvite(token: string, caregiver_user_id: string) {
    return this.inviteRepo.manager.transaction(async (manager) => {
      const inviteRepo = manager.getRepository(CaregiverInvite);
      const connRepo = manager.getRepository(Connection);
      const auditRepo = manager.getRepository(PatientCaregiverAuditLog);
      const caregiverRepo = manager.getRepository(Caregiver);
      const legacyRepo = manager.getRepository(PatientCaregiver);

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
      const existingConn = await connRepo.findOne({
        where: {
          requester_person_id: invite.patient_id,
          acceptor_person_id: caregiver.caregiver_id,
          connection_type: ConnectionType.CAREGIVER,
          status: ConnectionStatus.ACTIVE,
        },
      });
      if (existingConn) {
        throw new BadRequestException('Caregiver already linked');
      }

      // Check for revoked connection to restore
      const revokedConn = await connRepo.findOne({
        where: {
          requester_person_id: invite.patient_id,
          acceptor_person_id: caregiver.caregiver_id,
          connection_type: ConnectionType.CAREGIVER,
          status: ConnectionStatus.REVOKED,
        },
      });

      let connection: Connection;
      let action = 'INVITE_ACCEPTED';

      if (revokedConn) {
        revokedConn.status = ConnectionStatus.ACTIVE;
        revokedConn.revoked_at = null;
        revokedConn.permissions = normalizedPermissions as unknown as string[];
        connection = await connRepo.save(revokedConn);
        action = 'INVITE_ACCEPTED_RESTORED';
      } else {
        try {
          connection = await connRepo.save(
            connRepo.create({
              requester_person_id: invite.patient_id,
              acceptor_account_id: caregiver.user_id,
              acceptor_person_id: caregiver.caregiver_id,
              target_person_id: invite.patient_id,
              connection_type: ConnectionType.CAREGIVER,
              permissions: normalizedPermissions as unknown as string[],
              status: ConnectionStatus.ACTIVE,
              revoked_at: null,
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

      // Sync legacy
      const existingLegacy = await legacyRepo.findOne({
        where: { patient_id: invite.patient_id, caregiver_id: caregiver.caregiver_id },
        withDeleted: true,
      });
      if (existingLegacy) {
        existingLegacy.deleted_at = null;
        existingLegacy.permissions = normalizedPermissions;
        await legacyRepo.save(existingLegacy);
      } else {
        try {
          await legacyRepo.save(
            legacyRepo.create({
              patient_id: invite.patient_id,
              caregiver_id: caregiver.caregiver_id,
              permissions: normalizedPermissions,
            }),
          );
        } catch (error: unknown) {
          if (!this.isUniqueViolation(error)) throw error;
        }
      }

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
      return connection;
    });
  }

  /* ═════════════════════════════════════════════════════════════════════
   * Permission helpers for authorization
   * ═════════════════════════════════════════════════════════════════════ */

  /**
   * Resolve the effective permissions for a caregiver on a patient,
   * merging Connection (Source of Truth) with legacy PatientCaregiver.
   */
  async getEffectivePermissions(
    patient_id: string,
    caregiver_id: string,
  ): Promise<CaregiverPermission[]> {
    const conn = await this.connectionRepo.findOne({
      where: {
        requester_person_id: patient_id,
        acceptor_person_id: caregiver_id,
        connection_type: ConnectionType.CAREGIVER,
        status: ConnectionStatus.ACTIVE,
      },
    });
    if (conn) {
      return (conn.permissions ?? [])
        .map(normalizeCaregiverPermission)
        .filter((p): p is CaregiverPermission => p !== null);
    }

    // Fallback to legacy
    const legacy = await this.patientCaregiverRepo.findOne({
      where: { patient_id, caregiver_id, deleted_at: IsNull() },
    });
    return legacy?.permissions ?? [];
  }

  /**
   * Check if a caregiver has a specific permission on a patient.
   * Handles implied permissions (MANAGE implies LOG implies VIEW).
   */
  async hasPermission(
    patient_id: string,
    caregiver_id: string,
    required: CaregiverPermission,
  ): Promise<boolean> {
    const perms = await this.getEffectivePermissions(patient_id, caregiver_id);
    if (perms.includes(required)) return true;

    // Check implied: if they hold MANAGE, they also get LOG and VIEW
    const implied = impliedViewPermissions(required);
    for (const p of implied) {
      if (perms.includes(p)) {
        // The held permission implies the required view permission
        const heldImplies = PERMISSION_IMPLIES_VIEW_MAP[p];
        if (heldImplies?.includes(required)) return true;
      }
    }
    return false;
  }
}

/**
 * Reverse map: held permission → permissions it implies (for hasPermission).
 */
const PERMISSION_IMPLIES_VIEW_MAP: Record<
  CaregiverPermission,
  CaregiverPermission[]
> = {
  [CaregiverPermission.MANAGE_MEDICATION_PLAN]: [
    CaregiverPermission.LOG_MEDICATIONS,
    CaregiverPermission.VIEW_MEDICATIONS,
  ],
  [CaregiverPermission.LOG_MEDICATIONS]: [CaregiverPermission.VIEW_MEDICATIONS],
  [CaregiverPermission.MANAGE_MEASUREMENT_PLAN]: [
    CaregiverPermission.LOG_MEASUREMENTS,
    CaregiverPermission.VIEW_MEASUREMENTS,
  ],
  [CaregiverPermission.LOG_MEASUREMENTS]: [CaregiverPermission.VIEW_MEASUREMENTS],
  [CaregiverPermission.MANAGE_ACTIVITY_PLAN]: [
    CaregiverPermission.LOG_ACTIVITIES,
    CaregiverPermission.VIEW_ACTIVITIES,
  ],
  [CaregiverPermission.LOG_ACTIVITIES]: [CaregiverPermission.VIEW_ACTIVITIES],
  [CaregiverPermission.LOG_MOOD]: [CaregiverPermission.VIEW_MOOD],
  [CaregiverPermission.LOG_SYMPTOMS]: [CaregiverPermission.VIEW_SYMPTOMS],
  [CaregiverPermission.MANAGE_ROUTINES]: [CaregiverPermission.VIEW_ROUTINES],
};
