import { ProviderAuthorityService } from './services/provider-authority.service';
import { ProfessionalAuthorityGuard } from './guards/professional-authority.guard';
import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EncryptionService } from './services/encryption.service';
import { RlsInitializerService } from './services/rls-initializer.service';
import { RlsContextService } from './services/rls-context.service';
import { RequestActorContextInterceptor } from './interceptors/request-actor-context.interceptor';
import { VerificationChallengeService } from './services/verificationChallenge.service';
import { IdempotencyRetentionService } from './services/idempotency-retention.service';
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
    ProviderAuthorityService,
    ProfessionalAuthorityGuard,
    EncryptionService,
    RlsInitializerService,
    RlsContextService,
    // Binds the authenticated actor to the request's async execution so that
    // transaction-scoped RLS context can be applied where the query runs
    // (RLS-CTX-01). Registered globally: every HTTP handler benefits and
    // handlers without a user simply have no actor bound.
    { provide: APP_INTERCEPTOR, useClass: RequestActorContextInterceptor },
    IdempotencyMiddleware,
    VerificationChallengeService,
    AppLockService,
    // Q14/DR-12: 90-day idempotency key retention purge (daily cron).
    IdempotencyRetentionService,
  ],
  exports: [
    ProviderAuthorityService,
    ProfessionalAuthorityGuard,
    EncryptionService,
    RlsContextService,
    IdempotencyMiddleware,
    VerificationChallengeService,
    AppLockService,
    TypeOrmModule,
  ],
})
export class SecurityModule {}

export { IdempotencyMiddleware };
