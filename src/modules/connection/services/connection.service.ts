import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, DataSource, Repository } from 'typeorm';
import { Connection } from '../entities/connection.entity';
import { Doctor } from '../../../entities/user-profiles/doctor.entity';
import { User } from '../../../entities/auth/user.entity';
import { UserRole } from '../../auth/enums/user-role.enum';
import { ConnectionStatus } from '../enums/connection-status.enum';
import { ConnectionType } from '../enums/connection-type.enum';
import { ConnectionRequestService } from './connectionRequest.service';
import { ConnectionAudit } from '../entities/connectionAudit.entity';
import { ConnectionAuditService } from './connectionAudit.service';
import { PharmacyConnectionQueryService } from './pharmacyConnectionQuery.service';
import { derivePatientRef } from '../utils/patient-ref.util';
import { assertConnectionPermissions } from '../connection-permissions.policy';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { RelationshipConsent } from '../../consents/entities/relationship-consent.entity';
import { CURRENT_POLICY_VERSION } from '../../consents/consent.policy';
import { CareCircleLifecycleNotifier } from '../../notification/services/care-circle-lifecycle-notifier.service';
import { ProviderAuthorityService } from '../../security/services/provider-authority.service';
import { AiVoiceCallService } from '../../notification/services/aiVoiceCall.service';

export interface CreateConnectionInput {
  requestId: string;
  acceptorAccountId: string;
  acceptorPersonId: string;
  acceptorPersonType: 'patient' | 'caregiver' | 'pharmacist' | 'doctor';
  permissions: string[];
  /**
   * PHARMACY-type connections only: the accepting pharmacist's membership
   * pharmacy id (resolved server-side, fail closed). Persisted on the
   * Connection row as the tenant-isolation anchor for pharmacy-scoped reads.
   */
  pharmacyId?: string | null;
}

export interface ConnectionWithCounterparty extends Connection {
  counterparty_display_name: string | null;
  /** Canonical auth user id of the patient subject (not patients.patient_id). */
  target_user_id?: string | null;
  notification_muted?: boolean;
}

export type ConnectionDetailView = ConnectionWithCounterparty & {
  notification_muted: boolean;
};

@Injectable()
export class ConnectionService {
  constructor(
    @InjectRepository(Connection)
    private readonly connectionRepo: Repository<Connection>,
    private readonly requestService: ConnectionRequestService,
    private readonly auditService: ConnectionAuditService,
    private readonly dataSource: DataSource,
    private readonly connectionQuery: PharmacyConnectionQueryService,
    private readonly notifier: CareCircleLifecycleNotifier,
    private readonly providerAuthority: ProviderAuthorityService,
    @Optional()
    @InjectRepository(User)
    private readonly userRepo?: Repository<User>,
    @Optional()
    @InjectRepository(Patient)
    private readonly patientRepo?: Repository<Patient>,
    @Optional()
    private readonly aiVoiceCallService?: AiVoiceCallService,
  ) {}

