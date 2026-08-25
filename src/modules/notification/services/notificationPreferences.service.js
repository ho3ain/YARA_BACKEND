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
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.NotificationPreferencesService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const notification_preferences_entity_1 = require("src/entities/notification/notification-preferences.entity");
const typeorm_2 = require("typeorm");
const notification_channel_enum_1 = require("../enums/notification-channel.enum");
let NotificationPreferencesService = class NotificationPreferencesService {
    constructor(preferencesRepository) {
        this.preferencesRepository = preferencesRepository;
    }
    async getUserPreferences(user_id) {
        let pref = await this.preferencesRepository.findOne({
            where: { user_id },
        });
        if (!pref) {
            pref = this.preferencesRepository.create({
                user_id,
                email_enabled: true,
                push_enabled: true,
                sms_enabled: false,
            });
            await this.preferencesRepository.save(pref);
        }
        return pref;
    }
    async updateNotificationPreferences(user_id, dto) {
        const pref = await this.getUserPreferences(user_id);
        Object.assign(pref, dto);
        return this.preferencesRepository.save(pref);
    }
    isChannelEnabled(pref, channel) {
        if (!pref)
            return true;
        switch (channel) {
            case notification_channel_enum_1.NotificationChannel.EMAIL:
                return pref.email_enabled;
            case notification_channel_enum_1.NotificationChannel.PUSH:
                return pref.push_enabled;
            case notification_channel_enum_1.NotificationChannel.SMS:
                return pref.sms_enabled;
            default:
                return true;
        }
    }
};
exports.NotificationPreferencesService = NotificationPreferencesService;
exports.NotificationPreferencesService = NotificationPreferencesService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(notification_preferences_entity_1.NotificationPreferences)),
    __metadata("design:paramtypes", [typeorm_2.Repository])
], NotificationPreferencesService);
