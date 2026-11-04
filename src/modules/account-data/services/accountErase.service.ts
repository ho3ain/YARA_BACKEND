import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';

import { MedicalAuditLog } from '../../../entities/audit/medical-audit-log.entity';
import { User } from '../../../entities/auth/user.entity';
import { ERASE_CONFIRM_PHRASE } from '../dto/erase-account-data.dto';
import { DataInventoryService } from './dataInventory.service';
import { VerificationChallengeService } from '../../security/services/verificationChallenge.service';
import { AuthService } from '../../auth/auth.service';

/**
 * Permanent erasure of everything the server holds about one account.
 *
 * Ordering is the whole design. Deleting `auth.users` alone would rely on every
 * historical table having an `ON DELETE CASCADE` back to it, and some do not
 * (a few older tables reference only a patient). So:
 *
 *   1. count what exists (the same inventory the export and the privacy screen
 *      use, so the numbers the user confirmed are the numbers that go),
 *   2. inside ONE transaction: delete the inventory tables by their ownership
 *      column, then the account's own patient rows, then the user row,
 *   3. re-count afterwards and fail loudly if anything survived — a silent
 *      leftover would be a privacy incident we would never learn about, so the
 *      residual count is an error, not a warning.
 *
 * Authorisation is deliberately heavier than a normal authenticated call:
 * a current password when the account has one, otherwise a single-use email
 * challenge. Both prove the person, not just the device.
 *
 * Irreversible by design: no soft-delete flag, no grace period, because the
 * product promises erasure rather than hiding.
 */
@Injectable()
export class AccountEraseService {
  private readonly logger = new Logger(AccountEraseService.name);

  constructor(
    private readonly inventory: DataInventoryService,
    private readonly dataSource: DataSource,
    @InjectRepository(User)
    private readonly users: Repository<User>,
    @InjectRepository(MedicalAuditLog)
    private readonly audit: Repository<MedicalAuditLog>,
    private readonly challenges: VerificationChallengeService,
    private readonly auth: AuthService,
  ) {}

  async preview(userId: string): Promise<{
    tables: Array<{ table: string; row_count: number }>;
    total_rows: number;
    scope: string[];
  }> {
    const owners = await this.inventory.resolveOwners(userId);
    const entries = await this.inventory.counts(owners);

    return {
      tables: entries.map((entry) => ({
        table: `${entry.schema}.${entry.table}`,
        row_count: entry.row_count,
      })),
      total_rows: entries.reduce((sum, entry) => sum + entry.row_count, 0),
      // Stated, so the UI can say what "everything" means for this account.
      scope: [
        'پروفایل و سوژه‌های سلامت',
        'داروها، برنامه‌ها و ثبت مصرف',
        'اندازه‌گیری‌ها و علائم',
        'فعالیت‌ها و روتین‌ها',
        'یادآوری‌ها و رخدادها',
        'اعلان‌ها و تنظیمات اعلان',
        'گفتگوها و اشتراک‌گذاری‌ها',
        'رضایت‌ها، نشست‌ها و دستگاه‌ها',
      ],
    };
  }

  async erase(
    userId: string,
    input: {
      confirm_text: string;
      password?: string;
      challenge_verifier?: string;
    },
  ): Promise<{
    deleted: Array<{ table: string; row_count: number }>;
    total_rows: number;
  }> {
    if (input.confirm_text !== ERASE_CONFIRM_PHRASE) {
      throw new BadRequestException({ code: 'CONFIRMATION_TEXT_MISMATCH' });
    }

    const user = await this.users.findOne({ where: { user_id: userId } });
    if (!user) throw new UnauthorizedException({ code: 'ACCOUNT_NOT_FOUND' });

    await this.assertSecondFactor(user, input);

    const owners = await this.inventory.resolveOwners(userId);
    const before = await this.inventory.counts(owners);
    const statements = await this.inventory.deleteStatements(owners);

    await this.dataSource.transaction(async (manager) => {
      for (const statement of statements) {
        await manager.query(statement.sql, statement.params);
      }
      await manager.query(
        `DELETE FROM user_profiles.patients WHERE user_id = $1`,
        [userId],
      );
      await manager.query(`DELETE FROM auth.users WHERE user_id = $1`, [
        userId,
      ]);
    });

    const residual = await this.inventory.counts(owners);
    if (residual.length > 0) {
      const left = residual.map(
        (row) => `${row.schema}.${row.table}=${row.row_count}`,
      );
      this.logger.error(
        `erasure left rows behind for ${userId}: ${left.join(', ')}`,
      );
      throw new ForbiddenException({
        code: 'ERASE_INCOMPLETE',
        detail: left,
        message:
          'Some rows could not be removed; an administrator must finish the erasure',
      });
    }

    try {
      await this.audit.save(
        this.audit.create({
          entity_type: 'account',
          entity_id: userId,
          action: 'account.data_erased',
          performed_by: userId,
          payload: {
            tables: before.length,
            total_rows: before.reduce((sum, row) => sum + row.row_count, 0),
          },
        }),
      );
    } catch (error) {
      this.logger.error(
        `erasure audit write failed: ${(error as Error).message}`,
      );
    }

    return {
      deleted: before.map((entry) => ({
        table: `${entry.schema}.${entry.table}`,
        row_count: entry.row_count,
      })),
      total_rows: before.reduce((sum, entry) => sum + entry.row_count, 0),
    };
  }

  /** Password if the account has one; otherwise the email challenge. Never neither. */
  private async assertSecondFactor(
    user: User,
    input: { password?: string; challenge_verifier?: string },
  ): Promise<void> {
    if (user.password_hash && input.password) {
      // Deliberately `AuthService.verifyPassword` rather than a local `bcrypt.compare`:
      // the stored digest covers `password + salt`, and an isolated comparison of the
      // bare password is what made this second factor impossible to satisfy — a correct
      // password answered 401, and the erasure request died there.
      const ok = await this.auth.verifyPassword(user, input.password);
      if (!ok) throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS' });
      return;
    }

    if (input.challenge_verifier) {
      await this.challenges.consumeVerifier(
        user.user_id,
        'account_erase',
        input.challenge_verifier,
      );
      return;
    }

    throw new ForbiddenException({
      code: 'SECOND_FACTOR_REQUIRED',
      hint: user.password_hash ? 'password' : 'email_challenge',
    });
  }
}
