"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.MeasurementValidationService = void 0;
const common_1 = require("@nestjs/common");
const measurement_frequency_type_enum_1 = require("../enums/measurement-frequency-type.enum");
let MeasurementValidationService = class MeasurementValidationService {
    validateFrequency(payload) {
        const { frequency_type, every_x_days, week_days, times_of_day } = payload;
        if (frequency_type === measurement_frequency_type_enum_1.MeasurementFrequencyType.DAILY) {
            if (!times_of_day?.length) {
                throw new common_1.BadRequestException('times_of_day required for DAILY');
            }
        }
        if (frequency_type === measurement_frequency_type_enum_1.MeasurementFrequencyType.EVERY_X_DAYS) {
            if (!every_x_days || every_x_days <= 0) {
                throw new common_1.BadRequestException('every_x_days must be > 0');
            }
        }
        if (frequency_type === measurement_frequency_type_enum_1.MeasurementFrequencyType.SPECIFIC_WEEKDAYS) {
            if (!week_days?.length) {
                throw new common_1.BadRequestException('week_days required');
            }
        }
    }
};
exports.MeasurementValidationService = MeasurementValidationService;
exports.MeasurementValidationService = MeasurementValidationService = __decorate([
    (0, common_1.Injectable)()
], MeasurementValidationService);
