import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EncryptionService } from './services/encryption.service';
import { RlsInitializerService } from './services/rls-initializer.service';
import { VerificationChallengeService } from './services/verificationChallenge.service';
import { AppLockService } from './services/appLock.service';
import { AppLockController } from './controllers/appLock.controller';
import { IdempotencyMiddleware } from './security.middleware';
import { ApiIdempotencyKey } from '../../entities/public/idempotency-key.entity';
import { User } from '../../entities/auth/user.entity';
import { UserSession } from '../../entities/auth/user-session.entity';
import { UserVerificationToken } from '../../entities/auth/user-verification-token.entity';
import { UserSecuritySettings } from '../../entities/auth/user-security-settings.entity';

/**
 * SecurityModule.
 *
 * Provides:
 *   - EncryptionService (AES-GCM)
 *   - RlsInitializerService (DB row-level-security bootstrap)
 *   - IdempotencyMiddleware (STAB-12 wiring; applied in app.module
 *     only on idempotent mutation routes)
 *   - VerificationChallengeService (SET-010/SET-002): an emailed, single-use
 *     proof of the person, shared by PIN recovery and account erasure — one
 *     mechanism, so a weakness found in one is a weakness found in both and
 *     fixed once
 *   - AppLockService + /account/app-lock (SET-010): the account-visible half of
 *     the app lock. The PIN never enters this process.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      ApiIdempotencyKey,
      User,
      UserSession,
      UserVerificationToken,
      UserSecuritySettings,
    ]),
    // MAIL_TRANSPORT comes from MailModule, which is @Global().
  ],
  controllers: [AppLockController],
  providers: [
    EncryptionService,
    RlsInitializerService,
    IdempotencyMiddleware,
    VerificationChallengeService,
    AppLockService,
  ],
  exports: [
    EncryptionService,
    IdempotencyMiddleware,
    VerificationChallengeService,
    AppLockService,
    TypeOrmModule,
  ],
})
export class SecurityModule {}

export { IdempotencyMiddleware };
