import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';

import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { Patient } from '../../../entities/user-profiles/patient.entity';
import { User } from '../../../entities/auth/user.entity';
import {
  CaregiverPermission,
  normalizeCaregiverPermission,
  hasCaregiverPermission,
} from '../../userProfile/enums/caregiver-permission.enum';
import { PatientAccessService } from '../../userProfile/services/patientAccess.service';
import { CURRENT_POLICY_VERSION } from '../../consents/consent.policy';
import {
  PROGRESS_TAB_PERMISSIONS,
  ProgressTab,
} from '../enums/progress-tab.enum';
import { resolveTimezone } from '../utils/timezone.util';

/**
 * A validated share grant, resolved by `ProgressShareCodeService`. Kept as a
 * plain structure so the aggregation layer never has to know how codes are
 * stored, hashed or rate limited.
 */
export interface ProgressShareGrant {
  codeId: string;
  patient_id: string;
  permittedTabs: ProgressTab[];
  /** Whose layout (hidden cards, ranges) the report/screen follows. */
  layoutOwnerUserId: string;
  expiresAt: Date;
}

export interface ProgressSubjectContext {
  patient_id: string;
  display_name: string;
  timezone: string;
  /** How this subject was reached — drives UI hints, banner and audit. */
  access_kind: 'self' | 'caregiver' | 'share-code';
  /** Tabs the actor may read for this subject (already permission-filtered). */
  permitted_tabs: ProgressTab[];
  recipient_email: string | null;
}

export interface PersonSummary {
  patient_id: string;
  display_name: string;
  relation: 'self' | 'caregiver-managed';
  is_self: boolean;
  timezone: string;
  avatar_color: string | null;
  avatar_icon: string | null;
  profile_picture_url: string | null;
  permitted_tabs: ProgressTab[];
}

/**
 * ProgressAccessService — one door for every Progress read.
 *
 * Responsibilities:
 *  1. delegate subject resolution to `PatientAccessService` (the canonical
 *     self-vs-caregiver model — no parallel access logic here);
 *  2. filter the tab set by the caregiver's `view_*` permissions, so a
 *     caregiver without `view_symptoms` gets an empty/denied symptoms tab
 *     instead of somebody else's mood log;
 *  3. resolve the subject timezone (never the server's) for grouping;
 *  4. list the persons the actor may actually view — the person picker is
 *     server-driven, the client never guesses.
 *
 * `requireTab` is what makes IDOR-by-client impossible: an endpoint must name
 * the tab it serves and this method throws before any query runs.
 */
@Injectable()
export class ProgressAccessService {
  constructor(
    private readonly patientAccess: PatientAccessService,
    private readonly dataSource: DataSource,
  ) {}

  async resolveSubject(
    actor: AuthenticatedUser,
    requestedPatientId: string | undefined,
  ): Promise<{
    patient: Patient;
    permittedTabs: ProgressTab[];
    permissions: CaregiverPermission[];
  }> {
    const patient = await this.patientAccess.resolvePatientForActor(
      actor,
      requestedPatientId,
    );

    const isSelf = patient.user_id === actor.user_id;
    if (isSelf) {
      return {
        patient,
        permittedTabs: [...Object.values(ProgressTab)],
        permissions: [],
      };
    }

    const permissions = await this.caregiverPermissionsFor(actor, patient);
    const permittedTabs = Object.values(ProgressTab).filter((tab) =>
      this.mayReadTab(permissions, tab),
    );
    return { patient, permittedTabs, permissions };
  }

  /** Resolve a subject and assert one tab is readable. */
  async requireTab(
    actor: AuthenticatedUser,
    requestedPatientId: string | undefined,
    tab: ProgressTab,
  ): Promise<{ patient: Patient; context: ProgressSubjectContext }> {
    const { patient, permittedTabs } = await this.resolveSubject(
      actor,
      requestedPatientId,
    );
    if (!permittedTabs.includes(tab)) {
      throw new ForbiddenException({
        code: 'PROGRESS_TAB_FORBIDDEN',
        message: `Missing permission to read the "${tab}" tab for this health subject`,
      });
    }
    return {
      patient,
      context: await this.toContext(actor, patient, permittedTabs),
    };
  }

