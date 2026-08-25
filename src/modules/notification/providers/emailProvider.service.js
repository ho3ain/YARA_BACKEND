"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var EmailProviderService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.EmailProviderService = void 0;
const common_1 = require("@nestjs/common");
/**
 * Stub email provider. Returns ACCEPTED — most email gateways
 * (SES, SendGrid, etc.) only confirm acceptance, not delivery.
 * Delivery is verified via webhook, which feeds NotificationAttempt
 * to DELIVERED.
 */
let EmailProviderService = EmailProviderService_1 = class EmailProviderService {
    constructor() {
        this.logger = new common_1.Logger(EmailProviderService_1.name);
    }
    async send(notification) {
        this.logger.log(`Sending Email to user ${notification.user_id}: ${notification.custom_subject}`);
        return {
            status: 'ACCEPTED',
            provider_message_id: `email-${Date.now()}`,
        };
    }
    getName() {
        return 'EMAIL';
    }
    supportsDeliveryConfirmation() {
        return false;
    }
};
exports.EmailProviderService = EmailProviderService;
exports.EmailProviderService = EmailProviderService = EmailProviderService_1 = __decorate([
    (0, common_1.Injectable)()
], EmailProviderService);
