"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.MeasurementModule = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const measurement_definition_entity_1 = require("../../entities/measurement/measurement-definition.entity");
const measurement_plan_entity_1 = require("../../entities/measurement/measurement-plan.entity");
const measurement_recipient_entity_1 = require("../../entities/measurement/measurement-recipient.entity");
const measurement_record_component_entity_1 = require("../../entities/measurement/measurement-record-component.entity");
const measurement_record_entity_1 = require("../../entities/measurement/measurement-record.entity");
const measurement_unit_entity_1 = require("../../entities/measurement/measurement-unit.entity");
const audit_module_1 = require("../audit/audit.module");
const reminder_core_module_1 = require("../reminder-core/reminder-core.module");
const userProfile_module_1 = require("../userProfile/userProfile.module");
const measurementAnalytics_service_1 = require("./analytics/measurementAnalytics.service");
const measurementCatalog_controller_1 = require("./controllers/measurementCatalog.controller");
const measurementPlan_controller_1 = require("./controllers/measurementPlan.controller");
const measurementRecord_controller_1 = require("./controllers/measurementRecord.controller");
const MeasurementRecord_service_1 = require("./services/MeasurementRecord.service");
const measurementCatalog_service_1 = require("./services/measurementCatalog.service");
const measurementPlan_service_1 = require("./services/measurementPlan.service");
const measurementRecipient_service_1 = require("./services/measurementRecipient.service");
const measurementSubject_service_1 = require("./services/measurementSubject.service");
const measurementUnitConversion_service_1 = require("./services/measurementUnitConversion.service");
const measurementValidation_service_1 = require("./services/measurementValidation.service");
let MeasurementModule = class MeasurementModule {
};
exports.MeasurementModule = MeasurementModule;
exports.MeasurementModule = MeasurementModule = __decorate([
    (0, common_1.Module)({
        imports: [
            typeorm_1.TypeOrmModule.forFeature([
                measurement_record_entity_1.MeasurementRecord,
                measurement_record_component_entity_1.MeasurementRecordComponent,
                measurement_definition_entity_1.MeasurementDefinition,
                measurement_plan_entity_1.MeasurementPlan,
                measurement_recipient_entity_1.MeasurementRecipient,
                measurement_unit_entity_1.MeasurementUnit,
            ]),
            userProfile_module_1.UserProfileModule,
            reminder_core_module_1.ReminderCoreModule,
            audit_module_1.AuditModule,
        ],
        providers: [
            measurementRecipient_service_1.MeasurementRecipientService,
            measurementSubject_service_1.MeasurementSubjectService,
            measurementPlan_service_1.MeasurementPlanService,
            MeasurementRecord_service_1.MeasurementRecordService,
            measurementValidation_service_1.MeasurementValidationService,
            measurementUnitConversion_service_1.MeasurementUnitConversionService,
            measurementCatalog_service_1.MeasurementCatalogService,
            measurementAnalytics_service_1.MeasurementAnalyticsService,
        ],
        controllers: [
            measurementRecord_controller_1.MeasurementRecordController,
            measurementCatalog_controller_1.MeasurementCatalogController,
            measurementPlan_controller_1.MeasurementPlanController,
        ],
        exports: [
            measurementPlan_service_1.MeasurementPlanService,
            MeasurementRecord_service_1.MeasurementRecordService,
            measurementCatalog_service_1.MeasurementCatalogService,
            measurementAnalytics_service_1.MeasurementAnalyticsService,
        ],
    })
], MeasurementModule);