  /**
   * Accept a connection request and create the Connection.
   * Atomic operation: validates request, marks consumed, creates connection.
   */
  async acceptRequest(input: CreateConnectionInput): Promise<Connection> {
    let requesterAccountId: string | null = null;
    const savedConnection = await this.dataSource.transaction(
      async (manager) => {
        // 1. Mark the request as accepted (locks row)
        const accepted = await this.requestService.acceptInTransaction(
          input.requestId,
          input.acceptorAccountId,
          manager,
        );

        const acceptorTypes: Partial<Record<ConnectionType, string>> = {
          [ConnectionType.CAREGIVER]: 'caregiver',
          [ConnectionType.DOCTOR]: 'doctor',
          [ConnectionType.PHARMACY]: 'pharmacist',
        };
        const expectedAcceptor = acceptorTypes[accepted.connection_type];
        if (
          !expectedAcceptor ||
          expectedAcceptor !== input.acceptorPersonType ||
          (accepted.connection_type === ConnectionType.PHARMACY &&
            !input.pharmacyId)
        ) {
          throw new ForbiddenException(
            'Connection type and acceptor do not match',
          );
        }
        // Re-check inside the acceptance transaction as well: callers other
        // than the HTTP controller must not bypass canonical professional authority.
        if (
          accepted.connection_type === ConnectionType.DOCTOR ||
          accepted.connection_type === ConnectionType.PHARMACY
        ) {
          if (
            !(await this.providerAuthority.within(
              manager,
              input.acceptorAccountId,
              null,
            ))
          ) {
            throw new ForbiddenException('PROFESSIONAL_VERIFICATION_REQUIRED');
          }
        }
        if (accepted.connection_type === ConnectionType.DOCTOR) {
          const account = await manager.findOne(User, {
            where: { user_id: input.acceptorAccountId },
          });
          const doctor = await manager.findOne(Doctor, {
            where: {
              user_id: input.acceptorAccountId,
              doctor_id: input.acceptorPersonId,
            },
          });
          if (
            account?.status !== 'active' ||
            account.role !== UserRole.DOCTOR ||
            doctor?.verification_status !== 'APPROVED'
          ) {
            throw new ForbiddenException('PROFESSIONAL_VERIFICATION_REQUIRED');
          }
        }
        assertConnectionPermissions(
          accepted.connection_type,
          accepted.requested_permissions,
        );
        // Permissions are copied from the locked request, never trusted from an
        // external actor or an earlier unlocked read.
        // 2. Duplicate connection / Re-grant permissions handling
        const existing = await manager.findOne(Connection, {
          where: {
            requester_person_id: accepted.requester_person_id,
            acceptor_account_id: input.acceptorAccountId,
            connection_type: accepted.connection_type,
            status: ConnectionStatus.ACTIVE,
          },
        });
        if (existing) {
          // Seamlessly update permissions & duration on the existing relationship
          existing.permissions = accepted.requested_permissions;
          if (accepted.relationship_duration_days) {
            existing.expires_at = new Date(
              Date.now() + accepted.relationship_duration_days * 86_400_000,
            );
          }
          if (input.pharmacyId && accepted.connection_type === ConnectionType.PHARMACY) {
            existing.pharmacy_id = input.pharmacyId;
          }
          existing.status = ConnectionStatus.ACTIVE;
          existing.revoked_at = null;
          const updated = await manager.save(existing);

          // Update Relationship Consent for Caregivers
          if (updated.connection_type === ConnectionType.CAREGIVER) {
            const patient = await manager.findOne(Patient, {
              where: { patient_id: updated.target_person_id },
            });
            if (patient?.user_id) {
              const consentRepo = manager.getRepository(RelationshipConsent);
              const existingConsent = await consentRepo.findOne({
                where: { relationship_id: updated.id },
              });
              if (existingConsent) {
                existingConsent.permission_snapshot = updated.permissions;
                existingConsent.status = 'granted';
                existingConsent.granted_at = new Date();
                existingConsent.revoked_at = null;
                existingConsent.revision = (existingConsent.revision || 1) + 1;
                await consentRepo.save(existingConsent);
              } else {
                await consentRepo.save(
                  consentRepo.create({
                    relationship_id: updated.id,
                    subject_user_id: patient.user_id,
                    actor_user_id: input.acceptorAccountId,
                    revision: 1,
                    policy_version: CURRENT_POLICY_VERSION,
                    permission_snapshot: updated.permissions,
                    status: 'granted',
                    granted_at: new Date(),
                    revoked_at: null,
                    granted_by: patient.user_id,
                    revoked_by: null,
                  }),
                );
              }
            }
          }

          // Audit update
          await this.auditService.record(
            'CONNECTION_ACCEPTED',
            input.acceptorAccountId,
            {
              connectionRequestId: accepted.id,
              connectionId: updated.id,
              metadata: {
                connection_type: updated.connection_type,
                permissions_count: updated.permissions.length,
                updated_existing: true,
              },
            },
            manager,
          );
          requesterAccountId = accepted.requester_account_id;

          return updated;
        }

        // 3. Create the Connection
        const connection = manager.create(Connection, {
          requester_person_id: accepted.requester_person_id,
          acceptor_account_id: input.acceptorAccountId,
          acceptor_person_id: input.acceptorPersonId,
          target_person_id: accepted.requester_person_id,
          connection_type: accepted.connection_type,
          // PHARMACY connections are pinned to the acceptor's membership
          // pharmacy (tenant isolation); all other types keep NULL.
          pharmacy_id:
            accepted.connection_type === ConnectionType.PHARMACY
              ? (input.pharmacyId ?? null)
              : null,
          permissions: accepted.requested_permissions,
          status: ConnectionStatus.ACTIVE,
          // Invite-time relationship validity (spec §10.3): when the request
          // carried duration_days, the relationship expires that many days
          // after acceptance; otherwise it does not expire.
          expires_at: accepted.relationship_duration_days
            ? new Date(
                Date.now() + accepted.relationship_duration_days * 86_400_000,
              )
            : null,
          revoked_at: null,
        });
        const saved = await manager.save(connection);

        // 3.1. Relationship Consent initialization for Caregivers
        if (saved.connection_type === ConnectionType.CAREGIVER) {
          const patient = await manager.findOne(Patient, {
            where: { patient_id: saved.target_person_id },
          });
          if (patient?.user_id) {
            const consentRepo = manager.getRepository(RelationshipConsent);
            const existingConsent = await consentRepo.findOne({
              where: { relationship_id: saved.id, status: 'granted' },
            });
            if (!existingConsent) {
              await consentRepo.save(
                consentRepo.create({
                  relationship_id: saved.id,
                  subject_user_id: patient.user_id,
                  actor_user_id: input.acceptorAccountId,
                  revision: 1,
                  policy_version: CURRENT_POLICY_VERSION,
                  permission_snapshot: saved.permissions,
                  status: 'granted',
                  granted_at: new Date(),
                  revoked_at: null,
                  granted_by: patient.user_id,
                  revoked_by: null,
                }),
              );
            }
          }
        }

        // 4. Audit
        await this.auditService.record(
          'CONNECTION_ACCEPTED',
          input.acceptorAccountId,
          {
            connectionRequestId: accepted.id,
            connectionId: saved.id,
            metadata: {
              connection_type: saved.connection_type,
              permissions_count: saved.permissions.length,
            },
          },
          manager,
        );
        requesterAccountId = accepted.requester_account_id;

        return saved;
      },
    );
    // Spec §10.2: tell the requester their invitation was accepted. The
    // notification carries no health data and never blocks the accept.
    if (requesterAccountId && requesterAccountId !== input.acceptorAccountId) {
      await this.notifier.notify({
        userId: requesterAccountId,
        event: 'connection.accepted',
        subject: 'دعوت همراهی پذیرفته شد',
        body: 'دعوت همراهی شما پذیرفته شد و رابطهٔ مراقبتی فعال است.',
        entityId: savedConnection.id,
        connectionId: savedConnection.id,
      });
    }
    return savedConnection;
  }

