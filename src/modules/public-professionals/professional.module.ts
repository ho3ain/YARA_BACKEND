import { DirectoryOption } from './directory-option.entity';
import { DirectoryOptionsController } from './directory-options.controller';
import { DirectoryOptionsService } from './directory-options.service';
import { SecurityModule } from '../security/security.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../../entities/auth/user.entity';
import { Doctor } from '../../entities/user-profiles/doctor.entity';
import { Pharmacist } from '../../entities/user-profiles/pharmacist.entity';
import { PharmacistServiceProfile } from '../pharmacist-services/entities/pharmacist.entity';
import { AuthModule } from '../auth/auth.module';
import { AuditModule } from '../audit/audit.module';
import { PublicProfessional, ProfessionalMedia } from './professional.entity';
import { ProfessionalService } from './professional.service';
import {
  ProfessionalOwnerController,
  ProfessionalPublicController,
} from './professional.controller';
@Module({
  imports: [
    SecurityModule,
    AuthModule,
    AuditModule,
    TypeOrmModule.forFeature([
      DirectoryOption,
      User,
      Doctor,
      Pharmacist,
      PharmacistServiceProfile,
      PublicProfessional,
      ProfessionalMedia,
    ]),
  ],
  controllers: [
    DirectoryOptionsController,
    ProfessionalOwnerController,
    ProfessionalPublicController,
  ],
  providers: [ProfessionalService, DirectoryOptionsService],
})
export class ProfessionalModule {}
