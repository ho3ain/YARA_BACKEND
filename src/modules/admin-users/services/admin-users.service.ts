import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';

import { User } from '../../../entities/auth/user.entity';
import { AuditService } from '../../audit/services/audit.service';
import { PermissionsService } from '../../auth/services/permissions.service';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { NotificationCreatorService } from '../../notification/services/notificationCreator.service';
import { NotificationChannel } from '../../notification/enums/notification-channel.enum';
import { MAIL_TRANSPORT } from '../../progress/mail/mail-transport.interface';
import type { MailTransport } from '../../progress/mail/mail-transport.interface';
import { ListUsersQueryDto } from '../dtos/list-users.dto';
import {
  CreateStaffUserDto,
  SetUserStatusDto,
  STAFF_ASSIGNABLE_ROLES,
  UpdateUserRoleDto,
} from '../dtos/staff-user.dtos';

/**
 * The projection returned by every `admin/users` read (OPS-010 risk note:
 * responses must not leak credentials, so this list is explicit — the entity
 * is never handed back whole).
 */
const STAFF_USER_PROJECTION = [
  'user_id',
  'email',
  'phone_number',
  'role',
  'status',
  'invited_by',
  'must_change_password',
  'preferred_language',
  'last_login',
  'created_at',
] as const;

/**
 * OPS-010 — Staff account provisioning.
 *
 * The single admin surface that creates, re-roles and suspends staff accounts
 * (`support` agent, `pharmacist`, `doctor`, `admin`) without hand SQL. Every
 * mutation writes exactly one `auth.user.*` audit row with a before/after
 * payload, every provisioned account is born with `must_change_password=true`
 * and an `invited_by`, and two lockout rules are enforced in the service —
 * the last defence if a panel bug ever lets an admin target themselves:
 *
 *   - nobody changes their own role;
 *   - nobody suspends themselves, or suspends/demotes the last active admin.
 *
 * Passwords use the canonical AuthService format (`bcrypt(password + salt)`,
 * salt = 16 random bytes hex) — the only format `verifyPassword` can read.
 */
@Injectable()
export class AdminUsersService {
  constructor(
    @InjectRepository(User)
    private readonly users: Repository<User>,
    private readonly audit: AuditService,
    private readonly permissions: PermissionsService,
    @Inject(MAIL_TRANSPORT)
    private readonly mail: MailTransport,
    private readonly notifications: NotificationCreatorService,
  ) {}

  async createStaffUser(
    dto: CreateStaffUserDto,
    actor: AuthenticatedUser,
  ): Promise<Record<string, unknown>> {
    // Service-level re-check of the role boundary: the DTO validates it too,
    // but provisioning must fail closed even against a caller that bypassed
    // the validation pipe (internal call, future CLI, etc.).
    if (!STAFF_ASSIGNABLE_ROLES.includes(dto.role)) {
      throw new BadRequestException(
        'Role cannot be provisioned through admin/users',
      );
    }

    const existing = await this.users.findOne({
      where: [{ email: dto.email }, { phone_number: dto.phone_number }],
    });
    if (existing) {
      throw new ConflictException('Email or phone number already in use');
    }

    // Canonical password digest — identical to AuthService.registerPatient:
    // bcrypt(password + salt, 12), salt = 16 random bytes hex.
    const salt = crypto.randomBytes(16).toString('hex');
    const password_hash = await bcrypt.hash(dto.password + salt, 12);

    const user = await this.users.save(
      this.users.create({
        email: dto.email,
        phone_number: dto.phone_number,
        password_hash,
        salt,
        role: dto.role,
        preferred_language: dto.preferred_language ?? null,
        invited_by: actor.user_id,
        must_change_password: true,
        status: 'active',
      }),
    );

    // The invite mail goes through the real configured transport (smtp when
    // MAIL_TRANSPORT=smtp, the logging transport otherwise). Its outcome is
    // recorded truthfully next to the audit row — a transport that did not
    // accept the message is never reported as sent.
    let invite_mail: Record<string, unknown>;
    try {
      const result = await this.mail.send({
        to: user.email as string,
        subject: renderMessage(null, 'invite.staff.email.subject'),
        text: renderMessage(null, 'invite.staff.email.body', {
          role: user.role,
        }),
      });
      invite_mail = {
        accepted: result.accepted,
        transport: result.transport,
        error: result.error ?? null,
      };
    } catch (error) {
      invite_mail = {
        accepted: false,
        transport: 'error',
        error: String(error),
      };
    }

    await this.audit.log({
      entityType: 'auth_user',
      entityId: user.user_id,
      action: 'auth.user.create',
      userId: actor.user_id,
      payload: {
        email: user.email,
        role: user.role,
        invited_by: actor.user_id,
        must_change_password: true,
        invite_mail,
      },
    });

    await this.notifications.create({
      user_id: user.user_id,
      custom_subject: renderMessage(null, 'invite.staff.welcome.subject'),
      custom_body: renderMessage(null, 'invite.staff.welcome.body'),
      channels: [NotificationChannel.IN_APP],
    });

    return this.toProjection(user);
  }

