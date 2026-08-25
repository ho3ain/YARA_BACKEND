"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.MeasurementAnomalyService = void 0;
const common_1 = require("@nestjs/common");
let MeasurementAnomalyService = class MeasurementAnomalyService {
    detect(values) {
        if (values.length < 6)
            return false;
        const avg = values.reduce((a, b) => a + b, 0) / values.length;
        const variance = values.reduce((a, b) => a + Math.pow(b - avg, 2), 0) / values.length;
        const std = Math.sqrt(variance);
        const latest = values[values.length - 1];
        return Math.abs(latest - avg) > std * 2;
    }
};
exports.MeasurementAnomalyService = MeasurementAnomalyService;
exports.MeasurementAnomalyService = MeasurementAnomalyService = __decorate([
    (0, common_1.Injectable)()
], MeasurementAnomalyService);
