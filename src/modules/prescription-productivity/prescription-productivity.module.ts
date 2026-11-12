import { SecurityModule } from '../security/security.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { PrescriptionTemplate } from '../../entities/prescription/prescription-template.entity';
import { PharmacistFavoriteMedication } from '../../entities/prescription/pharmacist-favorite-medication.entity';
import { Medication } from '../../entities/medication/medication.entity';

import { AuditModule } from '../audit/audit.module';
import { PrescriptionModule } from '../prescription/prescription.module';

import { PharmacistPrescriptionTemplateController } from './controllers/pharmacistPrescriptionTemplate.controller';
import { PharmacistFavoriteMedicationController } from './controllers/pharmacistFavoriteMedication.controller';
import { PrescriptionTemplateService } from './services/prescriptionTemplate.service';
import { FavoriteMedicationService } from './services/favoriteMedication.service';

/**
 * PrescriptionProductivityModule — QUICK PRESCRIPTION.
 *
 * A separate, additive module for the pharmacist-owned productivity data behind
 * the faster create-prescription flow (templates + favorite medications). It is
 * deliberately NOT folded into PrescriptionModule: the prescription lifecycle
 * (create / transition / search / refill) stays untouched, so this feature
 * cannot change existing prescription business rules (§5, §17, §34).
 *
 * Reused, never duplicated (§10):
 *  - PharmacistContextService from PrescriptionModule — the canonical
 *    user_id → pharmacist_id (+ pharmacy scope) resolution (PRE-002)
 *  - AuditService — the same audited trail convention as prescription create
 *  - the real Medication catalog entity — templates and favorites may only
 *    reference medication rows that exist
 */
@Module({
  imports: [
    SecurityModule,
    TypeOrmModule.forFeature([
      PrescriptionTemplate,
      PharmacistFavoriteMedication,
      Medication,
    ]),
    AuditModule,
    PrescriptionModule,
  ],
  controllers: [
    PharmacistPrescriptionTemplateController,
    PharmacistFavoriteMedicationController,
  ],
  providers: [PrescriptionTemplateService, FavoriteMedicationService],
  exports: [PrescriptionTemplateService, FavoriteMedicationService],
})
export class PrescriptionProductivityModule {}
