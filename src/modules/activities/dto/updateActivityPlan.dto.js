"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.UpdateActivityPlanDto = void 0;
const swagger_1 = require("@nestjs/swagger");
const class_validator_1 = require("class-validator");
const activity_frequency_type_enum_1 = require("../enums/activity-frequency-type.enum");
class UpdateActivityPlanDto {
}
exports.UpdateActivityPlanDto = UpdateActivityPlanDto;
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'New frequency type',
        enum: activity_frequency_type_enum_1.ActivityFrequencyType,
        required: false,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsEnum)(activity_frequency_type_enum_1.ActivityFrequencyType),
    __metadata("design:type", String)
], UpdateActivityPlanDto.prototype, "frequency_type", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'New frequency configuration',
        required: false,
        type: 'object',
        additionalProperties: true,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsObject)(),
    __metadata("design:type", Object)
], UpdateActivityPlanDto.prototype, "frequency_config", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Whether the plan is active',
        example: false,
        required: false,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateActivityPlanDto.prototype, "active", void 0);
