import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';

import { User } from '../../../entities/auth/user.entity';
import { UserSession } from '../../../entities/auth/user-session.entity';
import { UserSecuritySettings } from '../../../entities/auth/user-security-settings.entity';
import { Organization } from '../../../entities/organization/organization.entity';
import { OrganizationMember } from '../../../entities/organization/organization-member.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { Pharmacist } from '../../../entities/user-profiles/pharmacist.entity';
import { Doctor } from '../../../entities/user-profiles/doctor.entity';
import { Caregiver } from '../../../entities/user-profiles/caregiver.entity';
import { PatientMedication } from '../../../entities/medication/patient-medication.entity';
import { Prescription } from '../../../entities/prescription/prescription.entity';
import { MeasurementRecord } from '../../../entities/measurement/measurement-record.entity';
import { MedicalAuditLog } from '../../../entities/audit/medical-audit-log.entity';
import { AuditService } from '../../audit/services/audit.service';
import { PermissionsService } from '../../auth/services/permissions.service';
import {
  AuthorizationPolicyService,
} from '../../authorization/services/authorization-policy.service';
import { HealthAccessLevel } from '../../authorization/health-access-level';
import { AdminUsersService } from './admin-users.service';
import type { AuthenticatedUser } from '../../../modules/auth/interfaces/authenticated-user.interface';

const HEALTH_SECTION_LIMIT = 50;

/**
 * OPS-032 — the Admin User 360 read surfaces.
 *
 * Privacy architecture (the highest-risk surface of Phase 3):
 *   - `GET /admin/users/:user_id` (route gate `users.read`) returns identity,
 *     account and ROLE-PROFILE facts only — NO clinical fields exist in the
 *     response shape at all, not even as hidden keys. email/phone are masked
 *     server-side unless the caller holds `users.pii.read` (then the per-user
 *     reveal is audited).
 *   - `GET /admin/users/:user_id/health` (route gate `users.health.read`)
 *     additionally requires `access_reason` (400 without it — the admin
 *     surface makes the missing reason a client error, distinct from a
 *     permission 403) and THEN passes the locked OPS-015
 *     AuthorizationPolicyService: an active connection to this patient is
 *     mandatory even for admins (signed OPS-004 decision — no bypass). Every
 *     policy decision writes the `health.view` audit; a denial is a 403
 *     HEALTH_ACCESS_DENIED envelope with the policy reason_code.
 *   - Missing user → 404; erased user (surviving `account.data_erased` audit
 *     row proves the erasure) → 410 USER_ERASED. Never a 500.
 */
@Injectable()
export class AdminUserDetailService {
  constructor(
    @InjectRepository(User)
    private readonly users: Repository<User>,
    @InjectRepository(Patient)
    private readonly patients: Repository<Patient>,
    @InjectRepository(Pharmacist)
    private readonly pharmacists: Repository<Pharmacist>,
    @InjectRepository(Doctor)
    private readonly doctors: Repository<Doctor>,
    @InjectRepository(PatientMedication)
    private readonly patientMedications: Repository<PatientMedication>,
    @InjectRepository(Prescription)
    private readonly prescriptions: Repository<Prescription>,
    @InjectRepository(MeasurementRecord)
    private readonly measurementRecords: Repository<MeasurementRecord>,
    @InjectRepository(MedicalAuditLog)
    private readonly auditLogs: Repository<MedicalAuditLog>,
    private readonly audit: AuditService,
    private readonly permissions: PermissionsService,
    private readonly policy: AuthorizationPolicyService,
    @Optional()
    @InjectRepository(UserSession)
    private readonly sessions?: Repository<UserSession>,
    @Optional()
    @InjectRepository(UserSecuritySettings)
    private readonly securitySettings?: Repository<UserSecuritySettings>,
    @Optional()
    @InjectRepository(OrganizationMember)
    private readonly members?: Repository<OrganizationMember>,
    @Optional()
    @InjectRepository(Organization)
    private readonly organizations?: Repository<Organization>,
    @Optional()
    @InjectRepository(Caregiver)
    private readonly caregivers?: Repository<Caregiver>,
  ) {}

