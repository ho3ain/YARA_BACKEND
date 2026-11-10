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
    AuthModule,
    AuditModule,
    TypeOrmModule.forFeature([
      User,
      Doctor,
      Pharmacist,
      PharmacistServiceProfile,
      PublicProfessional,
      ProfessionalMedia,
    ]),
  ],
  controllers: [ProfessionalOwnerController, ProfessionalPublicController],
  providers: [ProfessionalService],
})
export class ProfessionalModule {}