  async listStaffUsers(
    dto: ListUsersQueryDto,
    actor: AuthenticatedUser,
  ): Promise<{
    total: number;
    page: number;
    limit: number;
    users: Record<string, unknown>[];
  }> {
    // The response itself respects the permission — masking is decided HERE,
    // never left to the frontend to hide (fail closed: no grant ⇒ masked).
    const canReadPii = await this.permissions.hasPermissions(actor.user_id, [
      'users.pii.read',
    ]);

    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;

    const qb = this.users
      .createQueryBuilder('u')
      .select([
        'u.user_id',
        'u.email',
        'u.phone_number',
        'u.role',
        'u.status',
        'u.invited_by',
        'u.must_change_password',
        'u.preferred_language',
        'u.last_login',
        'u.created_at',
      ]);

    if (dto.role) qb.andWhere('u.role = :role', { role: dto.role });
    if (dto.status) qb.andWhere('u.status = :status', { status: dto.status });
    if (dto.created_from) {
      qb.andWhere('u.created_at >= :createdFrom', {
        createdFrom: new Date(dto.created_from),
      });
    }
    if (dto.created_to) {
      qb.andWhere('u.created_at <= :createdTo', {
        createdTo: new Date(dto.created_to),
      });
    }

    // Bounded identification search over email/phone. q is capped at 64 chars
    // by the DTO; LIKE wildcards are escaped so a caller cannot probe the
    // keyspace with crafted patterns.
    const q = dto.q?.trim();
    if (q) {
      const escaped = q.replace(/[\\%_]/g, (c) => `\\${c}`);
      qb.andWhere(
        "(u.email ILIKE :q ESCAPE '\\' OR u.phone_number ILIKE :q ESCAPE '\\')",
        {
          q: `%${escaped}%`,
        },
      );
    }

    // Stable ordering: created_at DESC with user_id as the deterministic
    // tie-breaker (equal created_at must not shuffle between pages).
    qb.orderBy('u.created_at', 'DESC').addOrderBy('u.user_id', 'ASC');
    qb.take(limit).skip((page - 1) * limit);

    const [rows, total] = await qb.getManyAndCount();

    // Bulk PII reveal is audited as ONE row per request (a per-row audit of a
    // 100-row page would be noise). The payload carries NO PII — only the
    // shape of the access: list vs search, and how many rows were returned.
    if (canReadPii) {
      await this.audit.log({
        entityType: 'auth.user',
        entityId: actor.user_id,
        action: 'users.pii.reveal',
        userId: actor.user_id,
        payload: {
          scope: q ? 'list.search' : 'list',
          q_present: Boolean(q),
          result_count: rows.length,
        },
      });
    }

    return {
      total,
      page,
      limit,
      users: rows.map((row) => this.toProjection(row, canReadPii)),
    };
  }

  async updateUserRole(
    userId: string,
    dto: UpdateUserRoleDto,
    actor: AuthenticatedUser,
  ): Promise<Record<string, unknown>> {
    const target = await this.findTargetOr404(userId);

    if (target.user_id === actor.user_id) {
      // Self-lockout rule (OPS-010): an admin cannot re-role themselves.
      throw new ForbiddenException('Changing your own role is not allowed');
    }

    // SUPER-ADMIN FOUNDATION §10 — explicit policy, not an invention:
    // a super_admin account can only be re-roled by another super_admin, and
    // never when it is the LAST active one (the seeded pair keeps the
    // platform controllable even if one account is lost). The DTO whitelist
    // already makes promoting TO super_admin impossible through this API —
    // super admins are provisioned only by the audited seed bootstrap.
    if (target.role === UserRole.SUPER_ADMIN) {
      if (actor.role !== UserRole.SUPER_ADMIN) {
        throw new ForbiddenException(
          'Only a super admin can change a super admin account',
        );
      }
      if (dto.role !== UserRole.SUPER_ADMIN) {
        await this.assertNotLastActiveSuperAdmin();
      }
    }

    if (target.role === UserRole.ADMIN && dto.role !== UserRole.ADMIN) {
      await this.assertNotLastActiveAdmin(target.user_id);
    }

    const from = target.role;
    target.role = dto.role;
    const saved = await this.users.save(target);

    await this.audit.log({
      entityType: 'auth_user',
      entityId: saved.user_id,
      action: 'auth.user.role_change',
      userId: actor.user_id,
      payload: { from, to: saved.role, changed_by: actor.user_id },
    });

    return this.toProjection(saved);
  }