  /** Missing vs erased is resolved from REAL state: row + surviving audit. */
  private async findUserOrTruthful404(userId: string): Promise<User> {
    const user = await this.users.findOne({ where: { user_id: userId } });
    if (user) return user;

    const erased = await this.auditLogs.findOne({
      where: { entity_type: 'account', entity_id: userId, action: 'account.data_erased' },
      select: ['id'],
    });
    if (erased) {
      // A REAL 410: the account will never come back, and the surviving
      // `account.data_erased` audit row is the proof (no invented state).
      throw new HttpException(
        {
          error_code: 'USER_ERASED',
          message: 'This account existed and was permanently erased',
        },
        HttpStatus.GONE,
      );
    }
    throw new NotFoundException('User not found');
  }

  /**
   * Role-profile facts (names/verification state) come from the SAME tables
   * the domain services own — one query at most, never clinical content.
   */
  private async loadRoleProfile(role: string, userId: string) {
    if (role === 'patient') {
      const p = await this.patients.findOne({
        where: { user_id: userId },
        select: [
          'first_name',
          'last_name',
          'preferred_language',
          'timezone',
          'status',
          'profile_picture_url',
        ],
      });
      return p ? { profile_type: 'patient', ...p } : { profile_type: 'patient' };
    }
    if (role === 'pharmacist') {
      const p = await this.pharmacists.findOne({
        where: { user_id: userId },
        select: [
          'first_name',
          'last_name',
          'license_number',
          'pharmacy_id',
          'profile_picture_url',
        ],
      });
      return p ? { profile_type: 'pharmacist', ...p } : { profile_type: 'pharmacist' };
    }
    if (role === 'doctor') {
      const d = await this.doctors.findOne({
        where: { user_id: userId },
        select: [
          'first_name',
          'last_name',
          'license_number',
          'verification_status',
          'profile_picture_url',
        ],
      });
      return d ? { profile_type: 'doctor', ...d } : { profile_type: 'doctor' };
    }
    if (role === 'caregiver') {
      if (!this.caregivers?.findOne) {
        return { profile_type: 'caregiver', state: 'NOT_AVAILABLE' };
      }
      const c = await this.caregivers.findOne({
        where: { user_id: userId },
        select: ['first_name', 'last_name', 'profile_picture_url'],
      });
      return c ? { profile_type: 'caregiver', ...c } : { profile_type: 'caregiver' };
    }
    return { profile_type: 'none' }; // admin/support carry no profile row
  }

  async getUserDetail(userId: string, actor: AuthenticatedUser) {
    const user = await this.findUserOrTruthful404(userId);
    const canReadPii = await this.permissions.hasPermissions(actor.user_id, [
      'users.pii.read',
    ]);

    if (canReadPii) {
      await this.audit.log({
        entityType: 'auth.user',
        entityId: user.user_id,
        action: 'users.pii.reveal',
        userId: actor.user_id,
        payload: { scope: 'detail', q_present: false, result_count: 1 },
      });
    }

    const profile = this.presentProfile(
      await this.loadRoleProfile(user.role, user.user_id),
      canReadPii,
    );
    const [sessions, appLock, organizations, access] = await Promise.all([
      this.loadSessions(user.user_id, canReadPii),
      this.loadAppLock(user.user_id),
      this.loadOrganizations(user.user_id),
      this.loadAccess(user),
    ]);

    return {
      user_id: user.user_id,
      email: canReadPii ? user.email : AdminUsersService.maskEmail(user.email),
      phone_number: canReadPii
        ? user.phone_number
        : AdminUsersService.maskPhone(user.phone_number),
      first_name: this.presentName(user.first_name, canReadPii),
      last_name: this.presentName(user.last_name, canReadPii),
      role: user.role,
      status: user.status,
      invited_by: user.invited_by,
      must_change_password: user.must_change_password,
      onboarding_completed: user.onboarding_completed,
      preferred_language: user.preferred_language,
      last_login: user.last_login,
      created_at: user.created_at,
      password_changed_at: this.presentPasswordChangedAt(user.password_changed_at),
      failed_login_count: this.presentFailedLogins(user.failed_login_count),
      profile,
      avatar: this.avatarOf(profile),
      sessions,
      app_lock: appLock,
      organizations,
      access,
      // No MFA factor table and no national-id column are wired on this surface.
      capabilities: { mfa: 'NOT_AVAILABLE' as const, national_id: 'NOT_AVAILABLE' as const },
      viewer: { can_read_pii: canReadPii },
    };
  }

