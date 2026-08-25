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
exports.NotificationFailureHandlerService = void 0;
const common_1 = require("@nestjs/common");
const notificationOrchestrator_service_1 = require("./notificationOrchestrator.service");
const notification_workflow_enum_1 = require("../enums/notification-workflow.enum");
let NotificationFailureHandlerService = class NotificationFailureHandlerService {
    constructor(orchestrator) {
        this.orchestrator = orchestrator;
    }
    async handleFailure(notification) {
        if (notification.retry_count >= 3) {
            await this.orchestrator.executeWorkflow(notification_workflow_enum_1.NotificationWorkflowType.ESCALATION_FLOW, {
                caregiver_id: notification.metadata?.caregiver_id,
            });
        }
    }
};
exports.NotificationFailureHandlerService = NotificationFailureHandlerService;
exports.NotificationFailureHandlerService = NotificationFailureHandlerService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [notificationOrchestrator_service_1.NotificationOrchestratorService])
], NotificationFailureHandlerService);
