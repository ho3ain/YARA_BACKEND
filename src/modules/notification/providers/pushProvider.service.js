"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var PushProviderService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.PushProviderService = void 0;
const common_1 = require("@nestjs/common");
/**
 * Stub push provider. Returns ACCEPTED — push gateways
 * (Firebase, OneSignal, APNs) typically only confirm acceptance
 * synchronously.
 */
let PushProviderService = PushProviderService_1 = class PushProviderService {
    constructor() {
        this.logger = new common_1.Logger(PushProviderService_1.name);
    }
    async send(notification) {
        this.logger.log(`Sending Push to user ${notification.user_id}`);
        return {
            status: 'ACCEPTED',
            provider_message_id: `push-${Date.now()}`,
        };
    }
    getName() {
        return 'PUSH';
    }
    supportsDeliveryConfirmation() {
        return false;
    }
};
exports.PushProviderService = PushProviderService;
exports.PushProviderService = PushProviderService = PushProviderService_1 = __decorate([
    (0, common_1.Injectable)()
], PushProviderService);
