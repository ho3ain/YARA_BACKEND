import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { In, Repository } from 'typeorm';

import { Organization } from 'src/entities/organization/organization.entity';
import {
  OrganizationStaffInvite,
  INVITABLE_STAFF_ROLES,
} from 'src/entities/organization/organization-staff-invite.entity';
import { Pharmacy } from 'src/entities/pharmacy/pharmacy.entity';
import { User } from 'src/entities/auth/user.entity';
import { Pharmacist } from 'src/entities/user-profiles/pharmacist.entity';
import { AuditService } from '../../audit/services/audit.service';
import { NotificationCreatorService } from '../../notification/services/notificationCreator.service';
import { NotificationChannel } from '../../notification/enums/notification-channel.enum';
import {
  NotificationPriority,
  NotificationType,
} from '../../../entities/notification/notification.entity';
import { ConnectionCodeService } from '../../connection/services/connectionCode.service';
import { OrganizationService } from '../../organization/services/organization.service';
import { PharmacistContextService } from '../../prescription/services/pharmacistContext.service';
import { isUniqueViolation } from '../../../common/utils/unique-violation';
import { MAIL_TRANSPORT } from '../../progress/mail/mail-transport.interface';
import type { MailTransport } from '../../progress/mail/mail-transport.interface';

/**
 * OPS-062 — pharmacy staff membership UX + invites.
 *
 * REUSE (no third mechanism): tokens/expiry ride the EXISTING
 * ConnectionCodeService (opaque 16-byte base64url token, SHA-256-only
 * storage); membership creation rides OrganizationService.addMember /
 * setMemberStatus / removeMember (the OPS-012 rules are the single source
 * of truth). The invite table is the roadmap-suggested MIRROR of
 * caregiver-invites scoped to the organization domain — the accept flow
 * produces a REAL organization_member row, never a parallel membership.
 *
 * Scope: every staff-management action derives the organization from the
 * actor's OWN active pharmacy membership (pharmacistContext → pharmacy →
 * organization_id). No client-supplied organization id exists anywhere in
 * this surface — a client can never pick the org on accept either (the org
 * comes from the invite row; the accepting user must match the invite's
 * email).
 *
 * Locked vocabulary: roles ONLY owner|pharmacist|staff (per-kind check in
 * OPS-012); invites are limited to pharmacist|staff because `owner` is a
 * governed transfer, not a self-serve invite.
 *
 * Audit: organization.member.* namespace only. Notifications: the existing
 * in-app domain (SYSTEM) + best-effort email via the existing
 * MailTransport — the recorded outcome is truthful, never a fake delivery
 * claim.
 */

const DEFAULT_TTL_HOURS = 72;

@Injectable()
export class PharmacyStaffService {
  private readonly logger = new Logger(PharmacyStaffService.name);
  private readonly ttlHours: number;

  constructor(
    private readonly pharmacistContext: PharmacistContextService,
    private readonly organizations: OrganizationService,
    private readonly connectionCode: ConnectionCodeService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationCreatorService,
    @InjectRepository(OrganizationStaffInvite)
    private readonly invites: Repository<OrganizationStaffInvite>,
    @InjectRepository(Pharmacy)
    private readonly pharmacies: Repository<Pharmacy>,
    @InjectRepository(User)
    private readonly users: Repository<User>,
    @InjectRepository(Pharmacist)
    private readonly pharmacistProfiles: Repository<Pharmacist>,
    @InjectRepository(Organization)
    private readonly orgRepo: Repository<Organization>,
    @Inject(MAIL_TRANSPORT)
    private readonly mail: MailTransport,
    config: ConfigService,
  ) {
    this.ttlHours = Number(
      config.get<string>('STAFF_INVITE_TTL_HOURS') ?? String(DEFAULT_TTL_HOURS),
    );
  }

  /** The actor's own organization — the ONLY org this surface can touch. */
  private async resolveOwnOrganization(pharmacistUserId: string) {
    const { pharmacyId } =
      await this.pharmacistContext.getPharmacistWithPharmacy(pharmacistUserId);
    const pharmacy = await this.pharmacies.findOne({
      where: { pharmacy_id: pharmacyId },
      select: ['pharmacy_id', 'organization_id'],
    });
    if (!pharmacy?.organization_id) {
      throw new ConflictException(
        'This pharmacy is not linked to an organization',
      );
    }
    return { pharmacyId, organizationId: pharmacy.organization_id };
  }

