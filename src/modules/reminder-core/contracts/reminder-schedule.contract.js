"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ReminderIntervalUnit = exports.ReminderScheduleType = void 0;
exports.normalizeReminderSchedule = normalizeReminderSchedule;
exports.validateReminderSchedule = validateReminderSchedule;
const common_1 = require("@nestjs/common");
var ReminderScheduleType;
(function (ReminderScheduleType) {
    ReminderScheduleType["ONCE_DAILY"] = "once_daily";
    ReminderScheduleType["ONE_TIME"] = "once";
    ReminderScheduleType["INTERVAL"] = "interval";
    ReminderScheduleType["SPECIFIC_DAYS"] = "specific_days";
    ReminderScheduleType["MULTIPLE_TIMES_DAILY"] = "multiple_times_daily";
    ReminderScheduleType["CYCLIC"] = "cyclic";
    ReminderScheduleType["AS_NEEDED"] = "as_needed";
})(ReminderScheduleType || (exports.ReminderScheduleType = ReminderScheduleType = {}));
var ReminderIntervalUnit;
(function (ReminderIntervalUnit) {
    ReminderIntervalUnit["MINUTE"] = "minute";
    ReminderIntervalUnit["HOUR"] = "hour";
    ReminderIntervalUnit["DAY"] = "day";
    ReminderIntervalUnit["MONTH"] = "month";
})(ReminderIntervalUnit || (exports.ReminderIntervalUnit = ReminderIntervalUnit = {}));
function normalizeReminderSchedule(input, now = new Date()) {
    const rawType = typeof input.type === 'string' ? input.type.trim().toLowerCase() : '';
    const hour = typeof input.hour === 'string' || typeof input.hour === 'number'
        ? input.hour
        : undefined;
    const minute = typeof input.minute === 'string' || typeof input.minute === 'number'
        ? input.minute
        : 0;
    const legacyDailyTime = hour !== undefined
        ? `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00`
        : undefined;
    const legacyTime = typeof input.time === 'string' ? input.time : legacyDailyTime;
    const rawTimes = Array.isArray(input.times)
        ? input.times.filter((value) => typeof value === 'string')
        : legacyTime
            ? [legacyTime]
            : [];
    let type = null;
    if (rawType === 'daily' || rawType === 'once_daily') {
        type =
            rawTimes.length > 1
                ? ReminderScheduleType.MULTIPLE_TIMES_DAILY
                : ReminderScheduleType.ONCE_DAILY;
    }
    else if (rawType === 'weekly' ||
        rawType === 'specific_days' ||
        rawType === 'specific_weekdays') {
        type = ReminderScheduleType.SPECIFIC_DAYS;
    }
    else if (rawType === 'multiple_times_daily' ||
        rawType === 'distributed_daily') {
        type = ReminderScheduleType.MULTIPLE_TIMES_DAILY;
    }
    else if (rawType === 'cyclic' || rawType === 'cycle') {
        type = ReminderScheduleType.CYCLIC;
    }
    else if (rawType === 'as_needed') {
        type = ReminderScheduleType.AS_NEEDED;
    }
    else if (rawType === 'once') {
        type = ReminderScheduleType.ONE_TIME;
    }
    else if (rawType === 'interval' || rawType === 'every_x_days') {
        type = ReminderScheduleType.INTERVAL;
    }
    if (!type)
        throw new common_1.BadRequestException('Unsupported reminder schedule type');
    let intervalCount = Number(input.interval_count ?? 0);
    let intervalUnit = typeof input.interval_unit === 'string'
        ? input.interval_unit.toLowerCase()
        : '';
    if (type === ReminderScheduleType.INTERVAL && input.minutes !== undefined) {
        intervalCount = Number(input.minutes);
        intervalUnit = ReminderIntervalUnit.MINUTE;
    }
    else if (type === ReminderScheduleType.INTERVAL &&
        (input.interval_days !== undefined || input.every_x_days !== undefined)) {
        intervalCount = Number(input.interval_days ?? input.every_x_days);
        intervalUnit = ReminderIntervalUnit.DAY;
    }
    const schedule = {
        type,
        start_at: typeof input.start_at === 'string' ? input.start_at : now.toISOString(),
        end_at: typeof input.end_at === 'string' ? input.end_at : undefined,
        at: typeof input.at === 'string'
            ? input.at
            : type === ReminderScheduleType.ONE_TIME
                ? now.toISOString()
                : undefined,
        times: rawTimes,
        interval_count: intervalCount || undefined,
        interval_unit: Object.values(ReminderIntervalUnit).includes(intervalUnit)
            ? intervalUnit
            : undefined,
        specific_days: Array.isArray(input.specific_days)
            ? input.specific_days.filter((value) => typeof value === 'string')
            : Array.isArray(input.week_days)
                ? input.week_days.map(String)
                : undefined,
        cycle_on_days: Number(input.cycle_on_days ?? input.on_days ?? 0) || undefined,
        cycle_off_days: Number(input.cycle_off_days ?? input.off_days ?? 0) || undefined,
    };
    validateReminderSchedule(schedule);
    return schedule;
}
function validateReminderSchedule(schedule) {
    const times = schedule.times ?? [];
    switch (schedule.type) {
        case ReminderScheduleType.ONCE_DAILY:
            if (times.length !== 1) {
                throw new common_1.BadRequestException('once_daily requires exactly one time');
            }
            return;
        case ReminderScheduleType.MULTIPLE_TIMES_DAILY:
            if (!times.length) {
                throw new common_1.BadRequestException('multiple_times_daily requires at least one time');
            }
            return;
        case ReminderScheduleType.SPECIFIC_DAYS:
            if (!(schedule.specific_days?.length && times.length)) {
                throw new common_1.BadRequestException('specific_days requires days and at least one time');
            }
            return;
        case ReminderScheduleType.INTERVAL:
            if (!(schedule.interval_count && schedule.interval_unit)) {
                throw new common_1.BadRequestException('interval requires positive interval_count and interval_unit');
            }
            return;
        case ReminderScheduleType.CYCLIC:
            if (!schedule.cycle_on_days ||
                !schedule.cycle_off_days ||
                !times.length) {
                throw new common_1.BadRequestException('cyclic requires positive on/off days and at least one time');
            }
            return;
        case ReminderScheduleType.ONE_TIME:
            if (!schedule.at)
                throw new common_1.BadRequestException('once requires at');
            return;
        case ReminderScheduleType.AS_NEEDED:
            return;
    }
}