  /**
   * List connections visible to the actor.
   *   - As requester (Patient): connections where their person is the target
   *   - As acceptor (Caregiver): connections where they accepted
   * Filters: type, status, pagination.
   */
  async list(
    actor: {
      accountId: string;
      personId: string | null;
      pharmacyPersonId?: string | null;
    },
    options: {
      type?: ConnectionType;
      status?: ConnectionStatus;
      page?: number;
      limit?: number;
    } = {},
  ): Promise<{
    items: ConnectionWithCounterparty[];
    total: number;
    page: number;
    limit: number;
  }> {
    const page = options.page ?? 1;
    const limit = options.limit ?? 20;
    const where = this.dataSource
      .getRepository(Connection)
      .createQueryBuilder('c')
      .where(
        new Brackets((qb) => {
          qb.where('c.acceptor_account_id = :aid', { aid: actor.accountId });
          if (actor.personId)
            qb.orWhere(
              '(c.target_person_id = :pid AND c.connection_type != :pharmacyType)',
              { pid: actor.personId, pharmacyType: ConnectionType.PHARMACY },
            );
          if (actor.pharmacyPersonId)
            qb.orWhere(
              '(c.target_person_id = :pharmacyPid AND c.connection_type = :pharmacyType)',
              {
                pharmacyPid: actor.pharmacyPersonId,
                pharmacyType: ConnectionType.PHARMACY,
              },
            );
        }),
      );

    if (options.type) {
      where.andWhere('c.connection_type = :type', { type: options.type });
    }
    if (options.status) {
      where.andWhere('c.status = :status', { status: options.status });
    } else {
      where.andWhere('c.status = :status', {
        status: ConnectionStatus.ACTIVE,
      });
    }

    const [items, total] = await where
      .orderBy('c.created_at', 'DESC')
      .skip((page - 1) * limit)
      .take(limit)
      .getManyAndCount();

    return {
      items: await this.withCounterpartyNames(items, actor),
      total,
      page,
      limit,
    };
  }

