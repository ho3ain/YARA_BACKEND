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
var ProfileAuditListener_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProfileAuditListener = void 0;
const common_1 = require("@nestjs/common");
const event_emitter_1 = require("@nestjs/event-emitter");
const profile_events_1 = require("../events/profile.events");
let ProfileAuditListener = ProfileAuditListener_1 = class ProfileAuditListener {
    constructor() {
        this.logger = new common_1.Logger(ProfileAuditListener_1.name);
    }
    handleCaregiverAdded(event) {
        this.logger.log(`Caregiver ${event.caregiver_id} added to patient ${event.patient_id}`);
    }
    handleCaregiverRemoved(event) {
        this.logger.log(`Caregiver ${event.caregiver_id} removed from patient ${event.patient_id}`);
    }
    handleInviteSent(event) {
        this.logger.log(`Invite sent to ${event.email} for patient ${event.patient_id}`);
    }
    handleInviteAccepted(event) {
        this.logger.log(`Invite accepted for patient ${event.patient_id}`);
    }
};
exports.ProfileAuditListener = ProfileAuditListener;
__decorate([
    (0, event_emitter_1.OnEvent)(profile_events_1.ProfileEvents.CAREGIVER_ADDED),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ProfileAuditListener.prototype, "handleCaregiverAdded", null);
__decorate([
    (0, event_emitter_1.OnEvent)(profile_events_1.ProfileEvents.CAREGIVER_REMOVED),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ProfileAuditListener.prototype, "handleCaregiverRemoved", null);
__decorate([
    (0, event_emitter_1.OnEvent)(profile_events_1.ProfileEvents.CAREGIVER_INVITE_SENT),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ProfileAuditListener.prototype, "handleInviteSent", null);
__decorate([
    (0, event_emitter_1.OnEvent)(profile_events_1.ProfileEvents.CAREGIVER_INVITE_ACCEPTED),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], ProfileAuditListener.prototype, "handleInviteAccepted", null);
exports.ProfileAuditListener = ProfileAuditListener = ProfileAuditListener_1 = __decorate([
    (0, common_1.Injectable)()
], ProfileAuditListener);
