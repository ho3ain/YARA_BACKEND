import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { Doctor } from '../../entities/user-profiles/doctor.entity';
import { Pharmacist } from '../../entities/user-profiles/pharmacist.entity';
import { Pharmacy } from '../../entities/pharmacy/pharmacy.entity';
import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { NotificationModule } from '../notification/notification.module';
import { AdminVerificationController } from './controllers/adminVerification.controller';
import { AdminVerificationService } from './services/adminVerification.service';

/**
 * OPS-014 — the professionals' verification queue (`admin/verifications`).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([Doctor, Pharmacy, Pharmacist]),
    AuditModule,
    AuthModule,
    NotificationModule,
  ],
  controllers: [AdminVerificationController],
  providers: [AdminVerificationService],
})
export class AdminVerificationModule {}
