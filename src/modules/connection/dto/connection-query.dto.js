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
exports.ConnectionQueryDto = void 0;
const class_transformer_1 = require("class-transformer");
const class_validator_1 = require("class-validator");
const connection_status_enum_1 = require("../enums/connection-status.enum");
const connection_type_enum_1 = require("../enums/connection-type.enum");
/**
 * ConnectionQueryDto — query params for GET /connections.
 *
 * Standard pagination (page + limit, 1-based).
 */
class ConnectionQueryDto {
    constructor() {
        this.page = 1;
        this.limit = 20;
    }
}
exports.ConnectionQueryDto = ConnectionQueryDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    __metadata("design:type", Number)
], ConnectionQueryDto.prototype, "page", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(100),
    __metadata("design:type", Number)
], ConnectionQueryDto.prototype, "limit", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsEnum)(connection_type_enum_1.ConnectionType, {
        message: `type must be one of: ${Object.values(connection_type_enum_1.ConnectionType).join(', ')}`,
    }),
    __metadata("design:type", String)
], ConnectionQueryDto.prototype, "type", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsEnum)(connection_status_enum_1.ConnectionStatus, {
        message: `status must be one of: ${Object.values(connection_status_enum_1.ConnectionStatus).join(', ')}`,
    }),
    __metadata("design:type", String)
], ConnectionQueryDto.prototype, "status", void 0);
