import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';

import { Organization } from '../../../entities/organization/organization.entity';
import {
  ORGANIZATION_KINDS,
  ORGANIZATION_ROLE_VOCABULARY,
} from '../../../entities/organization/organization.entity';
import { OrganizationMember } from '../../../entities/organization/organization-member.entity';
import { User } from '../../../entities/auth/user.entity';
import { AuditService } from '../../audit/services/audit.service';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { NotificationCreatorService } from '../../notification/services/notificationCreator.service';
import { NotificationChannel } from '../../notification/enums/notification-channel.enum';
import { MAIL_TRANSPORT } from '../../progress/mail/mail-transport.interface';
import type { MailTransport } from '../../progress/mail/mail-transport.interface';
import {
  AddOrganizationMemberDto,
  CreateOrganizationDto,
} from '../dtos/organization.dtos';

/**
 * The projection returned by member reads — identity and membership state,
 * never the user entity (email/phone stay out of lists per the OPS-010 leak
 * risk note; the panel resolves people through its own user views).
 */
const MEMBER_PROJECTION = [
  'member_id',
  'organization_id',
  'user_id',
  'role_in_org',
  'status',
  'invited_by',
  'joined_at',
  'ended_at',
] as const;

/**
 * OPS-012 — organization + membership foundation.
 *
 * The service owns every rule; the controller only translates HTTP:
 *   - the role vocabulary is per-kind and fail closed (an unknown role, or
 *     any role for a clinic, is rejected — vocabularies are never mixed);
 *   - UNIQUE(organization_id, user_id) is surfaced as 409 for a live member
 *     and as a RE-ACTIVATION for a removed one (the unique constraint is the
 *     locked contract; the archive row is history);
 *   - every mutation writes exactly one `organization.*` audit row;
 *   - a new member gets a SYSTEM in-app notification plus an invite mail
 *     whose outcome is recorded truthfully.
 */
@Injectable()
export class OrganizationService {
  constructor(
    @InjectRepository(Organization)
    private readonly organizations: Repository<Organization>,
    @InjectRepository(OrganizationMember)
    private readonly members: Repository<OrganizationMember>,
    @InjectRepository(User)
    private readonly users: Repository<User>,
    private readonly audit: AuditService,
    @Inject(MAIL_TRANSPORT)
    private readonly mail: MailTransport,
    private readonly notifications: NotificationCreatorService,
  ) {}

  async createOrganization(
    dto: CreateOrganizationDto,
    actor: AuthenticatedUser,
  ): Promise<Record<string, unknown>> {
    const org = await this.organizations.save(
      this.organizations.create({
        kind: dto.kind as Organization['kind'],
        name: dto.name,
        timezone: dto.timezone ?? null,
        status: 'active',
      }),
    );

    await this.audit.log({
      entityType: 'organization',
      entityId: org.org_id,
      action: 'organization.create',
      userId: actor.user_id,
      payload: { kind: org.kind, name: org.name, created_by: actor.user_id },
    });

    return this.toProjection(org);
  }

  /**
   * OPS-034 — paged, filtered roster (1-based pagination, same convention as
   * /admin/users and /admin/audit). Real organizations only; q is a bounded
   * name search with escaped LIKE wildcards.
   */
  async listOrganizations(params: {
    page?: number;
    limit?: number;
    q?: string;
    kind?: string;
  }): Promise<Record<string, unknown>> {
    const page = params.page ?? 1;
    const limit = params.limit ?? 20;
    const qb = this.organizations
      .createQueryBuilder('o')
      .orderBy('o.created_at', 'DESC')
      .addOrderBy('o.org_id', 'ASC')
      .take(limit)
      .skip((page - 1) * limit);

    const q = params.q?.trim();
    if (q) {
      const escaped = q.replace(/[\\%_]/g, (c) => `\\${c}`);
      qb.andWhere(`o.name ILIKE :pattern ESCAPE '\\'`, {
        pattern: `%${escaped}%`,
      });
    }

    if (params.kind) {
      qb.andWhere('o.kind = :kind', { kind: params.kind });
    }

    const [rows, total] = await qb.getManyAndCount();
    return {
      total,
      page,
      limit,
      organizations: rows.map((row) => this.toProjection(row)),
    };
  }

