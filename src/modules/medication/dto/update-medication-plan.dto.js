"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.UpdateMedicationPlanDto = void 0;
const mapped_types_1 = require("@nestjs/mapped-types");
const create_medication_plan_dto_1 = require("./create-medication-plan.dto");
class UpdateMedicationPlanDto extends (0, mapped_types_1.PartialType)(create_medication_plan_dto_1.CreateMedicationPlanDto) {
}
exports.UpdateMedicationPlanDto = UpdateMedicationPlanDto;
