"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SymptomModule = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const symptom_entity_1 = require("../../entities/symptom/symptom.entity");
const symptomCategory_entity_1 = require("../../entities/symptom/symptomCategory.entity");
const symptomAlias_entity_1 = require("../../entities/symptom/symptomAlias.entity");
const symptomPlan_entity_1 = require("../../entities/symptom/symptomPlan.entity");
const symptomPlanItem_entity_1 = require("../../entities/symptom/symptomPlanItem.entity");
const symptomLog_entity_1 = require("../../entities/symptom/symptomLog.entity");
const symptomLogItem_entity_1 = require("../../entities/symptom/symptomLogItem.entity");
const symptom_reminder_link_entity_1 = require("../../entities/symptom/symptom-reminder-link.entity");
const patient_symptom_entity_1 = require("../../entities/tracking/patient-symptom.entity");
const patient_health_log_entity_1 = require("../../entities/tracking/patient-health-log.entity");
const patient_entity_1 = require("../../entities/user-profiles/patient.entity");
const symptomCatalog_service_1 = require("./services/symptomCatalog.service");
const symptomPlan_service_1 = require("./services/symptomPlan.service");
const symptomLog_service_1 = require("./services/symptomLog.service");
const symptomSubject_service_1 = require("./services/symptomSubject.service");
const symptomLegacyMapping_service_1 = require("./services/symptomLegacyMapping.service");
const symptomAggregation_service_1 = require("./analytics/symptomAggregation.service");
const symptomTrend_service_1 = require("./analytics/symptomTrend.service");
const symptomInsight_service_1 = require("./analytics/symptomInsight.service");
const symptomCorrelation_service_1 = require("./analytics/symptomCorrelation.service");
const symptomRuleEngine_service_1 = require("./analytics/symptomRuleEngine.service");
const symptomRisk_service_1 = require("./analytics/symptomRisk.service");
const symptomAlert_service_1 = require("./analytics/symptomAlert.service");
const symptomRecommendation_service_1 = require("./analytics/symptomRecommendation.service");
const weeklyHealthReport_service_1 = require("./analytics/weeklyHealthReport.service");
const symptom_controller_1 = require("./controllers/symptom.controller");
const symptomLog_controller_1 = require("./controllers/symptomLog.controller");
const reminder_core_module_1 = require("../reminder-core/reminder-core.module");
const userProfile_module_1 = require("../userProfile/userProfile.module");
let SymptomModule = class SymptomModule {
};
exports.SymptomModule = SymptomModule;
exports.SymptomModule = SymptomModule = __decorate([
    (0, common_1.Module)({
        imports: [
            typeorm_1.TypeOrmModule.forFeature([
                symptom_entity_1.Symptom,
                symptomCategory_entity_1.SymptomCategory,
                symptomAlias_entity_1.SymptomAlias,
                symptomPlan_entity_1.SymptomPlan,
                symptomPlanItem_entity_1.SymptomPlanItem,
                symptomLog_entity_1.SymptomLog,
                symptomLogItem_entity_1.SymptomLogItem,
                symptom_reminder_link_entity_1.SymptomReminderLink,
                patient_symptom_entity_1.PatientSymptom,
                patient_health_log_entity_1.PatientHealthLog,
                patient_entity_1.Patient,
            ]),
            reminder_core_module_1.ReminderCoreModule,
            userProfile_module_1.UserProfileModule,
        ],
        controllers: [symptom_controller_1.SymptomController, symptomLog_controller_1.SymptomLogController],
        providers: [
            // Core
            symptomCatalog_service_1.SymptomCatalogService,
            symptomPlan_service_1.SymptomPlanService,
            symptomLog_service_1.SymptomLogService,
            symptomSubject_service_1.SymptomSubjectService,
            symptomLegacyMapping_service_1.SymptomLegacyMappingService,
            // Analytics
            symptomAggregation_service_1.SymptomAggregationService,
            symptomTrend_service_1.SymptomTrendService,
            symptomInsight_service_1.SymptomInsightService,
            symptomCorrelation_service_1.SymptomCorrelationService,
            symptomRuleEngine_service_1.SymptomRuleEngineService,
            symptomRisk_service_1.SymptomRiskService,
            symptomAlert_service_1.SymptomAlertService,
            symptomRecommendation_service_1.SymptomRecommendationService,
            weeklyHealthReport_service_1.WeeklyHealthReportService,
        ],
        exports: [
            symptomLog_service_1.SymptomLogService,
            symptomPlan_service_1.SymptomPlanService,
            symptomAggregation_service_1.SymptomAggregationService,
            symptomInsight_service_1.SymptomInsightService,
        ],
    })
], SymptomModule);
