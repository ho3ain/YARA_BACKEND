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
var MeasurementAlertProcessor_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.MeasurementAlertProcessor = void 0;
const bull_1 = require("@nestjs/bull");
const common_1 = require("@nestjs/common");
const measurementAlert_service_1 = require("../services/measurementAlert.service");
let MeasurementAlertProcessor = MeasurementAlertProcessor_1 = class MeasurementAlertProcessor {
    constructor(alertService) {
        this.alertService = alertService;
        this.logger = new common_1.Logger(MeasurementAlertProcessor_1.name);
    }
    async handleAnalyze(job) {
        try {
            const { recordId } = job.data;
            this.logger.log(`Analyzing record ${recordId}`);
            await this.alertService.analyzeRecord(recordId);
            this.logger.log(`Analysis completed for ${recordId}`);
        }
        catch (error) {
            this.logger.error(`Failed processing measurement alert job`, error.stack);
            throw error;
        }
    }
};
exports.MeasurementAlertProcessor = MeasurementAlertProcessor;
__decorate([
    (0, bull_1.Process)('analyze'),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", Promise)
], MeasurementAlertProcessor.prototype, "handleAnalyze", null);
exports.MeasurementAlertProcessor = MeasurementAlertProcessor = MeasurementAlertProcessor_1 = __decorate([
    (0, bull_1.Processor)('measurement-alert'),
    __metadata("design:paramtypes", [measurementAlert_service_1.MeasurementAlertService])
], MeasurementAlertProcessor);
