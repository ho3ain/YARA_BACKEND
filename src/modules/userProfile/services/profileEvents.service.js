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
var _a;
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProfileEventsService = void 0;
const common_1 = require("@nestjs/common");
const event_emitter_1 = require("@nestjs/event-emitter");
const profile_events_1 = require("../events/profile.events");
let ProfileEventsService = class ProfileEventsService {
    constructor(eventEmitter) {
        this.eventEmitter = eventEmitter;
    }
    emitCaregiverAdded(event) {
        this.eventEmitter.emit(profile_events_1.ProfileEvents.CAREGIVER_ADDED, event);
    }
    emitCaregiverRemoved(event) {
        this.eventEmitter.emit(profile_events_1.ProfileEvents.CAREGIVER_REMOVED, event);
    }
    emitCaregiverInviteSent(event) {
        this.eventEmitter.emit(profile_events_1.ProfileEvents.CAREGIVER_INVITE_SENT, event);
    }
    emitCaregiverInviteAccepted(event) {
        this.eventEmitter.emit(profile_events_1.ProfileEvents.CAREGIVER_INVITE_ACCEPTED, event);
    }
    emitPatientProfileUpdated(payload) {
        this.eventEmitter.emit(profile_events_1.ProfileEvents.PATIENT_PROFILE_UPDATED, payload);
    }
};
exports.ProfileEventsService = ProfileEventsService;
exports.ProfileEventsService = ProfileEventsService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [typeof (_a = typeof event_emitter_1.EventEmitter2 !== "undefined" && event_emitter_1.EventEmitter2) === "function" ? _a : Object])
], ProfileEventsService);
