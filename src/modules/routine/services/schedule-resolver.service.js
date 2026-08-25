"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ScheduleResolverService = void 0;
const common_1 = require("@nestjs/common");
const schedule_type_enum_1 = require("../enums/schedule-type.enum");
let ScheduleResolverService = class ScheduleResolverService {
    resolve(scheduleType, scheduleConfig, baseDate) {
        switch (scheduleType) {
            case schedule_type_enum_1.ScheduleType.FIXED_TIME:
                return this.resolveFixed(scheduleConfig, baseDate);
            case schedule_type_enum_1.ScheduleType.INTERVAL:
                return this.resolveInterval(scheduleConfig, baseDate);
            case schedule_type_enum_1.ScheduleType.RELATIVE:
                return this.resolveRelative(scheduleConfig, baseDate);
            default:
                return [];
        }
    }
    resolveFixed(config, baseDate) {
        const [hour, minute] = config.time.split(':');
        const date = new Date(baseDate);
        date.setHours(Number(hour));
        date.setMinutes(Number(minute));
        date.setSeconds(0);
        return [date];
    }
    resolveInterval(config, baseDate) {
        const everyHours = config.every_hours ?? 6;
        const results = [];
        for (let i = 0; i < 24; i += everyHours) {
            const date = new Date(baseDate);
            date.setHours(i);
            date.setMinutes(0);
            results.push(date);
        }
        return results;
    }
    resolveRelative(config, baseDate) {
        // در فاز بعد می‌تواند به event engine وصل شود
        // فعلاً ساده‌سازی
        const offset = config.offset_minutes ?? 0;
        const date = new Date(baseDate);
        date.setHours(12);
        date.setMinutes(0 + offset);
        return [date];
    }
};
exports.ScheduleResolverService = ScheduleResolverService;
exports.ScheduleResolverService = ScheduleResolverService = __decorate([
    (0, common_1.Injectable)()
], ScheduleResolverService);
