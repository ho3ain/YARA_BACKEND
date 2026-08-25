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
exports.CreateConnectionRequestDto = void 0;
const class_validator_1 = require("class-validator");
const connection_type_enum_1 = require("../enums/connection-type.enum");
/**
 * CreateConnectionRequestDto — request body for POST /connection-requests.
 *
 * Note: V1.0.0 only allows connection_type = CAREGIVER.
 *       The target_type is fixed to PATIENT in V1.
 */
class CreateConnectionRequestDto {
}
exports.CreateConnectionRequestDto = CreateConnectionRequestDto;
__decorate([
    (0, class_validator_1.IsEnum)(connection_type_enum_1.V1_ENABLED_CONNECTION_TYPES, {
        message: `connection_type must be one of: ${connection_type_enum_1.V1_ENABLED_CONNECTION_TYPES.join(', ')}`,
    }),
    __metadata("design:type", String)
], CreateConnectionRequestDto.prototype, "connection_type", void 0);
__decorate([
    (0, class_validator_1.IsEnum)(connection_type_enum_1.ConnectionTargetType, {
        message: `target_type must be one of: ${Object.values(connection_type_enum_1.ConnectionTargetType).join(', ')}`,
    }),
    __metadata("design:type", String)
], CreateConnectionRequestDto.prototype, "target_type", void 0);
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ArrayMinSize)(1, { message: 'At least one permission is required' }),
    (0, class_validator_1.IsString)({ each: true }),
    __metadata("design:type", Array)
], CreateConnectionRequestDto.prototype, "requested_permissions", void 0);
