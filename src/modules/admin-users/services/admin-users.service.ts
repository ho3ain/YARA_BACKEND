import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';

import { User } from '../../../entities/auth/user.entity';
import { UserSession } from '../../../entities/auth/user-session.entity';
import { UserVerificationToken } from '../../../entities/auth/user-verification-token.entity';
import { AuditService } from '../../audit/services/audit.service';
import { PermissionsService } from '../../auth/services/permissions.service';
import { UserRole } from '../../auth/enums/user-role.enum';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { passwordPolicyViolation } from '../../auth/password-policy';
import { NotificationCreatorService } from '../../notification/services/notificationCreator.service';
import { NotificationChannel } from '../../notification/enums/notification-channel.enum';
import { MAIL_TRANSPORT } from '../../progress/mail/mail-transport.interface';
import type { MailTransport } from '../../progress/mail/mail-transport.interface';
import { renderMessage } from '../../../common/i18n/message-catalog';
import { ListUsersQueryDto } from '../dtos/list-users.dto';
import {
  CreateStaffUserDto,
  SetUserStatusDto,
  STAFF_ASSIGNABLE_ROLES,
  UpdateUserRoleDto,
} from '../dtos/staff-user.dtos';

/** Request context copied onto the audit row. Never taken from the body. */
export type AdminActorContext = {
  ip?: string;
  correlationId?: string;
};

const PASSWORD_RESET_PURPOSE = 'PASSWORD_RESET';
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;

type MutationRepos = {
  users: Repository<User>;
  sessions?: Repository<UserSession>;
  tokens?: Repository<UserVerificationToken>;
  manager?: EntityManager;
};

type MailOutcome = {
  accepted: boolean;
  transport: string | null;
  error: string | null;
};

