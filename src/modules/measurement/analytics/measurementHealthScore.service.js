"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.MeasurementHealthScoreService = void 0;
const common_1 = require("@nestjs/common");
let MeasurementHealthScoreService = class MeasurementHealthScoreService {
    bloodPressureScore(sys, dia) {
        if (sys >= 180 || dia >= 120)
            return 10;
        if (sys >= 140 || dia >= 90)
            return 40;
        if (sys >= 130 || dia >= 85)
            return 70;
        return 100;
    }
    glucoseScore(value) {
        if (value >= 250)
            return 20;
        if (value >= 180)
            return 50;
        if (value >= 140)
            return 70;
        return 100;
    }
    combine(scores) {
        if (!scores.length)
            return null;
        return Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
    }
};
exports.MeasurementHealthScoreService = MeasurementHealthScoreService;
exports.MeasurementHealthScoreService = MeasurementHealthScoreService = __decorate([
    (0, common_1.Injectable)()
], MeasurementHealthScoreService);
