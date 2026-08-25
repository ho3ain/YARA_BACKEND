"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var SmsProviderService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.SmsProviderService = void 0;
const common_1 = require("@nestjs/common");
/**
 * Stub SMS provider. Returns ACCEPTED — SMS gateways
 * (Twilio, MessageBird, etc.) typically only confirm acceptance.
 */
let SmsProviderService = SmsProviderService_1 = class SmsProviderService {
    constructor() {
        this.logger = new common_1.Logger(SmsProviderService_1.name);
    }
    async send(notification) {
        this.logger.log(`Sending SMS to user ${notification.user_id}`);
        return {
            status: 'ACCEPTED',
            provider_message_id: `sms-${Date.now()}`,
        };
    }
    getName() {
        return 'SMS';
    }
    supportsDeliveryConfirmation() {
        return false;
    }
};
exports.SmsProviderService = SmsProviderService;
exports.SmsProviderService = SmsProviderService = SmsProviderService_1 = __decorate([
    (0, common_1.Injectable)()
], SmsProviderService);