  /**
   * Build a subject context from a share grant.
   *
   * Deliberately *not* a permission check: the caller (`ProgressShareCodeService`)
   * has already verified the code, its expiry, its scope and its lockout. What
   * this does is make the resulting context honest about where it came from, so
   * downstream code (audit, PDF footer, the "read-only" banner) can see it.
   */
  async contextForGrant(grant: ProgressShareGrant): Promise<{
    patient: Patient;
    context: ProgressSubjectContext;
  }> {
    const patient = await this.dataSource
      .getRepository(Patient)
      .findOne({ where: { patient_id: grant.patient_id } });
    if (!patient) {
      throw new NotFoundException(
        'Health subject for this code no longer exists',
      );
    }
    const permittedTabs = grant.permittedTabs.filter((tab) =>
      Object.values(ProgressTab).includes(tab),
    );
    if (!permittedTabs.length) {
      throw new ForbiddenException({
        code: 'SHARE_SCOPE_DENIED',
        message: 'SHARE.SCOPE_DENIED',
      });
    }
    return {
      patient,
      context: {
        patient_id: patient.patient_id,
        display_name: this.displayName(patient),
        timezone: resolveTimezone(patient.timezone),
        access_kind: 'share-code',
        permitted_tabs: permittedTabs,
        recipient_email: null,
      },
    };
  }

  /** Health subjects the actor may open in the Progress screen. */
  async listPersons(actor: AuthenticatedUser): Promise<PersonSummary[]> {
    const persons: PersonSummary[] = [];

    const self = await this.dataSource
      .getRepository(Patient)
      .findOne({ where: { user_id: actor.user_id } });

    if (self) {
      persons.push({
        patient_id: self.patient_id,
        display_name: this.displayName(self),
        relation: 'self',
        is_self: true,
        timezone: resolveTimezone(self.timezone),
        avatar_color: self.avatar_color ?? null,
        avatar_icon: self.avatar_icon ?? null,
        profile_picture_url: self.profile_picture_url ?? null,
        permitted_tabs: [...Object.values(ProgressTab)],
      });
    }

    const [caregiverRow] = await this.dataSource.query<
      Array<{ caregiver_id: string }>
    >(
      `SELECT caregiver_id FROM user_profiles.caregivers WHERE user_id = $1 LIMIT 1`,
      [actor.user_id],
    );
    const caregiverId = caregiverRow?.caregiver_id;

    if (caregiverId) {
      const rows = await this.dataSource.query<Array<Record<string, unknown>>>(
        `SELECT p.patient_id,
                p.first_name,
                p.last_name,
                p.nickname,
                p.timezone,
                p.avatar_color,
                p.avatar_icon,
                p.profile_picture_url,
                conn.permissions, rc.permission_snapshot
           FROM connections conn
           INNER JOIN user_profiles.patients p ON p.patient_id = conn.target_person_id
           INNER JOIN user_profiles.caregivers c ON c.caregiver_id = conn.acceptor_person_id
           INNER JOIN user_profiles.relationship_consents rc ON rc.relationship_id = conn.id
             AND rc.subject_user_id = p.user_id AND rc.actor_user_id = c.user_id
             AND rc.status = 'granted' AND rc.policy_version = $3
          WHERE c.caregiver_id = $1
            AND c.user_id = $2
            AND conn.acceptor_account_id = $2
            AND conn.requester_person_id = p.patient_id
            AND conn.connection_type = 'caregiver'
            AND conn.status = 'active'
            AND conn.revoked_at IS NULL
            AND (conn.expires_at IS NULL OR conn.expires_at > now())
          ORDER BY p.first_name ASC`,
        [caregiverId, actor.user_id, CURRENT_POLICY_VERSION],
      );

      for (const row of rows) {
        const permissions = this.effectivePermissions(
          row.permissions,
          row.permission_snapshot,
        );
        persons.push({
          patient_id: String(row.patient_id),
          display_name: this.displayName(row as any),
          relation: 'caregiver-managed',
          is_self: false,
          timezone: resolveTimezone(row.timezone as string | null),
          avatar_color: (row.avatar_color as string | null) ?? null,
          avatar_icon: (row.avatar_icon as string | null) ?? null,
          profile_picture_url:
            (row.profile_picture_url as string | null) ?? null,
          permitted_tabs: Object.values(ProgressTab).filter((tab) =>
            this.mayReadTab(permissions, tab),
          ),
        });
      }
    }

    if (persons.length === 0) {
      // Same stable precondition as implicit-self Patient resolution: this
      // discovery endpoint has proved there is neither a self Patient nor a
      // managed subject, so clients can stop repeating patient-scoped reads
      // instead of seeing an indistinguishable generic NOT_FOUND.
      throw new NotFoundException({
        error_code: 'PATIENT_PROFILE_REQUIRED',
        message: 'No health subject profile is available for this account',
      });
    }
    return persons;
  }

  /** Recipient pre-fill for the PDF export (never used implicitly). */
  async accountEmail(actor: AuthenticatedUser): Promise<string | null> {
    const user = await this.dataSource
      .getRepository(User)
      .findOne({ where: { user_id: actor.user_id } });
    return user?.email ?? null;
  }

  /** Reject a subject that the actor cannot read at all (e.g. foreign UUID). */
  assertRequestedPatientIsOwnOrManaged(
    patient: Patient,
    actor: AuthenticatedUser,
  ): void {
    if (!patient || patient.user_id === actor.user_id) return;
    throw new ForbiddenException('Not your health subject');
  }

