import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { createHash } from 'crypto';

import { User } from '../../../entities/auth/user.entity';
import { UserSession } from '../../../entities/auth/user-session.entity';
import { UserVerificationToken } from '../../../entities/auth/user-verification-token.entity';
import { AuditService } from '../../audit/services/audit.service';
import { AuthService } from '../../auth/auth.service';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { passwordPolicyViolation } from '../../auth/password-policy';
import {
  ChangePasswordDto,
  CompletePasswordResetDto,
} from '../dtos/password.dtos';

const PASSWORD_RESET_PURPOSE = 'PASSWORD_RESET';

export type PasswordActorContext = {
  ip?: string;
  correlationId?: string;
};

/**
 * Self-service password change and public reset completion.
 *
 * AuditService is injected here, not into AuthService: AuditModule already
 * imports AuthModule, so the reverse injection would cycle. The mutation and
 * the success audit share one transaction. A denial is audited only when a
 * real user id is known, and the row commits outside the rolled-back mutation.
 */
@Injectable()
export class AccountPasswordService {
  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
  ) {}

  async changePassword(
    actor: AuthenticatedUser,
    dto: ChangePasswordDto,
    ctx?: PasswordActorContext,
  ): Promise<{ changed: true; sessions_revoked: number }> {
    try {
      return await this.dataSource.transaction(async (manager) => {
        const users = manager.getRepository(User);
        const user = await users.findOne({ where: { user_id: actor.user_id } });
        if (!user) {
          throw new UnauthorizedException('User not found');
        }
        if (user.status !== 'active') {
          throw new UnauthorizedException({
            message: 'Account is suspended',
            error_code: 'AUTH.ACCOUNT_SUSPENDED',
          });
        }
        const currentOk = await this.auth.verifyPassword(
          user,
          dto.current_password,
        );
        if (!currentOk) {
          throw new UnauthorizedException({
            message: 'Current password is incorrect',
            error_code: 'AUTH.CURRENT_PASSWORD_INVALID',
          });
        }
        this.assertNewPassword(dto.password, dto.password_confirmation);
        if (await this.auth.verifyPassword(user, dto.password)) {
          throw new BadRequestException({
            message: 'AUTH.PASSWORD_UNCHANGED',
            error_code: 'AUTH.PASSWORD_UNCHANGED',
          });
        }
        await this.auth.setPassword(user, dto.password, manager);
        const deleted = await manager
          .getRepository(UserSession)
          .delete({ user_id: user.user_id });
        const sessionsRevoked = deleted.affected ?? 0;
        await this.audit.log({
          entityType: 'auth_user',
          entityId: user.user_id,
          action: 'auth.user.password_change',
          userId: actor.user_id,
          result: 'allowed',
          payload: { sessions_revoked: sessionsRevoked },
          entityManager: manager,
          ...this.auditCtx(ctx),
        });
        return { changed: true as const, sessions_revoked: sessionsRevoked };
      });
    } catch (error) {
      await this.auditKnownDenial(
        actor.user_id,
        actor.user_id,
        'auth.user.password_change.denied',
        error,
        ctx,
      );
      throw error;
    }
  }

  async completePasswordReset(
    dto: CompletePasswordResetDto,
    ctx?: PasswordActorContext,
  ): Promise<{ changed: true; sessions_revoked: number }> {
    const tokenHash = createHash('sha256').update(dto.token).digest('hex');
    let userId: string | null = null;
    try {
      return await this.dataSource.transaction(async (manager) => {
        const tokens = manager.getRepository(UserVerificationToken);
        const row = await tokens.findOne({
          where: { token: tokenHash, purpose: PASSWORD_RESET_PURPOSE },
        });
        if (!row) {
          throw new BadRequestException({
            message: 'AUTH.RESET_TOKEN_INVALID',
            error_code: 'AUTH.RESET_TOKEN_INVALID',
          });
        }
        userId = row.user_id;
        if (row.expires_at.getTime() <= Date.now()) {
          await tokens.delete({ token_id: row.token_id });
          throw new BadRequestException({
            message: 'AUTH.RESET_TOKEN_EXPIRED',
            error_code: 'AUTH.RESET_TOKEN_EXPIRED',
          });
        }
        const users = manager.getRepository(User);
        const user = await users.findOne({ where: { user_id: row.user_id } });
        if (!user || user.status !== 'active') {
          throw new BadRequestException({
            message: 'AUTH.RESET_TOKEN_INVALID',
            error_code: 'AUTH.RESET_TOKEN_INVALID',
          });
        }
        this.assertNewPassword(dto.password, dto.password_confirmation);
        await this.auth.setPassword(user, dto.password, manager);
        await tokens.delete({
          user_id: user.user_id,
          purpose: PASSWORD_RESET_PURPOSE,
        });
        const deleted = await manager
          .getRepository(UserSession)
          .delete({ user_id: user.user_id });
        const sessionsRevoked = deleted.affected ?? 0;
        await this.audit.log({
          entityType: 'auth_user',
          entityId: user.user_id,
          action: 'auth.user.password_reset.completed',
          userId: user.user_id,
          result: 'allowed',
          payload: { sessions_revoked: sessionsRevoked },
          entityManager: manager,
          ...this.auditCtx(ctx),
        });
        return { changed: true as const, sessions_revoked: sessionsRevoked };
      });
    } catch (error) {
      if (userId) {
        await this.auditKnownDenial(
          userId,
          userId,
          'auth.user.password_reset.completed.denied',
          error,
          ctx,
        );
      }
      throw error;
    }
  }

  private assertNewPassword(password: string, confirmation: string): void {
    if (password !== confirmation) {
      throw new BadRequestException({
        message: 'AUTH.PASSWORD_CONFIRM_MISMATCH',
        error_code: 'AUTH.PASSWORD_CONFIRM_MISMATCH',
      });
    }
    const violation = passwordPolicyViolation(password);
    if (violation) {
      throw new BadRequestException({
        message: violation,
        error_code: violation,
      });
    }
  }

  private async auditKnownDenial(
    entityId: string,
    actorId: string,
    action: string,
    error: unknown,
    ctx?: PasswordActorContext,
  ): Promise<void> {
    if (
      !(error instanceof UnauthorizedException) &&
      !(error instanceof BadRequestException)
    ) {
      return;
    }
    const body = (error.getResponse?.() ?? {}) as { error_code?: string };
    await this.audit.log({
      entityType: 'auth_user',
      entityId,
      action,
      userId: actorId,
      result: 'denied',
      payload: { error_code: body.error_code ?? error.name },
      ...this.auditCtx(ctx),
    });
  }

  private auditCtx(ctx?: PasswordActorContext) {
    return {
      ...(ctx?.ip ? { ip: ctx.ip.slice(0, 64) } : {}),
      ...(ctx?.correlationId
        ? { correlationId: ctx.correlationId.slice(0, 64) }
        : {}),
    };
  }
}
