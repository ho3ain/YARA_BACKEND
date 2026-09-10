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
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { NotificationCreatorService } from '../../notification/services/notificationCreator.service';
import { NotificationChannel } from '../../notification/enums/notification-channel.enum';
import { MAIL_TRANSPORT } from '../../progress/mail/mail-transport.interface';
import type { MailTransport } from '../../progress/mail/mail-transport.interface';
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
      throw new BadRequestException('Role cannot be provisioned through admin/users');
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
        subject: 'YARA Operations Platform — دعوت‌نامه همکاری',
        text:
          `حساب کاری شما ساخته شد. نقش: ${user.role}. ` +
          'رمز عبور اولیه توسط مدیر سیستم برای شما ارسال شده و باید در اولین ورود تغییر کند.',
      });
      invite_mail = {
        accepted: result.accepted,
        transport: result.transport,
        error: result.error ?? null,
      };
    } catch (error) {
      invite_mail = { accepted: false, transport: 'error', error: String(error) };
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
      custom_subject: 'به YARA خوش آمدید',
      custom_body:
        'حساب کاری شما ساخته شد. رمز عبور اولیه باید در اولین ورود تغییر کند.',
      channels: [NotificationChannel.IN_APP],
    });

    return this.toProjection(user);
  }

  async listStaffUsers(
    limit: number,
    offset: number,
  ): Promise<{ total: number; users: Record<string, unknown>[] }> {
    const [rows, total] = await this.users.findAndCount({
      select: [...STAFF_USER_PROJECTION],
      order: { created_at: 'DESC' },
      take: limit,
      skip: offset,
    });

    return { total, users: rows.map((row) => this.toProjection(row)) };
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
      throw new ForbiddenException('Changing your own account status is not allowed');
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
      action: dto.status === 'suspended' ? 'auth.user.suspend' : 'auth.user.status_change',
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
  async assertLoginAllowed(user: {
    status: string;
  }): Promise<void> {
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

  private toProjection(user: User): Record<string, unknown> {
    return {
      user_id: user.user_id,
      email: user.email,
      phone_number: user.phone_number,
      role: user.role,
      status: user.status,
      invited_by: user.invited_by,
      must_change_password: user.must_change_password,
      preferred_language: user.preferred_language,
      last_login: user.last_login,
      created_at: user.created_at,
    };
  }
}