  /**
   * Party-only identity projection: the two parties of a relationship
   * already exchanged identity when the invitation was created/accepted
   * (the lookup flow shows the requester identity), so each party may see
   * the OTHER party's display name. Never exposed to non-parties — this
   * only runs on rows the actor is already authorized to see.
   */
  private async withCounterpartyNames(
    items: Connection[],
    actor: { accountId: string; personId: string | null },
  ): Promise<ConnectionWithCounterparty[]> {
    if (items.length === 0) return [];
    const patientIds = new Set<string>();
    const caregiverIds = new Set<string>();
    const doctorIds = new Set<string>();
    for (const c of items) {
      if (c.acceptor_account_id === actor.accountId) {
        patientIds.add(c.target_person_id);
      } else if (c.connection_type === ConnectionType.CAREGIVER) {
        caregiverIds.add(c.acceptor_person_id);
      } else if (c.connection_type === ConnectionType.DOCTOR) {
        doctorIds.add(c.acceptor_person_id);
      }
    }
    const nameOf = (
      rows: Array<{
        id: string;
        first_name: string | null;
        last_name: string | null;
      }>,
      id: string,
    ): string | null => {
      const row = rows.find((r) => r.id === id);
      const name = `${row?.first_name ?? ''} ${row?.last_name ?? ''}`.trim();
      return name || null;
    };
    const pick = async (
      table: string,
      idCol: string,
      ids: Set<string>,
    ): Promise<
      Array<{
        id: string;
        first_name: string | null;
        last_name: string | null;
        user_id?: string | null;
      }>
    > => {
      if (ids.size === 0) return [];
      const patientIdentity = table === 'user_profiles.patients' ? ', user_id' : '';
      const rows = await this.dataSource.query<
        Array<{
          id: string;
          first_name: string | null;
          last_name: string | null;
          user_id?: string | null;
        }>
      >(
        `SELECT ${idCol} AS id, first_name, last_name${patientIdentity} FROM ${table} WHERE ${idCol} = ANY($1::uuid[])`,
        [[...ids]],
      );
      return rows;
    };
    const [patients, caregivers, doctors] = await Promise.all([
      pick('user_profiles.patients', 'patient_id', patientIds),
      pick('user_profiles.caregivers', 'caregiver_id', caregiverIds),
      pick('user_profiles.doctors', 'doctor_id', doctorIds),
    ]);
    const targetUserByPerson = new Map(
      patients.map((patient) => [patient.id, patient.user_id ?? null]),
    );
    return items.map((c) => {
      const view = c as ConnectionWithCounterparty;
      view.counterparty_display_name =
        c.acceptor_account_id === actor.accountId
          ? nameOf(patients, c.target_person_id)
          : c.connection_type === ConnectionType.CAREGIVER
            ? nameOf(caregivers, c.acceptor_person_id)
            : c.connection_type === ConnectionType.DOCTOR
              ? nameOf(doctors, c.acceptor_person_id)
              : null;
      // Caregiver/doctor connections use patients.patient_id as the target;
      // pharmacy connections intentionally use auth.users.user_id instead.
      // Never send the profile id to booking as though it were a user id.
      view.target_user_id =
        c.connection_type === ConnectionType.PHARMACY
          ? c.target_person_id
          : targetUserByPerson.get(c.target_person_id) ?? null;
      return view;
    });
  }

  /** Per-relationship notification mute (party-only; spec page 8). */
  async setNotificationMute(
    id: string,
    actor: { accountId: string; personId: string | null },
    muted: boolean,
  ): Promise<{ muted: boolean }> {
    await this.getById(id, actor);
    await this.dataSource.query(
      `INSERT INTO public.care_circle_notification_mutes (user_id, connection_id, muted, updated_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (user_id, connection_id)
       DO UPDATE SET muted = EXCLUDED.muted, updated_at = now()`,
      [actor.accountId, id, muted],
    );
    return { muted };
  }

