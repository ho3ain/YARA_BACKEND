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
exports.SymptomWorker = void 0;
const bullmq_1 = require("@nestjs/bullmq");
const symptomAggregation_service_1 = require("../analytics/symptomAggregation.service");
const symptomInsight_service_1 = require("../analytics/symptomInsight.service");
const symptom_queue_1 = require("../queues/symptom.queue");
let SymptomWorker = class SymptomWorker extends bullmq_1.WorkerHost {
    constructor(aggregationService, insightService) {
        super();
        this.aggregationService = aggregationService;
        this.insightService = insightService;
    }
    async process(job) {
        switch (job.name) {
            case symptom_queue_1.SymptomJobType.LOG_CREATED:
                await this.handleLogCreated(job.data);
                break;
            case symptom_queue_1.SymptomJobType.AGGREGATE:
                await this.handleAggregation(job.data);
                break;
            case symptom_queue_1.SymptomJobType.GENERATE_INSIGHT:
                await this.handleInsight(job.data);
                break;
            default:
                break;
        }
    }
    async handleLogCreated(data) {
        await this.aggregationService.getWeeklyAggregation(data.profileId);
    }
    async handleAggregation(data) {
        await this.aggregationService.getWeeklyAggregation(data.profileId);
    }
    async handleInsight(data) {
        await this.insightService.generateInsight(data.profileId, data.symptomId);
    }
};
exports.SymptomWorker = SymptomWorker;
exports.SymptomWorker = SymptomWorker = __decorate([
    (0, bullmq_1.Processor)('symptom-analytics'),
    __metadata("design:paramtypes", [symptomAggregation_service_1.SymptomAggregationService,
        symptomInsight_service_1.SymptomInsightService])
], SymptomWorker);
