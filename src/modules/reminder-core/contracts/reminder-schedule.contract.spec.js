"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const reminder_schedule_contract_1 = require("./reminder-schedule.contract");
const reminderSchedule_util_1 = require("../utils/reminderSchedule.util");
const now = new Date('2026-08-23T07:00:00Z');
describe('canonical Reminder schedule contract', () => {
    it.each([
        [{ type: 'daily', hour: 8 }, reminder_schedule_contract_1.ReminderScheduleType.ONCE_DAILY],
        [
            { type: 'daily', times: ['08:00', '20:00'] },
            reminder_schedule_contract_1.ReminderScheduleType.MULTIPLE_TIMES_DAILY,
        ],
        [
            { type: 'weekly', specific_days: ['Mon'], times: ['08:00'] },
            reminder_schedule_contract_1.ReminderScheduleType.SPECIFIC_DAYS,
        ],
        [{ type: 'every_x_days', every_x_days: 2 }, reminder_schedule_contract_1.ReminderScheduleType.INTERVAL],
        [{ type: 'once' }, reminder_schedule_contract_1.ReminderScheduleType.ONE_TIME],
        [{ type: 'as_needed' }, reminder_schedule_contract_1.ReminderScheduleType.AS_NEEDED],
    ])('normalizes legacy schedule %#', (input, expected) => {
        expect((0, reminder_schedule_contract_1.normalizeReminderSchedule)({ ...input }, now).type).toBe(expected);
    });
    it('normalizes legacy interval minutes', () => {
        expect((0, reminder_schedule_contract_1.normalizeReminderSchedule)({ type: 'interval', minutes: 90 }, now)).toEqual(expect.objectContaining({
            interval_count: 90,
            interval_unit: reminder_schedule_contract_1.ReminderIntervalUnit.MINUTE,
        }));
    });
    it.each([
        { type: 'daily' },
        { type: 'interval' },
        { type: 'weekly', times: ['08:00'] },
        { type: 'cyclic', cycle_on_days: 7, times: ['08:00'] },
        { type: 'unknown' },
    ])('rejects invalid schedule %#', (input) => {
        expect(() => (0, reminder_schedule_contract_1.normalizeReminderSchedule)(input, now)).toThrow(common_1.BadRequestException);
    });
    it('persists and expands canonical daily occurrences', () => {
        const schedule = (0, reminder_schedule_contract_1.normalizeReminderSchedule)({ type: 'daily', hour: 8 }, now);
        expect(reminderSchedule_util_1.ReminderScheduleUtil.generateOccurrences(schedule, 'UTC', now, new Date('2026-08-24T09:00:00Z'))).toEqual([
            new Date('2026-08-23T08:00:00Z'),
            new Date('2026-08-24T08:00:00Z'),
        ]);
    });
});