  private async notificationMutedFor(
    connectionId: string,
    accountId: string,
  ): Promise<boolean> {
    const rows = await this.dataSource.query<Array<{ muted: boolean }>>(
      `SELECT muted FROM public.care_circle_notification_mutes
       WHERE user_id = $1 AND connection_id = $2`,
      [accountId, connectionId],
    );
    return rows[0]?.muted === true;
  }

  async getById(
    id: string,
    actor: { accountId: string; personId: string | null },
  ): Promise<ConnectionDetailView> {
    const connection = await this.connectionRepo.findOne({ where: { id } });
    if (!connection) {
      throw new NotFoundException('Connection not found');
    }
    if (
      connection.target_person_id !== actor.personId &&
      connection.acceptor_account_id !== actor.accountId
    ) {
      throw new ForbiddenException('You do not have access to this connection');
    }
    const [named] = await this.withCounterpartyNames([connection], actor);
    const muted = await this.notificationMutedFor(
      connection.id,
      actor.accountId,
    );
    named.notification_muted = muted;
    return named as ConnectionDetailView;
  }

  /**
   * Spec §10.1 — relationship activity history for a party of the
   * connection (patient-side owner or the acceptor). Reads the existing
   * connection_audits rows: request-phase events are included by resolving
   * the originating request from the CONNECTION_ACCEPTED audit row.
   * Metadata is whitelisted to non-sensitive keys (no codes, no PHI).
   */
  async getActivity(
    id: string,
    actor: { accountId: string; personId: string | null },
    options: { page?: number; limit?: number } = {},
  ): Promise<{
    items: Array<{
      event: string;
      actor_account_id: string;
      timestamp: Date;
      metadata: Record<string, unknown> | null;
    }>;
    total: number;
    page: number;
    limit: number;
  }> {
    await this.getById(id, actor); // party check (403/404 semantics preserved)
    const page = options.page ?? 1;
    const limit = Math.min(options.limit ?? 20, 100);

    const auditRepo = this.dataSource.getRepository(ConnectionAudit);
    const acceptedRow = await auditRepo.findOne({
      where: { connection_id: id, event: 'CONNECTION_ACCEPTED' },
    });
    const requestId = acceptedRow?.connection_request_id ?? null;

    const where = requestId
      ? [{ connection_id: id }, { connection_request_id: requestId }]
      : [{ connection_id: id }];
    const [rows, total] = await auditRepo.findAndCount({
      where,
      order: { timestamp: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });

    const ALLOWED_METADATA = new Set([
      'connection_type',
      'permissions_count',
      'permissions',
      'old_permissions',
      'new_permissions',
      'target_type',
    ]);
    return {
      items: rows.map((row) => ({
        event: row.event,
        actor_account_id: row.actor_account_id,
        timestamp: row.timestamp,
        metadata: row.metadata
          ? Object.fromEntries(
              Object.entries(row.metadata).filter(([k]) =>
                ALLOWED_METADATA.has(k),
              ),
            )
          : null,
      })),
      total,
      page,
      limit,
    };
  }

  async updatePermissions(
    id: string,
    actorAccountId: string,
    actorPersonId: string | null,
    permissions: string[],
  ): Promise<Connection> {
    return this.dataSource
      .transaction(async (manager) => {
        const connection = await manager.getRepository(Connection).findOne({
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!connection) throw new NotFoundException('Connection not found');
        if (!actorPersonId || connection.target_person_id !== actorPersonId) {
          throw new ForbiddenException(
            'Only the data owner can update connection permissions',
          );
        }
        if (!connection.isActive())
          throw new ForbiddenException('Connection is not active');
        assertConnectionPermissions(connection.connection_type, permissions);
        const oldPermissions = [...(connection.permissions ?? [])];
        connection.permissions = [...new Set(permissions)];
        const saved = await manager.getRepository(Connection).save(connection);

        // Update Relationship Consent snapshot for Caregivers
        if (saved.connection_type === ConnectionType.CAREGIVER) {
          const consents = manager.getRepository(RelationshipConsent);
          const current = await consents.findOne({
            where: { relationship_id: id, status: 'granted' },
            lock: { mode: 'pessimistic_write' },
          });
          const now = new Date();
          if (current) {
            current.status = 'superseded';
            current.revoked_at = now;
            current.revoked_by = actorAccountId;
            await consents.save(current);
            await consents.save(
              consents.create({
                relationship_id: id,
                subject_user_id: current.subject_user_id,
                actor_user_id: current.actor_user_id,
                revision: (current.revision ?? 0) + 1,
                policy_version: CURRENT_POLICY_VERSION,
                permission_snapshot: saved.permissions,
                status: 'granted',
                granted_at: now,
                revoked_at: null,
                granted_by: actorAccountId,
                revoked_by: null,
              }),
            );
          }
        }

        await this.auditService.record(
          'CONNECTION_PERMISSIONS_UPDATED',
          actorAccountId,
          {
            connectionId: id,
            metadata: {
              old_permissions: oldPermissions,
              new_permissions: saved.permissions,
            },
          },
          manager,
        );
        return saved;
      })
      .then(async (saved) => {
        await this.notifier.notify({
          userId: saved.acceptor_account_id,
          event: 'connection.permissions_updated',
          subject: 'مجوزهای دسترسی شما تغییر کرد',
          body: 'مجوزهای دسترسی شما در یک رابطهٔ مراقبتی توسط صاحب اطلاعات به‌روزرسانی شد.',
          entityId: saved.id,
          connectionId: saved.id,
        });
        return saved;
      });
  }

  /**
   * Extend a time-boxed relationship's access window (owner only).
   * The new expiry grows from the later of the current expiry and now, so
   * extending an about-to-expire (or just-expired) relationship never loses
   * already-remaining days. Permanent relationships have nothing to extend;
   * revoked relationships are never resurrected by an extension.
   */
  async extendAccess(
    id: string,
    actorAccountId: string,
    actorPersonId: string | null,
    durationDays: number,
  ): Promise<Connection> {
    return this.dataSource
      .transaction(async (manager) => {
        const connection = await manager.getRepository(Connection).findOne({
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!connection) throw new NotFoundException('Connection not found');
        if (!actorPersonId || connection.target_person_id !== actorPersonId) {
          throw new ForbiddenException(
            'Only the data owner can extend connection access',
          );
        }
        if (
          connection.status !== ConnectionStatus.ACTIVE ||
          connection.revoked_at
        ) {
          throw new ForbiddenException('Connection is not active');
        }
        if (!connection.expires_at) {
          throw new ConflictException(
            'This connection has no expiry to extend',
          );
        }
        const oldExpiresAt = connection.expires_at;
        const base =
          oldExpiresAt.getTime() > Date.now() ? oldExpiresAt : new Date();
        connection.expires_at = new Date(
          base.getTime() + durationDays * 86_400_000,
        );
        const saved = await manager.getRepository(Connection).save(connection);
        await this.auditService.record(
          'CONNECTION_ACCESS_EXTENDED',
          actorAccountId,
          {
            connectionId: id,
            metadata: {
              old_expires_at: oldExpiresAt.toISOString(),
              new_expires_at: saved.expires_at?.toISOString() ?? null,
              duration_days: durationDays,
            },
          },
          manager,
        );
        return saved;
      })
      .then(async (saved) => {
        await this.notifier.notify({
          userId: saved.acceptor_account_id,
          event: 'connection.access_extended',
          subject: 'دسترسی شما تمدید شد',
          body: 'مدت دسترسی شما در یک رابطهٔ مراقبتی توسط صاحب اطلاعات تمدید شد.',
          entityId: saved.id,
          connectionId: saved.id,
        });
        return saved;
      });
  }

  /**
   * Update relationship customization (alias / theme color).
   * Data owner or authorized party can update display preferences.
   */
  async updateCustomization(
    id: string,
    actorAccountId: string,
    actorPersonId: string | null,
    customization: { custom_alias?: string | null; theme_color?: string | null },
  ): Promise<Connection> {
    const connection = await this.connectionRepo.findOne({ where: { id } });
    if (!connection) throw new NotFoundException('Connection not found');

    const isParty =
      connection.acceptor_account_id === actorAccountId ||
      (actorPersonId !== null && connection.target_person_id === actorPersonId);
    if (!isParty) {
      throw new ForbiddenException('Not authorized to customize this connection');
    }

    if (customization.custom_alias !== undefined) {
      connection.custom_alias = customization.custom_alias;
    }
    if (customization.theme_color !== undefined) {
      connection.theme_color = customization.theme_color;
    }

    const saved = await this.connectionRepo.save(connection);

    await this.auditService.record(
      'CONNECTION_CUSTOMIZATION_UPDATED',
      actorAccountId,
      {
        connectionId: id,
        metadata: {
          custom_alias: saved.custom_alias,
          theme_color: saved.theme_color,
        },
      },
    );

    return saved;
  }

  /**
   * Trigger an urgent AI Voice Call and SMS escalation to the companion.
   */
  async escalateToCompanion(
    id: string,
    actorAccountId: string,
    actorPersonId: string | null,
    dto: { reason: string; medication_title?: string; scheduled_time?: string },
  ) {
    const connection = await this.connectionRepo.findOne({ where: { id } });
    if (!connection) throw new NotFoundException('Connection not found');

    if (!actorPersonId || connection.target_person_id !== actorPersonId) {
      throw new ForbiddenException('Only the data owner can escalate to companion');
    }
    if (!connection.isActive()) {
      throw new ConflictException('Cannot escalate for an inactive connection');
    }

    // Look up acceptor user for phone number
    const userRepo = this.userRepo ?? this.dataSource.getRepository(User);
    const patientRepo = this.patientRepo ?? this.dataSource.getRepository(Patient);

    const companionUser = await userRepo.findOne({
      where: { user_id: connection.acceptor_account_id },
    });
    if (!companionUser || !companionUser.phone_number) {
      throw new ConflictException('Companion phone number is not available for AI voice call');
    }

    const patient = await patientRepo.findOne({
      where: { patient_id: connection.target_person_id },
    });
    const patientName = patient ? `${patient.first_name || ''} ${patient.last_name || ''}`.trim() || 'بیمار' : 'بیمار';

    let callLogId = 'voice-call-dispatched';
    let callStatus = 'initiated';

    if (this.aiVoiceCallService) {
      const callResult = await this.aiVoiceCallService.dispatchCompanionEscalationCall({
        companionUserId: companionUser.user_id,
        companionPhone: companionUser.phone_number,
        patientId: connection.target_person_id,
        patientName,
        reason: dto.reason,
        medicationTitle: dto.medication_title,
        scheduledTime: dto.scheduled_time,
      });
      callLogId = callResult.callLogId;
      callStatus = callResult.status;
    }

    await this.auditService.record(
      'COMPANION_AI_VOICE_CALL_ESCALATED',
      actorAccountId,
      {
        connectionId: id,
        metadata: {
          companion_user_id: companionUser.user_id,
          reason: dto.reason,
          call_log_id: callLogId,
        },
      },
    );

    return {
      message: 'AI Voice Call escalation initiated',
      call_log_id: callLogId,
      status: callStatus,
    };
  }

  async revoke(
    id: string,
    actorAccountId: string,
    actorPersonId: string | null,
  ): Promise<void> {
    await this.dataSource
      .transaction(async (manager) => {
        const connection = await manager.getRepository(Connection).findOne({
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!connection) throw new NotFoundException('Connection not found');
        if (!actorPersonId || connection.target_person_id !== actorPersonId) {
          throw new ForbiddenException(
            'Only the data owner can revoke the connection',
          );
        }
        if (
          connection.status !== ConnectionStatus.ACTIVE ||
          connection.revoked_at
        ) {
          throw new ForbiddenException('Connection is already revoked');
        }
        connection.status = ConnectionStatus.REVOKED;
        connection.revoked_at = new Date();
        await manager.getRepository(Connection).save(connection);
        if (connection.connection_type === ConnectionType.CAREGIVER) {
          const consents = manager.getRepository(RelationshipConsent);
          const current = await consents.findOne({
            where: { relationship_id: id, status: 'granted' },
            lock: { mode: 'pessimistic_write' },
          });
          if (current) {
            current.status = 'withdrawn';
            current.revoked_at = new Date();
            current.revoked_by = actorAccountId;
            await consents.save(current);
            await this.auditService.record(
              'RELATIONSHIP_CONSENT_WITHDRAWN',
              actorAccountId,
              {
                connectionId: id,
                metadata: {
                  consent_id: current.id,
                  reason: 'relationship_revoked',
                },
              },
              manager,
            );
          }
        }
        await this.auditService.record(
          'CONNECTION_REVOKED',
          actorAccountId,
          {
            connectionId: id,
            metadata: { reason: 'owner_revoked' },
          },
          manager,
        );
        return connection;
      })
      .then(async (connection) => {
        await this.notifier.notify({
          userId: connection.acceptor_account_id,
          event: 'connection.revoked',
          subject: 'یک رابطهٔ مراقبتی پایان یافت',
          body: 'دسترسی شما در یک رابطهٔ مراقبتی توسط صاحب اطلاعات پایان یافت.',
          entityId: connection.id,
          connectionId: connection.id,
        });
      });
  }

  /**
   * Pharmacy-scoped connection list (Pharmacy Phase-1).
   *
   * Tenant isolation: ONLY rows whose `pharmacy_id` equals the caller's
   * membership-resolved pharmacy are returned — a pharmacy can never see
   * another pharmacy's (or another org's) connections, and the caller's
   * pharmacyId is resolved server-side (never taken from the request).
   *
   * PII: the returned projection is connection metadata only — an opaque
   * short patient reference (derived from the patient's UUID, not identity
   * data), the canonical patient subject id (`patient_id`, the id space
   * prescriptions/refills use — Phase-2, so the Create Prescription form can
   * select a CONNECTED patient without any PII search), status, type,
   * permission COUNT and timestamps. No name, phone, email, national id or
   * address is ever selected.
   */
  async listByPharmacy(
    pharmacyId: string,
    options: {
      status?: ConnectionStatus;
      page?: number;
      limit?: number;
    } = {},
  ): Promise<{
    items: Array<{
      id: string;
      patient_ref: string;
      patient_id: string | null;
      connection_type: string;
      status: string;
      permissions_count: number;
      created_at: string;
      revoked_at: string | null;
    }>;
    total: number;
    page: number;
    limit: number;
  }> {
    // PHR Phase-4: REAL server-side pagination (was a silent 50-row window
    // with a 100 cap and no total — the panel could never tell whether it
    // saw everything). Limit stays hard-capped at 100.
    const limit = Math.min(Math.max(options.limit ?? 50, 1), 100);
    const page = Math.max(options.page ?? 1, 1);

    const qb = this.connectionRepo
      .createQueryBuilder('c')
      .where('c.pharmacy_id = :pharmacyId', { pharmacyId })
      .andWhere('c.connection_type = :type', { type: ConnectionType.PHARMACY })
      .orderBy('c.created_at', 'DESC')
      .take(limit)
      .skip((page - 1) * limit);

    if (options.status) {
      qb.andWhere('c.status = :status', { status: options.status });
    }

    const [rows, total] = await qb.getManyAndCount();

    // Phase-2: bridge connection targets (patients.user_id space) to the
    // canonical patient subject id (patients.patient_id space) in ONE batch
    // query — prescriptions/refills key on patient_id, and the panel's
    // Create Prescription form selects patients from this projection.
    const patientIdsByUser = await this.connectionQuery.getPatientIdsByUserIds(
      rows.map((c) => c.target_person_id),
    );

    return {
      items: rows.map((c) => ({
        id: c.id,
        // Safe, opaque, deterministic patient reference — the shared Phase-1
        // derivation (last 8 hex chars of the patient's person UUID),
        // identical on every pharmacy surface (connections list, dashboard,
        // prescription list, refill queue). No identity data is exposed or
        // even carried.
        patient_ref: derivePatientRef(c.target_person_id),
        patient_id: patientIdsByUser.get(c.target_person_id) ?? null,
        connection_type: c.connection_type,
        status: c.status,
        permissions_count: Array.isArray(c.permissions)
          ? c.permissions.length
          : 0,
        created_at: c.created_at.toISOString(),
        revoked_at: c.revoked_at ? c.revoked_at.toISOString() : null,
      })),
      total,
      page,
      limit,
    };
  }
}