  async listMembers(
    orgId: string,
  ): Promise<{ members: Record<string, unknown>[] }> {
    await this.assertOrganization(orgId);
    const rows = await this.members.find({
      select: [...MEMBER_PROJECTION],
      where: { organization_id: orgId },
      order: { joined_at: 'ASC' },
    });
    return { members: rows.map((row) => this.toMemberProjection(row)) };
  }

  async addMember(
    orgId: string,
    dto: AddOrganizationMemberDto,
    actor: AuthenticatedUser,
    // OPS-062 (additive, optional — existing callers unchanged): the staff
    // invite accept flow reuses THIS method so the OPS-012 membership rules
    // stay the single source of truth.
    opts?: {
      viaStaffInvite?: boolean;
      invitedBy?: string;
      skipInviteMail?: boolean;
    },
  ): Promise<Record<string, unknown>> {
    const org = await this.assertOrganization(orgId);
    this.assertRoleAllowedForKind(org.kind, dto.role_in_org);

    const target = await this.users.findOne({
      where: { user_id: dto.user_id },
      select: ['user_id', 'email', 'role', 'status'],
    });
    if (!target) throw new NotFoundException('User not found');

    const existing = await this.members.findOne({
      where: { organization_id: orgId, user_id: dto.user_id },
    });

    let member: OrganizationMember;
    let reactivated = false;
    if (existing) {
      if (existing.status === 'active' && existing.ended_at === null) {
        throw new ConflictException(
          'User is already a member of this organization',
        );
      }
      // The UNIQUE(organization, user) row is the archive of a past
      // membership — re-adding flips it back to active instead of forking a
      // second row.
      existing.role_in_org = dto.role_in_org;
      existing.status = 'active';
      existing.ended_at = null;
      existing.invited_by = opts?.invitedBy ?? actor.user_id;
      member = await this.members.save(existing);
      reactivated = true;
    } else {
      member = await this.members.save(
        this.members.create({
          organization_id: orgId,
          user_id: dto.user_id,
          role_in_org: dto.role_in_org,
          status: 'active',
          invited_by: opts?.invitedBy ?? actor.user_id,
        }),
      );
    }

    let invite_mail: Record<string, unknown> | null = null;
    if (target.email && !opts?.skipInviteMail) {
      invite_mail = await this.sendInviteMail(
        target.email,
        org.name,
        dto.role_in_org,
      );
    }

    await this.audit.log({
      entityType: 'organization_member',
      entityId: member.member_id,
      action: 'organization.member.add',
      userId: actor.user_id,
      payload: {
        organization_id: orgId,
        organization_kind: org.kind,
        user_id: dto.user_id,
        role_in_org: dto.role_in_org,
        reactivated,
        added_by: actor.user_id,
        invite_mail,
        ...(opts?.viaStaffInvite
          ? {
              invited_via: 'staff_invite',
              invite_invited_by: opts.invitedBy ?? null,
            }
          : {}),
      },
    });

    await this.notifications.create({
      user_id: dto.user_id,
      custom_subject: renderMessage(null, 'invite.member.notification.subject'),
      custom_body: renderMessage(null, 'invite.member.notification.body', {
        role: dto.role_in_org,
        org: org.name,
      }),
      channels: [NotificationChannel.IN_APP],
    });

    return this.toMemberProjection(member);
  }

  async setMemberStatus(
    orgId: string,
    memberId: string,
    status: 'active' | 'suspended',
    actor: AuthenticatedUser,
  ): Promise<Record<string, unknown>> {
    await this.assertOrganization(orgId);
    const member = await this.assertMember(orgId, memberId);

    if (member.role_in_org === 'owner' && status === 'suspended') {
      // The owner membership is the mirrored anchor of the pharmacy org
      // (backfill from pharmacies.owner_pharmacist_id). Suspending it would
      // leave the organization with zero authoritative owners — that path
      // goes through ownership transfer, not a status flip.
      throw new ConflictException(
        'The owner membership cannot be suspended; transfer ownership instead',
      );
    }

    const from = member.status;
    member.status = status;
    const saved = await this.members.save(member);

    // Roadmap event name for suspension; reactivation recorded as a status
    // change — the suspend event must never describe a reactivation.
    await this.audit.log({
      entityType: 'organization_member',
      entityId: saved.member_id,
      action:
        status === 'suspended'
          ? 'organization.member.suspend'
          : 'organization.member.status_change',
      userId: actor.user_id,
      payload: {
        organization_id: orgId,
        user_id: saved.user_id,
        from,
        to: saved.status,
        changed_by: actor.user_id,
      },
    });

    return this.toMemberProjection(saved);
  }

