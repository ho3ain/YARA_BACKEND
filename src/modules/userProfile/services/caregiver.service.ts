import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, IsNull, MoreThan, Repository } from 'typeorm';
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
  hasCaregiverPermission,
  normalizeCaregiverPermission,
} from '../enums/caregiver-permission.enum';
import { ProfileEventsService } from './profileEvents.service';
import { RelationshipConsent } from '../../consents/entities/relationship-consent.entity';
import { CURRENT_POLICY_VERSION } from '../../consents/consent.policy';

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

  /** Keep only explicitly supplied grants. Same-domain implications are
   * computed at authorization time, not persisted as extra grants. */
  private expandAndNormalize(
    permissions: readonly unknown[],
  ): CaregiverPermission[] {
    return this.normalizePermissions(permissions);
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

  private async withdrawConsentOnRevoke(
    manager: EntityManager,
    connection: Connection,
    patientUserId: string,
  ) {
    const repo = manager.getRepository(RelationshipConsent);
    const consent = await repo.findOne({
      where: { relationship_id: connection.id, status: 'granted' },
      lock: { mode: 'pessimistic_write' },
    });
    if (!consent) return;
    consent.status = 'withdrawn';
    consent.revoked_at = new Date();
    consent.revoked_by = patientUserId;
    await repo.save(consent);
    await manager.getRepository(PatientCaregiverAuditLog).save({
      patient_id: connection.target_person_id,
      caregiver_id: connection.acceptor_person_id,
      action: 'CONSENT_WITHDRAWN_BY_REVOKE',
      performed_by: patientUserId,
    });
  }

  /* ═════════════════════════════════════════════════════════════════════
   * Relationship listing (reads from Connection as Source of Truth,
   * falls back to PatientCaregiver for legacy V1 clients)
   * ═════════════════════════════════════════════════════════════════════ */

  async listPatientCaregivers(patient_user_id: string, page = 1, limit = 10) {
    const patient = await this.getPatientByUserIdOrFail(patient_user_id);
    const base = {
      target_person_id: patient.patient_id,
      requester_person_id: patient.patient_id,
      connection_type: ConnectionType.CAREGIVER,
      status: ConnectionStatus.ACTIVE,
      revoked_at: IsNull(),
    };
    const [items, total] = await this.connectionRepo.findAndCount({
      where: [
        { ...base, expires_at: IsNull() },
        { ...base, expires_at: MoreThan(new Date()) },
      ],
      skip: (page - 1) * limit,
      take: limit,
      order: { created_at: 'DESC' },
    });
    return {
      data: items.map((connection) => ({
        caregiver_id: connection.acceptor_person_id,
        permissions: connection.permissions,
        created_at: connection.created_at,
        source: 'connection' as const,
      })),
      meta: { total, page, last_page: Math.ceil(total / limit) },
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
        if (!existingConn.isActive())
          throw new BadRequestException(
            'Caregiver relationship is expired or revoked',
          );
        // Update permissions if changed
        const existingPerms = new Set(
          Array.isArray(existingConn.permissions)
            ? existingConn.permissions
            : [],
        );
        const newPerms = new Set<string>(normalizedPermissions);
        const permsChanged =
          existingPerms.size !== newPerms.size ||
          [...existingPerms].some((p) => !newPerms.has(p));

        if (permsChanged) {
          existingConn.permissions = normalizedPermissions;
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
      const action: 'ADD_CAREGIVER' | 'RESTORE_CAREGIVER' = revokedConn
        ? 'RESTORE_CAREGIVER'
        : 'ADD_CAREGIVER';
      // A new relationship gets a new ID: old consent evidence remains tied to
      // the revoked relationship and can never silently authorize the new one.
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
        if (this.isUniqueViolation(error))
          throw new BadRequestException(
            'Caregiver relationship already exists',
          );
        throw error;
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
        lock: { mode: 'pessimistic_write' },
        where: {
          requester_person_id: patient.patient_id,
          acceptor_person_id: caregiver_id,
          target_person_id: patient.patient_id,
          connection_type: ConnectionType.CAREGIVER,
          status: ConnectionStatus.ACTIVE,
        },
      });
      if (!existing) {
        throw new NotFoundException('Caregiver relation not found');
      }

      const old_permissions = (existing.permissions ??
        []) as CaregiverPermission[];
      existing.permissions = normalizedPermissions;
      const saved = await connRepo.save(existing);

      // Sync legacy
      const legacy = await legacyRepo.findOne({
        where: {
          patient_id: patient.patient_id,
          caregiver_id,
          deleted_at: IsNull(),
        },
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
        lock: { mode: 'pessimistic_write' },
        where: {
          requester_person_id: patient.patient_id,
          acceptor_person_id: caregiver_id,
          target_person_id: patient.patient_id,
          connection_type: ConnectionType.CAREGIVER,
          status: ConnectionStatus.ACTIVE,
        },
      });
      if (!existing) {
        // Check if already revoked
        const alreadyRevoked = await connRepo.findOne({
          where: {
            requester_person_id: patient.patient_id,
            acceptor_person_id: caregiver_id,
            target_person_id: patient.patient_id,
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
      await this.withdrawConsentOnRevoke(manager, existing, patient_user_id);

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
        order: { revoked_at: 'DESC' },
      });

      if (
        revokedConn &&
        (!revokedConn.revoked_at ||
          !invite.created_at ||
          invite.created_at.getTime() <= revokedConn.revoked_at.getTime())
      ) {
        throw new BadRequestException(
          'A new invitation is required after revocation',
        );
      }
      let connection: Connection;
      const action = revokedConn
        ? 'INVITE_ACCEPTED_RESTORED'
        : 'INVITE_ACCEPTED';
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
        if (this.isUniqueViolation(error))
          throw new BadRequestException(
            'Caregiver relationship already exists',
          );
        throw error;
      }

      invite.status = 'accepted';
      invite.accepted_at = new Date();
      await inviteRepo.save(invite);

      // Sync legacy
      const existingLegacy = await legacyRepo.findOne({
        where: {
          patient_id: invite.patient_id,
          caregiver_id: caregiver.caregiver_id,
        },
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

  /** Current Connection is the only authorization source; legacy rows are
   * a compatibility projection and must not revive revoked/expired grants. */
  async getEffectivePermissions(
    patient_id: string,
    caregiver_id: string,
  ): Promise<CaregiverPermission[]> {
    const caregiver = await this.caregiverRepo.findOne({
      where: { caregiver_id },
    });
    if (!caregiver) return [];
    const conn = await this.connectionRepo.findOne({
      where: {
        requester_person_id: patient_id,
        target_person_id: patient_id,
        acceptor_person_id: caregiver_id,
        acceptor_account_id: caregiver.user_id,
        connection_type: ConnectionType.CAREGIVER,
        status: ConnectionStatus.ACTIVE,
      },
    });
    if (!conn || !conn.isActive()) return [];
    const patient = await this.patientRepo.findOne({ where: { patient_id } });
    if (!patient?.user_id) return [];
    const consent = await this.connectionRepo.manager
      .getRepository(RelationshipConsent)
      .findOne({
        where: {
          relationship_id: conn.id,
          subject_user_id: patient.user_id,
          actor_user_id: caregiver.user_id,
          status: 'granted',
          policy_version: CURRENT_POLICY_VERSION,
        },
      });
    if (!consent) return [];
    return Object.values(CaregiverPermission).filter(
      (permission) =>
        hasCaregiverPermission(conn.permissions, permission) &&
        hasCaregiverPermission(consent.permission_snapshot, permission),
    );
  }

  async hasPermission(
    patient_id: string,
    caregiver_id: string,
    required: CaregiverPermission,
  ): Promise<boolean> {
    return hasCaregiverPermission(
      await this.getEffectivePermissions(patient_id, caregiver_id),
      required,
    );
  }
}