  async inviteStaff(
    actor: { user_id: string },
    dto: { email: string; role_in_org: string },
  ) {
    const { organizationId } = await this.resolveOwnOrganization(actor.user_id);

    const role = dto.role_in_org?.trim();
    if (!role || !(INVITABLE_STAFF_ROLES as readonly string[]).includes(role)) {
      throw new BadRequestException({
        error_code: 'STAFF_INVITE_ROLE_INVALID',
        message: 'role_in_org must be one of: pharmacist, staff',
      });
    }
    const email = dto.email?.trim().toLowerCase();
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      throw new BadRequestException({
        error_code: 'STAFF_INVITE_EMAIL_INVALID',
        message: 'A valid email is required',
      });
    }

    const org = await this.orgRepo.findOne({
      where: { org_id: organizationId },
      select: ['org_id', 'name', 'kind'],
    });
    if (!org) throw new NotFoundException('Organization not found');

    // No duplicate ACTIVE membership / pending invite for the same email.
    const existingUser = await this.users.findOne({
      where: { email },
      select: ['user_id', 'email'],
    });
    if (existingUser) {
      const activeMemberships = await this.organizations.findActiveMemberships(
        existingUser.user_id,
      );
      if (activeMemberships.some((m) => m.organization_id === organizationId)) {
        throw new ConflictException({
          error_code: 'STAFF_ALREADY_MEMBER',
          message: 'This user is already an active member of this organization',
        });
      }
    }
    const pendingInvite = await this.invites.findOne({
      where: {
        organization_id: organizationId,
        email,
        status: 'pending',
      },
    });
    if (pendingInvite && pendingInvite.expires_at.getTime() > Date.now()) {
      throw new ConflictException({
        error_code: 'STAFF_INVITE_ALREADY_PENDING',
        message: 'A pending invite for this email already exists',
      });
    }

    // The token machinery of connection_requests, reused: opaque token,
    // SHA-256-only storage, plaintext returned exactly once.
    const token = this.connectionCode.generateQrRef();
    const expiresAt = new Date(Date.now() + this.ttlHours * 3_600_000);

    let invite: OrganizationStaffInvite;
    try {
      invite = await this.invites.save(
        this.invites.create({
          organization_id: organizationId,
          email,
          token_hash: this.connectionCode.hash(token),
          role_in_org: role,
          status: 'pending',
          invited_by: actor.user_id,
          expires_at: expiresAt,
        }),
      );
    } catch (error) {
      // Race-safe duplicate guard: the partial unique index
      // UX_staff_invites_org_email_pending decides the concurrent race, and
      // the loser gets the SAME 409 as the pre-check above.
      if (isUniqueViolation(error)) {
        throw new ConflictException({
          error_code: 'STAFF_INVITE_ALREADY_PENDING',
          message: 'A pending invite for this email already exists',
        });
      }
      throw error;
    }

    // Best-effort email via the EXISTING transport — outcome recorded
    // truthfully (never a fabricated delivery claim).
    let invite_mail: Record<string, unknown>;
    try {
      const result = await this.mail.send({
        to: email,
        subject: renderMessage(null, 'invite.pharmacy.staff.subject', {
          org: org.name,
        }),
        text: renderMessage(null, 'invite.pharmacy.staff.body', {
          org: org.name,
          token,
        }),
      });
      invite_mail = {
        attempted: true,
        accepted: result.accepted,
        transport: result.transport,
      };
    } catch (error) {
      this.logger.warn(`staff invite mail failed: ${String(error)}`);
      invite_mail = { attempted: true, accepted: false };
    }

    await this.audit.log({
      entityType: 'organization_member',
      entityId: invite.invite_id,
      action: 'organization.member.invite_created',
      userId: actor.user_id,
      result: 'success',
      payload: {
        organization_id: organizationId,
        invite_id: invite.invite_id,
        email_domain: email.split('@')[1],
        role_in_org: role,
        expires_at: expiresAt.toISOString(),
        invite_mail,
      },
    });

