import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { MedicalAuditLog } from '../../entities/audit/medical-audit-log.entity';
import { User } from '../../entities/auth/user.entity';
import { UserVerificationToken } from '../../entities/auth/user-verification-token.entity';
import { AuthModule } from '../auth/auth.module';
import { SecurityModule } from '../security/security.module';
import { AccountDataController } from './controllers/accountData.controller';
import { DeviceRegistrationController } from './controllers/deviceRegistration.controller';
import { DataExportJob } from './entities/data-export-job.entity';
import { DevicePrincipal } from './entities/device-principal.entity';
import { AccountEraseService } from './services/accountErase.service';
import { DataExportService } from './services/dataExport.service';
import { DataInventoryService } from './services/dataInventory.service';
import { DevicePrincipalService } from './services/devicePrincipal.service';

/**
 * Account data portability: who this installation is, what the server holds,
 * a CSV of it, and its permanent removal.
 *
 * One module on purpose — inventory, export and erasure must not be able to
 * disagree about which rows belong to the caller, and they cannot while they
 * share `DataInventoryService`.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      DevicePrincipal,
      DataExportJob,
      User,
      UserVerificationToken,
      MedicalAuditLog,
    ]),
    SecurityModule,
    // InstallOrJwtGuard injects JwtAccessGuard, which AuthModule provides.
    AuthModule,
  ],
  controllers: [AccountDataController, DeviceRegistrationController],
  providers: [
    DevicePrincipalService,
    DataInventoryService,
    DataExportService,
    AccountEraseService,
  ],
  exports: [DevicePrincipalService, DataInventoryService],
})
export class AccountDataModule {}
