import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EncryptionService } from './services/encryption.service';
import { RlsInitializerService } from './services/rls-initializer.service';
import { IdempotencyMiddleware } from './security.middleware';
import { ApiIdempotencyKey } from '../../entities/public/idempotency-key.entity';

/**
 * SecurityModule.
 *
 * Provides:
 *   - EncryptionService (AES-GCM)
 *   - RlsInitializerService (DB row-level-security bootstrap)
 *   - IdempotencyMiddleware (STAB-12 wiring; applied in app.module
 *     only on idempotent mutation routes)
 */
@Module({
  imports: [TypeOrmModule.forFeature([ApiIdempotencyKey])],
  providers: [EncryptionService, RlsInitializerService, IdempotencyMiddleware],
  exports: [EncryptionService, IdempotencyMiddleware, ApiIdempotencyKey],
})
export class SecurityModule {}

export { IdempotencyMiddleware };
