import { Module } from '@nestjs/common';
import { EncryptionService } from './services/encryption.service';
import { RlsInitializerService } from './services/rls-initializer.service';

@Module({
  providers: [EncryptionService, RlsInitializerService],
  exports: [EncryptionService],
})
export class SecurityModule {}