    return {
      invite_id: invite.invite_id,
      organization_id: organizationId,
      email,
      role_in_org: role,
      status: invite.status,
      expires_at: expiresAt.toISOString(),
      // plaintext token ONLY here, exactly once (hash stored in DB)
      token,
    };
  }

  async revokeInvite(actor: { user_id: string }, inviteId: string) {
    const { organizationId } = await this.resolveOwnOrganization(actor.user_id);

    // Gated single flip: a concurrently-accepted invite can never be
    // revoked after the fact.
    const result = await this.invites
      .createQueryBuilder()
      .update(OrganizationStaffInvite)
      .set({ status: 'revoked' })
      .where(
        'invite_id = :inviteId AND organization_id = :organizationId AND status = :status',
        { inviteId, organizationId, status: 'pending' },
      )
      .execute();

    if (!result.affected) {
      throw new ConflictException({
        error_code: 'STAFF_INVITE_NOT_PENDING',
        message: 'Invite is not pending (already accepted, revoked or expired)',
      });
    }

    await this.audit.log({
      entityType: 'organization_member',
      entityId: inviteId,
      action: 'organization.member.invite_revoked',
      userId: actor.user_id,
      result: 'success',
      payload: { organization_id: organizationId, invite_id: inviteId },
    });

    return { invite_id: inviteId, status: 'revoked' };
  }

  /**
   * Accept flow: the AUTHENTICATED user accepts an invite addressed to
   * their own email. The organization is NEVER a client input — it comes
   * from the invite row. Single-use is a gated flip; membership creation is
   * delegated to OrganizationService.addMember (OPS-012 rules, duplicate →
   * 409).
   */
  async acceptInvite(actor: { user_id: string }, token: string) {
    if (!token?.trim()) {
      throw new BadRequestException({
        error_code: 'STAFF_INVITE_TOKEN_REQUIRED',
        message: 'The invite token is required',
      });
    }
    const invite = await this.invites.findOne({
      where: { token_hash: this.connectionCode.hash(token.trim()) },
    });
    if (!invite) {
      throw new NotFoundException({
        error_code: 'STAFF_INVITE_NOT_FOUND',
        message: 'Invite not found',
      });
    }
    if (invite.status !== 'pending') {
      throw new ConflictException({
        error_code: 'STAFF_INVITE_NOT_PENDING',
        message:
          'Invite is not pending (single-use already consumed or revoked)',
      });
    }
    if (invite.expires_at.getTime() < Date.now()) {
      throw new ConflictException({
        error_code: 'STAFF_INVITE_EXPIRED',
        message: 'Invite has expired',
      });
    }

    const user = await this.users.findOne({
      where: { user_id: actor.user_id },
      select: ['user_id', 'email'],
    });
    if (!user?.email || user.email.trim().toLowerCase() !== invite.email) {
      throw new ForbiddenException({
        error_code: 'STAFF_INVITE_EMAIL_MISMATCH',
        message: 'This invite is addressed to a different email address',
      });
    }

    // Reserve the single use FIRST (gated, atomic); on any later failure it
    // is restored, so a failed accept never burns the invite.
    const reserved = await this.invites
      .createQueryBuilder()
      .update(OrganizationStaffInvite)
      .set({
        status: 'accepted',
        accepted_at: new Date(),
        accepted_by: actor.user_id,
      })
      .where('invite_id = :inviteId AND status = :status', {
        inviteId: invite.invite_id,
        status: 'pending',
      })
      .execute();
    if (!reserved.affected) {
      throw new ConflictException({
        error_code: 'STAFF_INVITE_NOT_PENDING',
        message:
          'Invite is not pending (single-use already consumed or revoked)',
      });
    }

    try {
      const member = await this.organizations.addMember(
        invite.organization_id,
        {
          user_id: actor.user_id,
          role_in_org: invite.role_in_org,
        },
        actor as never,
        {
          viaStaffInvite: true,
          invitedBy: invite.invited_by,
          skipInviteMail: true,
        },
      );

      await this.notifications.create({
        user_id: invite.invited_by,
        custom_subject: renderMessage(null, 'pharmacy.invite.accepted.subject'),
        custom_body: renderMessage(null, 'pharmacy.invite.accepted.body', {
          email: invite.email,
        }),
        channels: [NotificationChannel.IN_APP],
        type: NotificationType.SYSTEM,
        priority: NotificationPriority.MEDIUM,
        metadata: {
          invite_id: invite.invite_id,
          organization_id: invite.organization_id,
          role_in_org: invite.role_in_org,
        },
        idempotency_key: `organization.staff_invite.accepted:${invite.invite_id}`,
      });

      return {
        invite_id: invite.invite_id,
        organization_id: invite.organization_id,
        role_in_org: invite.role_in_org,
        member,
      };
    } catch (error) {
      // Compensating restore (only if still ours): a failed accept leaves
      // the invite pending again.
      await this.invites
        .createQueryBuilder()
        .update(OrganizationStaffInvite)
        .set({ status: 'pending', accepted_at: null, accepted_by: null })
        .where('invite_id = :inviteId AND status = :status', {
          inviteId: invite.invite_id,
          status: 'accepted',
        })
        .execute();
      throw error;
    }
  }

  /**
   * The roster: canonical organization membership ONLY (via OPS-012
   * listMembers) plus the pending invite queue — full states, no parallel
   * member store.
   */
  async getRoster(actor: { user_id: string }) {
    const { organizationId } = await this.resolveOwnOrganization(actor.user_id);
    // OPS-012 listMembers — the canonical roster (full, joined_at ASC).
    const roster = await this.organizations.listMembers(organizationId);

    // PHR Phase-3: display enrichment for the panel's member table —
    // email (auth.users) + display name (user_profiles.pharmacists, when a
    // profile exists). TWO batched queries for the whole roster (no N+1),
    // same-organization members only, resolved from the derived org scope.
    const memberRows = (roster as { members?: Array<Record<string, unknown>> })
      .members ?? [];
    const userIds = memberRows
      .map((m) => m.user_id as string)
      .filter(Boolean);
    const members = await this.enrichMembers(memberRows, userIds);

    const pendingInvites = await this.invites.find({
      where: { organization_id: organizationId, status: 'pending' },
      select: [
        'invite_id',
        'email',
        'role_in_org',
        'status',
        'expires_at',
        'created_at',
      ],
      order: { created_at: 'DESC' },
    });

    return {
      organization_id: organizationId,
      members,
      pending_invites: pendingInvites.map((i) => ({
        invite_id: i.invite_id,
        email: i.email,
        role_in_org: i.role_in_org,
        status: i.status,
        expires_at: i.expires_at,
        expired: i.expires_at.getTime() < Date.now(),
      })),
    };
  }

  /**
   * Batched display enrichment (email + pharmacist-profile name) for roster
   * rows. Members WITHOUT a pharmacist profile keep `display_name: null` —
   * the UI falls back to the email, never to an invented name.
   */
  private async enrichMembers(
    memberRows: Array<Record<string, unknown>>,
    userIds: string[],
  ): Promise<Array<Record<string, unknown>>> {
    if (!userIds.length) {
      // Stable projection shape even for member rows without a user ref.
      return memberRows.map((m) => ({
        ...m,
        email: null,
        display_name: null,
      }));
    }
    const [userRows, profileRows] = await Promise.all([
      this.users.find({
        where: { user_id: In(userIds) },
        select: ['user_id', 'email'],
      }),
      this.pharmacistProfiles.find({
        where: { user_id: In(userIds) },
        select: ['user_id', 'first_name', 'last_name'],
      }),
    ]);
    const emailByUser = new Map(
      userRows.map((u) => [u.user_id, u.email ?? null]),
    );
    const nameByUser = new Map(
      profileRows.map((p) => [
        p.user_id,
        [p.first_name, p.last_name].filter(Boolean).join(' ').trim() || null,
      ]),
    );
    return memberRows.map((m) => ({
      ...m,
      email: emailByUser.get(m.user_id as string) ?? null,
      display_name: nameByUser.get(m.user_id as string) ?? null,
    }));
  }

  async setMemberStatus(
    actor: { user_id: string },
    memberId: string,
    status: 'active' | 'suspended',
  ) {
    const { organizationId } = await this.resolveOwnOrganization(actor.user_id);
    // OPS-012 rules apply verbatim (owner protection, vocabulary, audit) —
    // suspension is an immediate zero-access flip (guards resolve per
    // request).
    return this.organizations.setMemberStatus(
      organizationId,
      memberId,
      status,
      actor as never,
    );
  }

  async removeMember(actor: { user_id: string }, memberId: string) {
    const { organizationId } = await this.resolveOwnOrganization(actor.user_id);
    return this.organizations.removeMember(
      organizationId,
      memberId,
      actor as never,
    );
  }
}
import { renderMessage } from 'src/common/i18n/message-catalog';