/**
 * OPS-010 — Staff account provisioning, plus the access-management upgrades
 * (names, suspend reason, denial audit, password reset, temporary password).
 *
 * Responses never include password_hash, salt, a reset token, or the previous
 * password. A newly issued temporary password is returned once, only from
 * `issueTemporaryPassword`, and is not written to the audit payload.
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
    @InjectDataSource()
    private readonly dataSource: DataSource,
    @Optional()
    @InjectRepository(UserSession)
    private readonly sessions?: Repository<UserSession>,
    @Optional()
    @InjectRepository(UserVerificationToken)
    private readonly tokens?: Repository<UserVerificationToken>,
  ) {}

  async createStaffUser(
    dto: CreateStaffUserDto,
    actor: AuthenticatedUser,
    ctx?: AdminActorContext,
  ): Promise<Record<string, unknown>> {
    if (!STAFF_ASSIGNABLE_ROLES.includes(dto.role)) {
      throw new BadRequestException({
        message: 'Role cannot be provisioned through admin/users',
        error_code: 'AUTH.ROLE_NOT_ALLOWED',
      });
    }
    this.assertCreateIdentity(dto);

    const existing = await this.users.findOne({
      where: [{ email: dto.email }, { phone_number: dto.phone_number }],
    });
    if (existing) {
      await this.auditDenial({
        action: 'auth.user.create.denied',
        entityId: existing.user_id,
        actorId: actor.user_id,
        payload: { reason: 'duplicate_account' },
        ctx,
      });
      throw new ConflictException({
        message: 'Email or phone number already in use',
        error_code: 'AUTH.DUPLICATE_ACCOUNT',
      });
    }

    const salt = crypto.randomBytes(16).toString('hex');
    const password_hash = await bcrypt.hash(dto.password + salt, 12);
    let invite_mail: MailOutcome = {
      accepted: false,
      transport: null,
      error: 'not attempted',
    };

    const user = await this.withMutation(async ({ users, manager }) => {
      const saved = await users.save(
        users.create({
          email: dto.email,
          phone_number: dto.phone_number,
          first_name: dto.first_name.trim(),
          last_name: dto.last_name.trim(),
          password_hash,
          salt,
          role: dto.role,
          preferred_language: dto.preferred_language ?? null,
          invited_by: actor.user_id,
          must_change_password: true,
          status: 'active',
        }),
      );
      invite_mail = await this.sendInvite(saved);
      await this.audit.log({
        entityType: 'auth_user',
        entityId: saved.user_id,
        action: 'auth.user.create',
        userId: actor.user_id,
        result: 'allowed',
        payload: {
          email: saved.email,
          role: saved.role,
          invited_by: actor.user_id,
          must_change_password: true,
          name_recorded: true,
          invite_mail,
        },
        ...this.auditCtx(ctx, manager),
      });
      return saved;
    });

    const notification = await this.sendInApp(
      user.user_id,
      renderMessage(user.preferred_language, 'invite.staff.welcome.subject'),
      renderMessage(user.preferred_language, 'invite.staff.welcome.body'),
    );

    return {
      ...this.toProjection(user),
      invite_mail,
      notification,
    };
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
    const canReadPii = await this.permissions.hasPermissions(actor.user_id, [
      'users.pii.read',
    ]);

    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;
    const sortColumn = {
      created_at: 'u.created_at',
      email: 'u.email',
      last_login: 'u.last_login',
      role: 'u.role',
      status: 'u.status',
    }[dto.sort ?? 'created_at'];
    const direction = dto.order === 'asc' ? 'ASC' : 'DESC';

    const qb = this.users
      .createQueryBuilder('u')
      .select([
        'u.user_id',
        'u.email',
        'u.phone_number',
        'u.first_name',
        'u.last_name',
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

    const q = dto.q?.trim();
    if (q) {
      // PostgreSQL standard_conforming_strings requires a single-character
      // ESCAPE literal. Bound patterns still escape backslash, percent and underscore.
      const escaped = q.replace(/[\\%_]/g, (c) => `\\${c}`);
      const like = "ILIKE :q ESCAPE '\\'";
      qb.andWhere(
        `(u.email ${like}
          OR u.phone_number ${like}
          OR u.first_name ${like}
          OR u.last_name ${like}
          OR (COALESCE(u.first_name, '') || ' ' || COALESCE(u.last_name, '')) ${like}
          OR EXISTS (
            SELECT 1 FROM user_profiles.patients p
            WHERE p.user_id = u.user_id
              AND (p.first_name ${like}
                OR p.last_name ${like}
                OR (p.first_name || ' ' || p.last_name) ${like})
          )
          OR EXISTS (
            SELECT 1 FROM user_profiles.pharmacists ph
            WHERE ph.user_id = u.user_id
              AND (ph.first_name ${like}
                OR ph.last_name ${like}
                OR (ph.first_name || ' ' || ph.last_name) ${like})
          )
          OR EXISTS (
            SELECT 1 FROM user_profiles.doctors d
            WHERE d.user_id = u.user_id
              AND (d.first_name ${like}
                OR d.last_name ${like}
                OR (d.first_name || ' ' || d.last_name) ${like})
          )
          OR EXISTS (
            SELECT 1 FROM user_profiles.caregivers c
            WHERE c.user_id = u.user_id
              AND (c.first_name ${like}
                OR c.last_name ${like}
                OR (c.first_name || ' ' || c.last_name) ${like})
          ))`,
        { q: `%${escaped}%` },
      );
    }

    qb.orderBy(sortColumn, direction).addOrderBy('u.user_id', 'ASC');
    qb.take(limit).skip((page - 1) * limit);

    const [rows, total] = await qb.getManyAndCount();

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
    ctx?: AdminActorContext,
  ): Promise<Record<string, unknown>> {
    const target = await this.findTargetOr404(userId);

    if (target.user_id === actor.user_id) {
      await this.auditDenial({
        action: 'auth.user.role_change.denied',
        entityId: target.user_id,
        actorId: actor.user_id,
        payload: { reason: 'self_lockout' },
        ctx,
      });
      throw new ForbiddenException('Changing your own role is not allowed');
    }

    if (
      target.role === UserRole.SUPER_ADMIN &&
      actor.role !== UserRole.SUPER_ADMIN
    ) {
      await this.auditDenial({
        action: 'auth.user.role_change.denied',
        entityId: target.user_id,
        actorId: actor.user_id,
        payload: { reason: 'super_admin_actor_required' },
        ctx,
      });
      throw new ForbiddenException(
        'Only a super admin can change a super admin account',
      );
    }

    if (target.role === UserRole.ADMIN && dto.role !== UserRole.ADMIN) {
      try {
        await this.assertNotLastActiveAdmin(target.user_id);
      } catch (error) {
        await this.auditDenial({
          action: 'auth.user.role_change.denied',
          entityId: target.user_id,
          actorId: actor.user_id,
          payload: { reason: 'last_active_admin' },
          ctx,
        });
        throw error;
      }
    }

    if (
      target.role === UserRole.SUPER_ADMIN &&
      dto.role !== UserRole.SUPER_ADMIN
    ) {
      try {
        await this.assertNotLastActiveSuperAdmin();
      } catch (error) {
        await this.auditDenial({
          action: 'auth.user.role_change.denied',
          entityId: target.user_id,
          actorId: actor.user_id,
          payload: { reason: 'last_active_super_admin' },
          ctx,
        });
        throw error;
      }
    }

    const from = target.role;
    const saved = await this.withMutation(async ({ users, manager }) => {
      const row = await users.findOne({ where: { user_id: target.user_id } });
      if (!row) throw new NotFoundException('User not found');
      row.role = dto.role;
      const next = await users.save(row);
      await this.audit.log({
        entityType: 'auth_user',
        entityId: next.user_id,
        action: 'auth.user.role_change',
        userId: actor.user_id,
        result: 'allowed',
        payload: { from, to: next.role, changed_by: actor.user_id },
        ...this.auditCtx(ctx, manager),
      });
      return next;
    });

    return this.toProjection(saved);
  }

  async setUserStatus(
    userId: string,
    dto: SetUserStatusDto,
    actor: AuthenticatedUser,
    ctx?: AdminActorContext,
  ): Promise<Record<string, unknown>> {
    const target = await this.findTargetOr404(userId);

    if (target.user_id === actor.user_id) {
      await this.auditDenial({
        action: 'auth.user.status_change.denied',
        entityId: target.user_id,
        actorId: actor.user_id,
        payload: { reason: 'self_lockout', requested: dto.status },
        ctx,
      });
      throw new ForbiddenException(
        'Changing your own account status is not allowed',
      );
    }

    if (target.role === UserRole.SUPER_ADMIN) {
      if (actor.role !== UserRole.SUPER_ADMIN) {
        await this.auditDenial({
          action: 'auth.user.status_change.denied',
          entityId: target.user_id,
          actorId: actor.user_id,
          payload: {
            reason: 'super_admin_actor_required',
            requested: dto.status,
          },
          ctx,
        });
        throw new ForbiddenException(
          'Only a super admin can change a super admin account status',
        );
      }
      if (target.status === 'active' && dto.status === 'suspended') {
        try {
          await this.assertNotLastActiveSuperAdmin();
        } catch (error) {
          await this.auditDenial({
            action: 'auth.user.suspend.denied',
            entityId: target.user_id,
            actorId: actor.user_id,
            payload: { reason: 'last_active_super_admin' },
            ctx,
          });
          throw error;
        }
      }
    }

    if (
      target.role === UserRole.ADMIN &&
      target.status === 'active' &&
      dto.status === 'suspended'
    ) {
      try {
        await this.assertNotLastActiveAdmin(target.user_id);
      } catch (error) {
        await this.auditDenial({
          action: 'auth.user.suspend.denied',
          entityId: target.user_id,
          actorId: actor.user_id,
          payload: { reason: 'last_active_admin' },
          ctx,
        });
        throw error;
      }
    }

    const reason = dto.reason?.trim() ?? '';
    if (dto.status === 'suspended' && reason.length < 3) {
      throw new BadRequestException({
        message: 'AUTH.STATUS_REASON_REQUIRED',
        error_code: 'AUTH.STATUS_REASON_REQUIRED',
      });
    }

    const from = target.status;
    const saved = await this.withMutation(
      async ({ users, sessions, manager }) => {
        const row = await users.findOne({ where: { user_id: target.user_id } });
        if (!row) throw new NotFoundException('User not found');
        row.status = dto.status;
        const next = await users.save(row);
        if (dto.status === 'suspended' && sessions?.delete) {
          await sessions.delete({ user_id: next.user_id });
        }
        await this.audit.log({
          entityType: 'auth_user',
          entityId: next.user_id,
          action:
            dto.status === 'suspended'
              ? 'auth.user.suspend'
              : 'auth.user.status_change',
          userId: actor.user_id,
          result: 'allowed',
          payload: {
            from,
            to: next.status,
            changed_by: actor.user_id,
            ...(reason ? { reason } : {}),
          },
          ...this.auditCtx(ctx, manager),
        });
        return next;
      },
    );

    return this.toProjection(saved);
  }

  /**
   * Secure reset: stores only the SHA-256 of a single-use token, revokes
   * sessions, and forces a password change. The raw token is emailed when a
   * transport accepts it and is never returned. SMTP acceptance is not inbox
   * delivery — the response says which transport answered.
   */
  async requestPasswordReset(
    userId: string,
    actor: AuthenticatedUser,
    ctx?: AdminActorContext,
  ): Promise<Record<string, unknown>> {
    const target = await this.findTargetOr404(userId);
    await this.assertCanMutateCredentials(
      target,
      actor,
      'auth.user.password_reset.denied',
      ctx,
    );

    if (!this.tokens?.create || !this.tokens.save) {
      throw new InternalServerErrorException(
        'Password reset token storage is not available',
      );
    }

    const token = crypto.randomBytes(32).toString('base64url');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MS);
    let sessionsRevoked: number | { state: 'NOT_AVAILABLE' } = {
      state: 'NOT_AVAILABLE',
    };

    await this.withMutation(async ({ users, sessions, tokens, manager }) => {
      const row = await users.findOne({ where: { user_id: target.user_id } });
      if (!row) throw new NotFoundException('User not found');
      row.must_change_password = true;
      await users.save(row);
      const tokenRepo = tokens ?? this.tokens;
      if (!tokenRepo?.delete || !tokenRepo.create || !tokenRepo.save) {
        throw new InternalServerErrorException(
          'Password reset token storage is not available',
        );
      }
      await tokenRepo.delete({
        user_id: row.user_id,
        purpose: PASSWORD_RESET_PURPOSE,
      });
      await tokenRepo.save(
        tokenRepo.create({
          user_id: row.user_id,
          token: tokenHash,
          purpose: PASSWORD_RESET_PURPOSE,
          expires_at: expiresAt,
        }),
      );
      if (sessions?.delete) {
        const deleted = await sessions.delete({ user_id: row.user_id });
        sessionsRevoked = deleted.affected ?? 0;
      }
      await this.audit.log({
        entityType: 'auth_user',
        entityId: row.user_id,
        action: 'auth.user.password_reset.requested',
        userId: actor.user_id,
        result: 'allowed',
        payload: {
          must_change_password: true,
          sessions_revoked: sessionsRevoked,
          expires_at: expiresAt.toISOString(),
          token_stored: 'sha256',
        },
        ...this.auditCtx(ctx, manager),
      });
    });

    const email = await this.sendResetEmail(target, token);
    const notification = target.user_id
      ? await this.sendInApp(
          target.user_id,
          renderMessage(
            target.preferred_language,
            'auth.password_reset.notice.subject',
          ),
          renderMessage(
            target.preferred_language,
            'auth.password_reset.notice.body',
          ),
        )
      : { created: false, reason: 'NO_USER' };

    return {
      ...this.toProjection(target),
      must_change_password: true,
      password_reset: {
        token_issued: true,
        sessions_revoked: sessionsRevoked,
        expires_at: expiresAt.toISOString(),
        email,
        notification,
      },
    };
  }

  /**
   * Replaces the digest, forces a change, and revokes sessions. The generated
   * password is returned once and is not audited, logged, or notified.
   */
  async issueTemporaryPassword(
    userId: string,
    actor: AuthenticatedUser,
    ctx?: AdminActorContext,
  ): Promise<Record<string, unknown>> {
    const target = await this.findTargetOr404(userId);
    await this.assertCanMutateCredentials(
      target,
      actor,
      'auth.user.temporary_password.denied',
      ctx,
    );

    const temporaryPassword = generateTemporaryPassword();
    const salt = crypto.randomBytes(16).toString('hex');
    const password_hash = await bcrypt.hash(temporaryPassword + salt, 12);
    let sessionsRevoked: number | { state: 'NOT_AVAILABLE' } = {
      state: 'NOT_AVAILABLE',
    };

    const saved = await this.withMutation(
      async ({ users, sessions, manager }) => {
        const row = await users.findOne({ where: { user_id: target.user_id } });
        if (!row) throw new NotFoundException('User not found');
        row.password_hash = password_hash;
        row.salt = salt;
        row.must_change_password = true;
        row.password_changed_at = new Date();
        row.failed_login_count = 0;
        const next = await users.save(row);
        if (sessions?.delete) {
          const deleted = await sessions.delete({ user_id: next.user_id });
          sessionsRevoked = deleted.affected ?? 0;
        }
        await this.audit.log({
          entityType: 'auth_user',
          entityId: next.user_id,
          action: 'auth.user.temporary_password.issued',
          userId: actor.user_id,
          result: 'allowed',
          payload: {
            must_change_password: true,
            sessions_revoked: sessionsRevoked,
            password_replaced: true,
          },
          ...this.auditCtx(ctx, manager),
        });
        return next;
      },
    );

    return {
      ...this.toProjection(saved),
      temporary_password: temporaryPassword,
      sessions_revoked: sessionsRevoked,
    };
  }

  async assertLoginAllowed(user: { status: string }): Promise<void> {
    if (user.status !== 'active') {
      throw new UnauthorizedException('Account is suspended');
    }
  }

  private assertCreateIdentity(dto: CreateStaffUserDto): void {
    if (!dto.first_name?.trim() || !dto.last_name?.trim()) {
      throw new BadRequestException({
        message: 'AUTH.NAME_REQUIRED',
        error_code: 'AUTH.NAME_REQUIRED',
      });
    }
    if (!dto.password_confirmation) {
      throw new BadRequestException({
        message: 'AUTH.PASSWORD_CONFIRM_REQUIRED',
        error_code: 'AUTH.PASSWORD_CONFIRM_REQUIRED',
      });
    }
    if (dto.password_confirmation !== dto.password) {
      throw new BadRequestException({
        message: 'AUTH.PASSWORD_CONFIRM_MISMATCH',
        error_code: 'AUTH.PASSWORD_CONFIRM_MISMATCH',
      });
    }
    const violation = passwordPolicyViolation(dto.password);
    if (violation) {
      throw new BadRequestException({
        message: violation,
        error_code: violation,
      });
    }
  }

  private async assertCanMutateCredentials(
    target: User,
    actor: AuthenticatedUser,
    denialAction: string,
    ctx?: AdminActorContext,
  ): Promise<void> {
    if (target.user_id === actor.user_id) {
      await this.auditDenial({
        action: denialAction,
        entityId: target.user_id,
        actorId: actor.user_id,
        payload: { reason: 'self_lockout' },
        ctx,
      });
      throw new ForbiddenException(
        'Changing your own credentials through admin/users is not allowed',
      );
    }
    if (
      target.role === UserRole.SUPER_ADMIN &&
      actor.role !== UserRole.SUPER_ADMIN
    ) {
      await this.auditDenial({
        action: denialAction,
        entityId: target.user_id,
        actorId: actor.user_id,
        payload: { reason: 'super_admin_actor_required' },
        ctx,
      });
      throw new ForbiddenException(
        'Only a super admin can change a super admin account',
      );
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
    void targetUserId;
    const activeAdmins = await this.users.count({
      where: { role: UserRole.ADMIN, status: 'active' },
    });
    if (activeAdmins <= 1) {
      throw new ConflictException('Cannot remove the last active admin');
    }
  }

  private async assertNotLastActiveSuperAdmin(): Promise<void> {
    const activeSuperAdmins = await this.users.count({
      where: { role: UserRole.SUPER_ADMIN, status: 'active' },
    });
    if (activeSuperAdmins <= 1) {
      throw new ConflictException('Cannot remove the last active super admin');
    }
  }

  private async withMutation<T>(
    work: (repos: MutationRepos) => Promise<T>,
  ): Promise<T> {
    if (this.dataSource?.transaction) {
      return this.dataSource.transaction(async (manager) =>
        work({
          users: manager.getRepository(User),
          sessions: manager.getRepository(UserSession),
          tokens: manager.getRepository(UserVerificationToken),
          manager,
        }),
      );
    }
    return work({
      users: this.users,
      sessions: this.sessions,
      tokens: this.tokens,
    });
  }

  private auditCtx(
    ctx: AdminActorContext | undefined,
    manager?: EntityManager,
  ) {
    return {
      ...(manager ? { entityManager: manager } : {}),
      ...(ctx?.ip ? { ip: ctx.ip.slice(0, 64) } : {}),
      ...(ctx?.correlationId
        ? { correlationId: ctx.correlationId.slice(0, 64) }
        : {}),
    };
  }

  private async auditDenial(params: {
    action: string;
    entityId: string;
    actorId: string;
    payload: Record<string, unknown>;
    ctx?: AdminActorContext;
  }): Promise<void> {
    await this.audit.log({
      entityType: 'auth_user',
      entityId: params.entityId,
      action: params.action,
      userId: params.actorId,
      result: 'denied',
      payload: params.payload,
      ...this.auditCtx(params.ctx),
    });
  }

  private async sendInvite(user: User): Promise<MailOutcome> {
    if (!user.email) {
      return { accepted: false, transport: null, error: 'NO_EMAIL' };
    }
    try {
      const result = await this.mail.send({
        to: user.email,
        subject: renderMessage(
          user.preferred_language,
          'invite.staff.email.subject',
        ),
        text: renderMessage(
          user.preferred_language,
          'invite.staff.email.body',
          {
            role: user.role,
          },
        ),
      });
      return {
        accepted: result.accepted === true,
        transport: result.transport ?? null,
        error: result.error ?? null,
      };
    } catch (error) {
      return {
        accepted: false,
        transport: 'error',
        error: String(error).slice(0, 300),
      };
    }
  }

  private async sendResetEmail(
    user: User,
    token: string,
  ): Promise<MailOutcome> {
    if (!user.email) {
      return { accepted: false, transport: null, error: 'NO_EMAIL' };
    }
    const link = panelResetLink(token);
    const text = [
      renderMessage(user.preferred_language, 'auth.password_reset.email.body', {
        code: token,
      }),
      link
        ? renderMessage(
            user.preferred_language,
            'auth.password_reset.email.link',
            {
              code: link,
            },
          )
        : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    try {
      const result = await this.mail.send({
        to: user.email,
        subject: renderMessage(
          user.preferred_language,
          'auth.password_reset.email.subject',
        ),
        text,
      });
      return {
        accepted: result.accepted === true,
        transport: result.transport ?? null,
        error: result.error ?? null,
      };
    } catch (error) {
      return {
        accepted: false,
        transport: 'error',
        error: String(error).slice(0, 300),
      };
    }
  }

  private async sendInApp(
    userId: string,
    subject: string,
    body: string,
  ): Promise<{ created: boolean; reason: string | null }> {
    try {
      await this.notifications.create({
        user_id: userId,
        custom_subject: subject,
        custom_body: body,
        channels: [NotificationChannel.IN_APP],
      });
      return { created: true, reason: null };
    } catch {
      return { created: false, reason: 'notification create failed' };
    }
  }

  private toProjection(user: User, canReadPii = true): Record<string, unknown> {
    return {
      user_id: user.user_id,
      email: canReadPii ? user.email : AdminUsersService.maskEmail(user.email),
      phone_number: canReadPii
        ? user.phone_number
        : AdminUsersService.maskPhone(user.phone_number),
      first_name: canReadPii
        ? (user.first_name ?? null)
        : AdminUsersService.maskName(user.first_name),
      last_name: canReadPii
        ? (user.last_name ?? null)
        : AdminUsersService.maskName(user.last_name),
      role: user.role,
      status: user.status,
      invited_by: user.invited_by,
      must_change_password: user.must_change_password,
      preferred_language: user.preferred_language,
      last_login: user.last_login,
      created_at: user.created_at,
    };
  }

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

  static maskName(name: string | null | undefined): string | null {
    if (!name) return null;
    return `${name.slice(0, 1)}***`;
  }
}

function panelResetLink(token: string): string | null {
  const raw = process.env.PANEL_PUBLIC_URL?.trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  url.pathname = '/reset-password';
  url.search = '';
  url.hash = '';
  url.searchParams.set('token', token);
  return url.toString();
}

function generateTemporaryPassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const specials = '!@#$%*-_';
  const bytes = crypto.randomBytes(24);
  let body = '';
  for (let i = 0; i < 16; i += 1) {
    body += alphabet[bytes[i] % alphabet.length];
  }
  return `A${body}a7${specials[bytes[16] % specials.length]}`;
}
