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
exports.AdherenceReportDto = void 0;
const swagger_1 = require("@nestjs/swagger");
class AdherenceReportDto {
}
exports.AdherenceReportDto = AdherenceReportDto;
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Number of doses taken (in period)',
        example: 24,
    }),
    __metadata("design:type", Number)
], AdherenceReportDto.prototype, "taken", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Number of doses missed (in period)',
        example: 2,
    }),
    __metadata("design:type", Number)
], AdherenceReportDto.prototype, "missed", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Number of doses taken late (in period)',
        example: 3,
    }),
    __metadata("design:type", Number)
], AdherenceReportDto.prototype, "late", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Total expected doses in period',
        example: 30,
    }),
    __metadata("design:type", Number)
], AdherenceReportDto.prototype, "total", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Adherence score (0-100)',
        example: 86,
        minimum: 0,
        maximum: 100,
    }),
    __metadata("design:type", Number)
], AdherenceReportDto.prototype, "score", void 0);