  async toContext(
    actor: AuthenticatedUser,
    patient: Patient,
    permittedTabs: ProgressTab[],
  ): Promise<ProgressSubjectContext> {
    return {
      patient_id: patient.patient_id,
      display_name: this.displayName(patient),
      timezone: resolveTimezone(patient.timezone),
      access_kind: patient.user_id === actor.user_id ? 'self' : 'caregiver',
      permitted_tabs: permittedTabs,
      recipient_email: await this.accountEmail(actor),
    };
  }

  private async caregiverPermissionsFor(
    actor: AuthenticatedUser,
    patient: Patient,
  ): Promise<CaregiverPermission[]> {
    const rows = await this.dataSource.query<
      Array<{ permissions: unknown; permission_snapshot: unknown }>
    >(
      `SELECT conn.permissions, rc.permission_snapshot
         FROM connections conn
         INNER JOIN user_profiles.caregivers c ON c.caregiver_id = conn.acceptor_person_id
         INNER JOIN user_profiles.patients p ON p.patient_id = conn.target_person_id
         INNER JOIN user_profiles.relationship_consents rc ON rc.relationship_id = conn.id
           AND rc.subject_user_id = p.user_id AND rc.actor_user_id = c.user_id
           AND rc.status = 'granted' AND rc.policy_version = $3
        WHERE conn.target_person_id = $1
          AND conn.requester_person_id = $1
          AND conn.acceptor_account_id = $2
          AND c.user_id = $2
          AND conn.connection_type = 'caregiver'
          AND conn.status = 'active'
          AND conn.revoked_at IS NULL
          AND (conn.expires_at IS NULL OR conn.expires_at > now())
        ORDER BY conn.updated_at DESC LIMIT 1`,
      [patient.patient_id, actor.user_id, CURRENT_POLICY_VERSION],
    );

    if (!rows.length) {
      throw new ForbiddenException('Caregiver not linked to this patient');
    }
    return this.effectivePermissions(
      rows[0].permissions,
      rows[0].permission_snapshot,
    );
  }

  private effectivePermissions(
    raw: unknown,
    snapshot: unknown,
  ): CaregiverPermission[] {
    const live = this.normalizePermissions(raw);
    const consented = this.normalizePermissions(snapshot);
    return Object.values(CaregiverPermission).filter(
      (permission) =>
        hasCaregiverPermission(live, permission) &&
        hasCaregiverPermission(consented, permission),
    );
  }

  /** Progress aggregates are reports; medication aggregates include adherence. */
  private mayReadTab(
    permissions: CaregiverPermission[],
    tab: ProgressTab,
  ): boolean {
    return (
      hasCaregiverPermission(permissions, CaregiverPermission.VIEW_REPORTS) &&
      hasCaregiverPermission(permissions, PROGRESS_TAB_PERMISSIONS[tab]) &&
      (tab !== ProgressTab.MEDICATIONS ||
        hasCaregiverPermission(
          permissions,
          CaregiverPermission.VIEW_ADHERENCE,
        )) &&
      (tab !== ProgressTab.SYMPTOMS ||
        hasCaregiverPermission(permissions, CaregiverPermission.VIEW_MOOD))
    );
  }

  private normalizePermissions(raw: unknown): CaregiverPermission[] {
    const list = Array.isArray(raw)
      ? raw
      : typeof raw === 'string'
        ? raw.replace(/[{}]/g, '').split(',')
        : [];
    const out: CaregiverPermission[] = [];
    for (const item of list) {
      const normalized = normalizeCaregiverPermission(
        typeof item === 'string' ? item.replace(/^"|"$/g, '') : item,
      );
      if (normalized && !out.includes(normalized)) out.push(normalized);
    }
    return out;
  }

  private displayName(
    patient: Pick<Patient, 'first_name' | 'last_name' | 'nickname'>,
  ): string {
    const full =
      `${patient.first_name ?? ''} ${patient.last_name ?? ''}`.trim();
    return (
      full || patient.nickname || renderMessage(null, 'common.fallback.patient')
    );
  }

  /** Shared-code reads must never widen beyond the granted tabs. */
  assertScope(granted: ProgressTab[], requested: ProgressTab): void {
    if (!granted.includes(requested)) {
      throw new ForbiddenException({
        code: 'SHARE_SCOPE_DENIED',
        message: 'SHARE.SCOPE_DENIED',
      });
    }
  }

  assertValidEmail(email: string): string {
    const value = (email ?? '').trim().toLowerCase();
    // Mirrors the DTO rule; kept here so a non-DTO caller (job replay) is safe.
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value) || value.length > 254) {
      throw new BadRequestException('Invalid email address');
    }
    return value;
  }
}
import { renderMessage } from 'src/common/i18n/message-catalog';
