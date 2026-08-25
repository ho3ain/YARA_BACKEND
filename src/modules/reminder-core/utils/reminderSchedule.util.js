"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ReminderScheduleUtil = void 0;
const luxon_1 = require("luxon");
const reminder_schedule_contract_1 = require("../contracts/reminder-schedule.contract");
const weekdays = {
    mon: 1,
    tue: 2,
    wed: 3,
    thu: 4,
    fri: 5,
    sat: 6,
    sun: 7,
};
function applyTime(day, time) {
    const [hour, minute = '0', second = '0'] = time.split(':');
    return day.set({
        hour: Number(hour),
        minute: Number(minute),
        second: Number(second),
        millisecond: 0,
    });
}
class ReminderScheduleUtil {
    static normalize(schedule, now = new Date()) {
        return (0, reminder_schedule_contract_1.normalizeReminderSchedule)(schedule, now);
    }
    static calculateNextTrigger(scheduleInput, timezone, from = new Date()) {
        const schedule = (0, reminder_schedule_contract_1.normalizeReminderSchedule)(scheduleInput, from);
        const end = luxon_1.DateTime.fromJSDate(from)
            .setZone(timezone)
            .plus({ years: 5 })
            .toJSDate();
        return this.generateOccurrences(schedule, timezone, from, end)[0] ?? null;
    }
    static generateOccurrences(scheduleInput, timezone, from, to) {
        const schedule = (0, reminder_schedule_contract_1.normalizeReminderSchedule)(scheduleInput, from);
        if (schedule.type === reminder_schedule_contract_1.ReminderScheduleType.AS_NEEDED)
            return [];
        const rangeFrom = luxon_1.DateTime.fromJSDate(from).setZone(timezone);
        const rangeTo = luxon_1.DateTime.fromJSDate(to).setZone(timezone);
        const start = luxon_1.DateTime.fromISO(schedule.start_at ?? from.toISOString(), {
            zone: timezone,
        });
        const end = schedule.end_at
            ? luxon_1.DateTime.fromISO(schedule.end_at, { zone: timezone })
            : rangeTo;
        const effectiveFrom = rangeFrom.toMillis() > start.toMillis() ? rangeFrom : start;
        const effectiveTo = rangeTo.toMillis() < end.toMillis() ? rangeTo : end;
        if (effectiveFrom > effectiveTo)
            return [];
        if (schedule.type === reminder_schedule_contract_1.ReminderScheduleType.ONE_TIME) {
            const at = luxon_1.DateTime.fromISO(schedule.at, { zone: timezone });
            return at >= effectiveFrom && at <= effectiveTo
                ? [at.toUTC().toJSDate()]
                : [];
        }
        if (schedule.type === reminder_schedule_contract_1.ReminderScheduleType.INTERVAL) {
            let cursor = start;
            const count = schedule.interval_count;
            const unit = schedule.interval_unit;
            const results = [];
            let iterations = 0;
            while (cursor <= effectiveTo && iterations < 100000) {
                if (cursor >= effectiveFrom)
                    results.push(cursor.toUTC().toJSDate());
                cursor =
                    unit === reminder_schedule_contract_1.ReminderIntervalUnit.MINUTE
                        ? cursor.plus({ minutes: count })
                        : unit === reminder_schedule_contract_1.ReminderIntervalUnit.HOUR
                            ? cursor.plus({ hours: count })
                            : unit === reminder_schedule_contract_1.ReminderIntervalUnit.DAY
                                ? cursor.plus({ days: count })
                                : cursor.plus({ months: count });
                iterations++;
            }
            return results;
        }
        const times = schedule.times ?? [];
        const allowedWeekdays = new Set((schedule.specific_days ?? [])
            .map((day) => {
            const numeric = Number(day);
            return Number.isInteger(numeric) && numeric >= 1 && numeric <= 7
                ? numeric
                : weekdays[day.slice(0, 3).toLowerCase()];
        })
            .filter((day) => day !== undefined));
        const results = [];
        let day = effectiveFrom.startOf('day');
        const cycleStart = start.startOf('day');
        while (day <= effectiveTo) {
            let active = true;
            if (schedule.type === reminder_schedule_contract_1.ReminderScheduleType.SPECIFIC_DAYS) {
                active = allowedWeekdays.has(day.weekday);
            }
            if (schedule.type === reminder_schedule_contract_1.ReminderScheduleType.CYCLIC) {
                const on = schedule.cycle_on_days;
                const off = schedule.cycle_off_days;
                const length = on + off;
                const elapsed = Math.floor(day.diff(cycleStart, 'days').days);
                active = ((elapsed % length) + length) % length < on;
            }
            if (active) {
                for (const time of times) {
                    const occurrence = applyTime(day, time);
                    if (occurrence >= effectiveFrom && occurrence <= effectiveTo) {
                        results.push(occurrence.toUTC().toJSDate());
                    }
                }
            }
            day = day.plus({ days: 1 });
        }
        return results.sort((a, b) => a.getTime() - b.getTime());
    }
}
exports.ReminderScheduleUtil = ReminderScheduleUtil;