  async removeMember(
    orgId: string,
    memberId: string,
    actor: AuthenticatedUser,
  ): Promise<Record<string, unknown>> {
    await this.assertOrganization(orgId);
    const member = await this.assertMember(orgId, memberId);

    if (member.role_in_org === 'owner' && member.ended_at === null) {
      throw new ConflictException(
        'The owner membership cannot be removed; transfer ownership instead',
      );
    }

    member.ended_at = new Date();
    const saved = await this.members.save(member);

    await this.audit.log({
      entityType: 'organization_member',
      entityId: saved.member_id,
      action: 'organization.member.remove',
      userId: actor.user_id,
      payload: {
        organization_id: orgId,
        user_id: saved.user_id,
        role_in_org: saved.role_in_org,
        removed_by: actor.user_id,
        ended_at: saved.ended_at,
      },
    });

    return this.toMemberProjection(saved);
  }

  /**
   * Live membership check used by authorization paths — active status AND no
   * end date. This is the query the "suspended ⇒ immediate zero access"
   * guarantee rides on.
   */
  async findActiveMemberships(userId: string): Promise<OrganizationMember[]> {
    return this.members.find({
      where: { user_id: userId, status: 'active', ended_at: IsNull() },
    });
  }

  private async sendInviteMail(
    to: string,
    organizationName: string,
    roleInOrg: string,
  ): Promise<Record<string, unknown>> {
    try {
      const result = await this.mail.send({
        to,
        subject: renderMessage(null, 'invite.member.email.subject'),
        text: renderMessage(null, 'invite.member.email.body', {
          role: roleInOrg,
          org: organizationName,
        }),
      });
      return {
        accepted: result.accepted,
        transport: result.transport,
        error: result.error ?? null,
      };
    } catch (error) {
      return { accepted: false, transport: 'error', error: String(error) };
    }
  }

  private async assertOrganization(orgId: string): Promise<Organization> {
    const org = await this.organizations.findOne({ where: { org_id: orgId } });
    if (!org) throw new NotFoundException('Organization not found');
    return org;
  }

  private async assertMember(
    orgId: string,
    memberId: string,
  ): Promise<OrganizationMember> {
    const member = await this.members.findOne({
      where: { member_id: memberId, organization_id: orgId },
    });
    if (!member)
      throw new NotFoundException('Member not found in this organization');
    return member;
  }

  private assertRoleAllowedForKind(kind: string, roleInOrg: string): void {
    if (!ORGANIZATION_KINDS.includes(kind as Organization['kind'])) {
      throw new BadRequestException('Unknown organization kind');
    }
    const vocabulary =
      ORGANIZATION_ROLE_VOCABULARY[kind as Organization['kind']];
    // A kind with an empty vocabulary has NO defined member roles in V1 —
    // fail closed rather than accept an undefined role.
    if (!vocabulary.includes(roleInOrg)) {
      throw new BadRequestException(
        `Role '${roleInOrg}' is not a valid role for a ${kind} organization`,
      );
    }
  }

  private toProjection(org: Organization): Record<string, unknown> {
    return {
      org_id: org.org_id,
      kind: org.kind,
      name: org.name,
      status: org.status,
      timezone: org.timezone,
      created_at: org.created_at,
    };
  }

  private toMemberProjection(
    member: OrganizationMember,
  ): Record<string, unknown> {
    return {
      member_id: member.member_id,
      organization_id: member.organization_id,
      user_id: member.user_id,
      role_in_org: member.role_in_org,
      status: member.status,
      invited_by: member.invited_by,
      joined_at: member.joined_at,
      ended_at: member.ended_at,
    };
  }
}
import { renderMessage } from 'src/common/i18n/message-catalog';
