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
exports.LookupConnectionRequestDto = void 0;
const class_validator_1 = require("class-validator");
/**
 * LookupConnectionRequestDto — request body for GET /connection-requests/lookup.
 *
 * The receiver (Caregiver) provides either:
 *   - code: 6-digit numeric (typed manually)
 *   - qr_ref: opaque base64url string (from QR scan)
 *
 * Both fields are optional, but at least one MUST be present (validated
 * at the service layer).
 */
class LookupConnectionRequestDto {
}
exports.LookupConnectionRequestDto = LookupConnectionRequestDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.Length)(6, 6, { message: 'code must be exactly 6 characters' }),
    (0, class_validator_1.Matches)(/^[0-9]{6}$/, { message: 'code must be 6 numeric digits' }),
    __metadata("design:type", String)
], LookupConnectionRequestDto.prototype, "code", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.Length)(8, 64, { message: 'qr_ref must be 8-64 characters' }),
    __metadata("design:type", String)
], LookupConnectionRequestDto.prototype, "qr_ref", void 0);