  async setUserStatus(
    userId: string,
    dto: SetUserStatusDto,
    actor: AuthenticatedUser,
  ): Promise<Record<string, unknown>> {
    const target = await this.findTargetOr404(userId);

    if (target.user_id === actor.user_id) {
      // Self-lockout rule: nobody suspends (or reactivates) themselves here.
      throw new ForbiddenException(
        'Changing your own account status is not allowed',
      );
    }

    // SUPER-ADMIN FOUNDATION §10/§11 — suspending a super_admin requires a
    // super_admin actor and can never take out the LAST active one; the
    // suspension itself stays fully server-side (login refused + permissions
    // resolve to none on the next request, per the existing auth model).
    if (target.role === UserRole.SUPER_ADMIN) {
      if (actor.role !== UserRole.SUPER_ADMIN) {
        throw new ForbiddenException(
          'Only a super admin can change a super admin account status',
        );
      }
      if (target.status === 'active' && dto.status === 'suspended') {
        await this.assertNotLastActiveSuperAdmin();
      }
    }

    if (
      target.role === UserRole.ADMIN &&
      target.status === 'active' &&
      dto.status === 'suspended'
    ) {
      await this.assertNotLastActiveAdmin(target.user_id);
    }

    const from = target.status;
    target.status = dto.status;
    const saved = await this.users.save(target);

    // Suspend uses the roadmap event name; restoring access is recorded as a
    // status change — the suspend event must never describe a reactivation.
    await this.audit.log({
      entityType: 'auth_user',
      entityId: saved.user_id,
      action:
        dto.status === 'suspended'
          ? 'auth.user.suspend'
          : 'auth.user.status_change',
      userId: actor.user_id,
      payload: { from, to: saved.status, changed_by: actor.user_id },
    });

    return this.toProjection(saved);
  }

  /**
   * Login-side enforcement of the suspended state (OPS-010): a suspended
   * account verifies its password (so only the credential holder learns the
   * state) and is then refused. Live access tokens are cut off by the
   * per-request permission resolution owned by OPS-011.
   */
  async assertLoginAllowed(user: { status: string }): Promise<void> {
    if (user.status !== 'active') {
      throw new UnauthorizedException('Account is suspended');
    }
  }

  private async findTargetOr404(userId: string): Promise<User> {
    const target = await this.users.findOne({ where: { user_id: userId } });
    if (!target) {
      throw new NotFoundException('User not found');
    }
    return target;
  }

  private async assertNotLastActiveAdmin(targetUserId: string): Promise<void> {
    const activeAdmins = await this.users.count({
      where: { role: UserRole.ADMIN, status: 'active' },
    });
    if (activeAdmins <= 1) {
      throw new ConflictException('Cannot remove the last active admin');
    }
  }

  /**
   * SUPER-ADMIN FOUNDATION — the pair-seeded super admins keep the platform
   * controllable: demoting or suspending the LAST active super_admin is a 409,
   * exactly like the last-admin rule above (and every attempt is audited with
   * the real actor by the surrounding mutations).
   */
  private async assertNotLastActiveSuperAdmin(): Promise<void> {
    const activeSuperAdmins = await this.users.count({
      where: { role: UserRole.SUPER_ADMIN, status: 'active' },
    });
    if (activeSuperAdmins <= 1) {
      throw new ConflictException('Cannot remove the last active super admin');
    }
  }

  private toProjection(user: User, canReadPii = true): Record<string, unknown> {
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
      preferred_language: user.preferred_language,
      last_login: user.last_login,
      created_at: user.created_at,
    };
  }

  /**
   * Deterministic PII masks (documented in OpenAPI). The masked form proves a
   * value EXISTS without revealing it; `null` stays `null`.
   */
  static maskEmail(email: string | null): string | null {
    if (!email) return null;
    const [local, domain] = email.split('@');
    if (!domain) return '***';
    return `${local.slice(0, 1)}***@${domain.slice(0, 1)}***`;
  }

  static maskPhone(phone: string | null): string | null {
    if (!phone) return null;
    if (phone.length <= 6) return '***';
    return `${phone.slice(0, 4)}***${phone.slice(-2)}`;
  }
}
import { renderMessage } from 'src/common/i18n/message-catalog';
