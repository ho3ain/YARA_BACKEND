import { Module } from '@nestjs/common';
import { SecurityModule } from '../security/security.module';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Patient } from '../../entities/user-profiles/patient.entity';

// Controllers
import { MedicationCatalogController } from './controllers/medicationCatalog.controller';
import { PatientMedicationController } from './controllers/patientMedication.controller';
import { MedicationPlanController } from './controllers/medicationPlan.controller';
import { MedicationInventoryController } from './controllers/medicationInventory.controller';
import { MedicationIntakeController } from './controllers/medicationIntake.controller';
import { DrugInteractionController } from './controllers/drugInteraction.controller';
import { RefillRequestController } from './controllers/refillRequest.controller';
import { PharmacyMedicationController } from './controllers/pharmacyMedication.controller';
import { MedicalConditionController } from './controllers/medicalCondition.controller';

// Services
import { MedicationCatalogService } from './services/medicationCatalog.service';
import { PatientMedicationService } from './services/patientMedication.service';
import { MedicationPlanService } from './services/medicationPlan.service';
import { MedicationPlanReminderSyncService } from './services/medicationPlanReminderSync.service';
import { MedicationPlanPreviewService } from './services/medicationPlanPreview.service';
import { MedicationInventoryService } from './services/medicationInventory.service';
import { MedicationIntakeService } from './services/medicationIntake.service';
import { DrugInteractionService } from './services/drugInteraction.service';
import { RefillRequestService } from './services/refillRequest.service';
import { MedicationStreakService } from './services/medicationStreak.service';
import { MedicationDepletionService } from './services/medicationDepletion.service';
import { MedicationRefillIntelligenceService } from './services/medicationRefillIntelligence.service';
import { MedicationRefillPolicyService } from './services/medicationRefillPolicy.service';
import { MedicationAdherenceRiskService } from './services/medicationAdherenceRisk.service';
import { MedicalConditionService } from './services/medicalCondition.service';

// Entities
import { Medication } from '../../entities/medication/medication.entity';
import { MedicationCategory } from '../../entities/medication/medication-category.entity';
import { PatientMedication } from '../../entities/medication/patient-medication.entity';
import { PatientInjectionLog } from '../../entities/medication/patient-injection-log.entity';
import { MedicationPlan } from '../../entities/medication/medication-plan.entity';
import { MedicationInventory } from '../../entities/medication/medication-inventory.entity';
import { MedicationInventoryEvent } from '../../entities/medication/medication-inventory-event.entity';
import { MedicationIntakeLog } from '../../entities/medication/medication-intake-log.entity';
import { MedicationStreak } from '../../entities/medication/medication-streak.entity';
import { DrugInteraction } from '../../entities/medication/drug-interaction.entity';
import { RefillRequest } from '../../entities/medication/refill-request.entity';
import { PharmacyInventory } from '../../entities/pharmacy/pharmacy-inventory.entity';
import { MedicalCondition } from '../../entities/medication/medical-condition.entity';
import { MedicationIndication } from '../../entities/medication/medication-indication.entity';

// External modules
import { ReminderCoreModule } from '../reminder-core/reminder-core.module';
import { UserProfileModule } from '../userProfile/userProfile.module';
import { MedicationAdherenceModule } from '../medication-adherence/medicationAdherence.module';
import { AuditModule } from '../audit/audit.module';

@Module({
  imports: [
    SecurityModule,
    AuditModule,
    TypeOrmModule.forFeature([
      Medication,
      MedicationCategory,
      PatientMedication,
      MedicationPlan,
      MedicationInventory,
      MedicationInventoryEvent,
      Patient,
      MedicationIntakeLog,
      PatientInjectionLog,
      MedicationStreak,
      DrugInteraction,
      RefillRequest,
      PharmacyInventory,
      MedicalCondition,
      MedicationIndication,
    ]),
    ReminderCoreModule,
    UserProfileModule,
    MedicationAdherenceModule,
  ],
  controllers: [
    MedicationCatalogController,
    // Route precedence matters across controllers: Nest/Express matches in
    // registration order. The literal `medication/my/plans` controller must
    // be registered before `medication/my/:patientMedicationId`, otherwise
    // GET /medication/my/plans is captured as an ID and rejected by the UUID
    // pipe instead of reaching the plan list.
    MedicationPlanController,
    PatientMedicationController,
    MedicationInventoryController,
    MedicationIntakeController,
    DrugInteractionController,
    RefillRequestController,
    PharmacyMedicationController,
    MedicalConditionController,
  ],
  providers: [
    MedicationPlanReminderSyncService,
    MedicationPlanPreviewService,

    MedicationCatalogService,
    PatientMedicationService,
    MedicationPlanService,
    MedicationInventoryService,
    MedicationIntakeService,
    MedicationStreakService,
    MedicationDepletionService,
    MedicationRefillPolicyService,
    MedicationRefillIntelligenceService,
    MedicationAdherenceRiskService,
    DrugInteractionService,
    RefillRequestService,
    MedicalConditionService,
  ],
  exports: [
    MedicationCatalogService,
    PatientMedicationService,
    MedicationPlanService,
    MedicationInventoryService,
    MedicationIntakeService,
    MedicationStreakService,
    MedicationDepletionService,
    MedicationRefillPolicyService,
    MedicationRefillIntelligenceService,
    MedicationAdherenceRiskService,
    DrugInteractionService,
    RefillRequestService,
    MedicalConditionService,
  ],
})
export class MedicationModule {}
