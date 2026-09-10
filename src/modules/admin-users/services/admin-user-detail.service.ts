import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { User } from '../../../entities/auth/user.entity';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { Pharmacist } from '../../../entities/user-profiles/pharmacist.entity';
import { Doctor } from '../../../entities/user-profiles/doctor.entity';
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
        select: ['first_name', 'last_name', 'preferred_language', 'timezone', 'status'],
      });
      return p ? { profile_type: 'patient', ...p } : { profile_type: 'patient' };
    }
    if (role === 'pharmacist') {
      const p = await this.pharmacists.findOne({
        where: { user_id: userId },
        select: ['first_name', 'last_name', 'license_number', 'pharmacy_id'],
      });
      return p ? { profile_type: 'pharmacist', ...p } : { profile_type: 'pharmacist' };
    }
    if (role === 'doctor') {
      const d = await this.doctors.findOne({
        where: { user_id: userId },
        select: ['first_name', 'last_name', 'license_number', 'verification_status'],
      });
      return d ? { profile_type: 'doctor', ...d } : { profile_type: 'doctor' };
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

    const profile = await this.loadRoleProfile(user.role, user.user_id);

    return {
      user_id: user.user_id,
      email: canReadPii ? user.email : AdminUsersService.maskEmail(user.email),
      phone_number: canReadPii
        ? user.phone_number
        : AdminUsersService.maskPhone(user.phone_number),
      role: user.role,
      status: user.status,
      invited_by: user.invited_by,
      must_change_password: user.must_change_password,
      onboarding_completed: user.onboarding_completed,
      preferred_language: user.preferred_language,
      last_login: user.last_login,
      created_at: user.created_at,
      profile,
      // Truthful capability echo for the panel: what THIS actor may do next
      // on this surface (resolved live, never from token claims).
      viewer: { can_read_pii: canReadPii },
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