  /** Null is a stored absence. A missing property is not rewritten as null or zero. */
  private presentName(value: string | null | undefined, canReadPii: boolean) {
    if (value === undefined) return { state: 'NOT_AVAILABLE' as const };
    if (value === null) return null;
    return canReadPii ? value : AdminUsersService.maskName(value);
  }

  private presentFailedLogins(value: number | undefined) {
    return typeof value === 'number' ? value : { state: 'NOT_AVAILABLE' as const };
  }

  private presentPasswordChangedAt(value: Date | null | undefined) {
    if (value === undefined) return { state: 'NOT_AVAILABLE' as const };
    if (value === null) return null;
    return value instanceof Date ? value.toISOString() : value;
  }

  private presentProfile(
    profile: { profile_type?: string; [key: string]: unknown },
    canReadPii: boolean,
  ) {
    if (canReadPii || !profile) return profile;
    const masked = { ...profile };
    for (const key of ['first_name', 'last_name', 'license_number'] as const) {
      if (typeof masked[key] === 'string') {
        masked[key] = AdminUsersService.maskName(masked[key]);
      }
    }
    return masked;
  }

  private avatarOf(profile: {
    profile_type?: string;
    profile_picture_url?: string | null;
    state?: string;
  }) {
    if (!profile || profile.profile_type === 'none' || profile.state === 'NOT_AVAILABLE') {
      return { state: 'NOT_AVAILABLE' as const };
    }
    if (!('profile_picture_url' in profile) && profile.profile_type) {
      return { state: 'ready' as const, url: null };
    }
    const url = profile.profile_picture_url;
    return { state: 'ready' as const, url: url ? url : null };
  }

  private async loadSessions(userId: string, canReadPii: boolean) {
    if (!this.sessions?.find) return { state: 'NOT_AVAILABLE' as const };
    try {
      const rows = await this.sessions.find({
        where: { user_id: userId },
        select: [
          'session_id',
          'ip_address',
          'user_agent',
          'device_info',
          'expires_at',
          'created_at',
        ],
        order: { created_at: 'DESC' },
        take: 20,
      });
      const now = Date.now();
      const active = rows.filter((row) => new Date(row.expires_at).getTime() > now);
      return {
        state: 'ready' as const,
        active_count: active.length,
        sampled: rows.length,
        last_seen_at: rows[0]?.created_at ?? null,
        items: active.slice(0, 10).map((row) => ({
          session_id: row.session_id,
          ip_address: canReadPii ? row.ip_address : maskIp(row.ip_address),
          user_agent: row.user_agent,
          device_info: row.device_info,
          created_at: row.created_at,
          expires_at: row.expires_at,
        })),
      };
    } catch {
      return { state: 'NOT_AVAILABLE' as const };
    }
  }

  private async loadAppLock(userId: string) {
    if (!this.securitySettings?.findOne) return { state: 'NOT_AVAILABLE' as const };
    try {
      const row = await this.securitySettings.findOne({ where: { user_id: userId } });
      if (!row) return { state: 'ready' as const, configured: false };
      return {
        state: 'ready' as const,
        configured: true,
        pin_enabled: row.pin_enabled,
        biometric_enabled: row.biometric_enabled,
        pin_set_at: row.pin_set_at,
        locked_until: row.locked_until,
        consecutive_failures: row.consecutive_failures,
      };
    } catch {
      return { state: 'NOT_AVAILABLE' as const };
    }
  }

  private async loadOrganizations(userId: string) {
    if (!this.members?.find) return { state: 'NOT_AVAILABLE' as const };
    try {
      const memberships = await this.members.find({ where: { user_id: userId } });
      const ids = [...new Set(memberships.map((row) => row.organization_id))];
      let names = new Map<string, { name: string; kind: string; status: string }>();
      if (ids.length && this.organizations?.find) {
        const orgs = await this.organizations.find({
          where: { org_id: In(ids) },
          select: ['org_id', 'name', 'kind', 'status'],
        });
        names = new Map(
          orgs.map((org) => [
            org.org_id,
            { name: org.name, kind: org.kind, status: org.status },
          ]),
        );
      }
      return {
        state: 'ready' as const,
        items: memberships.map((row) => {
          const org = names.get(row.organization_id);
          return {
            member_id: row.member_id,
            organization_id: row.organization_id,
            role_in_org: row.role_in_org,
            status: row.status,
            ended_at: row.ended_at,
            name: org?.name ?? (this.organizations ? null : { state: 'NOT_AVAILABLE' }),
            kind: org?.kind ?? null,
          };
        }),
      };
    } catch {
      return { state: 'NOT_AVAILABLE' as const };
    }
  }

