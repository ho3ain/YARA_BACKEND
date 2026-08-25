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
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.MeasurementUnitConversionService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const measurement_unit_entity_1 = require("../../../entities/measurement/measurement-unit.entity");
let MeasurementUnitConversionService = class MeasurementUnitConversionService {
    constructor(unitRepo) {
        this.unitRepo = unitRepo;
    }
    async assertUnitAllowed(definition, enteredUnitCode) {
        await this.normalizeComponents(definition, enteredUnitCode, []);
    }
    async normalizeComponents(definition, enteredUnitCode, components) {
        if (!definition.allowed_unit_codes.includes(enteredUnitCode)) {
            throw new common_1.BadRequestException(`Unit ${enteredUnitCode} is not allowed for ${definition.slug}`);
        }
        const targetUnitCode = definition.default_unit_code;
        const units = await this.unitRepo.find({
            where: { code: (0, typeorm_2.In)([enteredUnitCode, targetUnitCode]) },
        });
        const byCode = new Map(units.map((unit) => [unit.code, unit]));
        const enteredUnit = byCode.get(enteredUnitCode);
        const targetUnit = byCode.get(targetUnitCode);
        if (!enteredUnit || !targetUnit) {
            throw new common_1.BadRequestException('Measurement unit metadata is missing');
        }
        return {
            normalized_unit_code: targetUnitCode,
            components: components.map((component) => ({
                ...component,
                normalized_value: this.convert(component.value, enteredUnit, targetUnit),
            })),
        };
    }
    convert(value, enteredUnit, targetUnit) {
        if (!Number.isFinite(value)) {
            throw new common_1.BadRequestException('Measurement value must be finite');
        }
        const entered = this.canonicalMeta(enteredUnit);
        const target = this.canonicalMeta(targetUnit);
        if (entered.baseUnitCode !== target.baseUnitCode) {
            throw new common_1.BadRequestException('Measurement units are not convertible');
        }
        const baseValue = value * entered.multiplyFactor + entered.addOffset;
        const normalized = (baseValue - target.addOffset) / target.multiplyFactor;
        if (!Number.isFinite(normalized)) {
            throw new common_1.BadRequestException('Measurement conversion is invalid');
        }
        return normalized;
    }
    canonicalMeta(unit) {
        const meta = unit.conversion_meta ?? {};
        const baseUnitCode = meta.base_unit_code ?? meta.baseUnit ?? unit.code;
        const multiplyFactor = meta.multiply_factor ?? meta.multiplyFactor ?? 1;
        const addOffset = meta.add_offset ?? meta.addOffset ?? 0;
        if (!baseUnitCode ||
            !Number.isFinite(multiplyFactor) ||
            multiplyFactor === 0 ||
            !Number.isFinite(addOffset)) {
            throw new common_1.BadRequestException(`Invalid unit metadata for ${unit.code}`);
        }
        return { baseUnitCode, multiplyFactor, addOffset };
    }
};
exports.MeasurementUnitConversionService = MeasurementUnitConversionService;
exports.MeasurementUnitConversionService = MeasurementUnitConversionService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(measurement_unit_entity_1.MeasurementUnit)),
    __metadata("design:paramtypes", [typeorm_2.Repository])
], MeasurementUnitConversionService);
