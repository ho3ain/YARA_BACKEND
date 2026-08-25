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
exports.ListMedicationsQueryDto = void 0;
const swagger_1 = require("@nestjs/swagger");
const class_validator_1 = require("class-validator");
const class_transformer_1 = require("class-transformer");
class ListMedicationsQueryDto {
    constructor() {
        this.limit = 20;
        this.offset = 0;
        this.orderBy = 'name';
        this.orderDir = 'ASC';
    }
}
exports.ListMedicationsQueryDto = ListMedicationsQueryDto;
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Search query (matches name, generic_name, brand_name)',
        example: 'metformin',
        required: false,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], ListMedicationsQueryDto.prototype, "q", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Filter by brand name',
        example: 'Glucophage',
        required: false,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], ListMedicationsQueryDto.prototype, "brand", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Filter by dosage form',
        example: 'tablet',
        required: false,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], ListMedicationsQueryDto.prototype, "dosageForm", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Page size (1-100, default 20)',
        example: 20,
        required: false,
        default: 20,
        minimum: 1,
        maximum: 100,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(({ value }) => Number(value)),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(1),
    (0, class_validator_1.Max)(100),
    __metadata("design:type", Number)
], ListMedicationsQueryDto.prototype, "limit", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Page offset (0-based, default 0)',
        example: 0,
        required: false,
        default: 0,
        minimum: 0,
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Transform)(({ value }) => Number(value)),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    __metadata("design:type", Number)
], ListMedicationsQueryDto.prototype, "offset", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Field to order by',
        enum: ['name', 'brand_name', 'dosage_form', 'strength', 'created_at', 'updated_at'],
        example: 'name',
        required: false,
        default: 'name',
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)([
        'name',
        'brand_name',
        'dosage_form',
        'strength',
        'created_at',
        'updated_at',
    ]),
    __metadata("design:type", String)
], ListMedicationsQueryDto.prototype, "orderBy", void 0);
__decorate([
    (0, swagger_1.ApiProperty)({
        description: 'Order direction',
        enum: ['ASC', 'DESC'],
        example: 'ASC',
        required: false,
        default: 'ASC',
    }),
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['ASC', 'DESC']),
    __metadata("design:type", String)
], ListMedicationsQueryDto.prototype, "orderDir", void 0);