  private async loadAccess(user: User) {
    const permissions = this.permissions as PermissionsService & {
      loadForUser?: (id: string) => Promise<string[]>;
      codesForRoles?: (roles: string[]) => Promise<string[]>;
    };
    const effective = permissions.loadForUser
      ? await permissions.loadForUser(user.user_id).catch(() => null)
      : null;
    const roleGrant = permissions.codesForRoles
      ? await permissions.codesForRoles([user.role]).catch(() => null)
      : null;
    return {
      effective_permissions: effective ?? { state: 'NOT_AVAILABLE' },
      role_permissions: roleGrant ?? { state: 'NOT_AVAILABLE' },
    };
  }

  async getUserHealth(
    userId: string,
    actor: AuthenticatedUser,
    accessReason: string | undefined,
    correlationId?: string,
  ) {
    const user = await this.findUserOrTruthful404(userId);

    // Admin-surface contract: a missing reason is a CLIENT error (400), kept
    // distinct from a permission failure (403 PERMISSION_DENIED at the guard)
    // and from a policy denial (403 HEALTH_ACCESS_DENIED below).
    if (!accessReason || !accessReason.trim()) {
      throw new BadRequestException({
        error_code: 'MISSING_ACCESS_REASON',
        message: 'access_reason is required for L2+ health views',
      });
    }

    // THE locked policy decides — no admin bypass, and the decision is always
    // view-audited (health.view) with actor/target/level/reason/result.
    await this.policy.requireView({
      actor,
      targetPatientId: user.user_id,
      level: HealthAccessLevel.L2,
      reason: accessReason,
      correlationId,
    });

    // Only reached when the policy allowed. Clinical rows key on the
    // PROFILE's patient_id (user_profiles.patients), so resolve the link
    // first — a user without a patient profile truthfully has no clinical
    // data and the sections come back empty (not an error).
    const profile = await this.patients.findOne({
      where: { user_id: user.user_id },
      select: ['patient_id'],
    });
    const profilePatientId = profile?.patient_id ?? '00000000-0000-0000-0000-000000000000';

    // Bounded real rows (no N+1: fixed set of 3 indexed queries), minimal
    // clinical projections.
    const [medications, prescriptions, measurements] = await Promise.all([
      this.patientMedications.find({
        where: { patient_id: profilePatientId },
        select: [
          'patient_medication_id',
          'medication_id',
          'custom_name',
          'condition_state',
          'is_active',
          'created_at',
        ],
        order: { created_at: 'DESC' },
        take: HEALTH_SECTION_LIMIT,
      }),
      this.prescriptions.find({
        where: { patient_id: profilePatientId },
        select: [
          'prescription_id',
          'pharmacy_id',
          'pharmacist_id',
          'status',
          'prescription_date',
          'notes',
        ],
        order: { prescription_date: 'DESC' },
        take: HEALTH_SECTION_LIMIT,
      }),
      this.measurementRecords.find({
        where: { patient_id: profilePatientId },
        select: [
          'id',
          'measurement_definition_id',
          'measurement_plan_id',
          'recorded_at',
        ],
        order: { recorded_at: 'DESC' },
        take: HEALTH_SECTION_LIMIT,
      }),
    ]);

    return {
      user_id: user.user_id,
      access: { level: 'L2', reason_recorded: true },
      medications,
      prescriptions,
      measurements,
    };
  }

}

/** IP is contact metadata. Reveal the full value only with users.pii.read. */
function maskIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const v4 = ip.split('.');
  if (v4.length === 4 && v4.every((part) => part.length > 0)) {
    return `${v4[0]}.${v4[1]}.***.***`;
  }
  const v6 = ip.split(':').filter(Boolean);
  if (v6.length >= 2) return `${v6[0]}:${v6[1]}:***`;
  return '***';
}
