"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const reminder_status_enum_1 = require("../enums/reminder-status.enum");
const reminderScheduler_service_1 = require("./reminderScheduler.service");
const occurrence = {
    occurrence_id: 'o1',
    reminder_id: 'r1',
    patient_id: 'p1',
    due_at: new Date(),
};
describe('ReminderSchedulerService concurrency boundary', () => {
    it('dispatches an atomically claimed occurrence only once across racing ticks', async () => {
        const reminderRepo = {
            find: jest.fn().mockResolvedValue([
                {
                    reminder_id: 'r1',
                    status: reminder_status_enum_1.ReminderStatus.ACTIVE,
                    created_at: new Date(),
                },
            ]),
        };
        const occurrences = {
            generateRange: jest.fn().mockResolvedValue(0),
            claimDue: jest
                .fn()
                .mockResolvedValueOnce([occurrence])
                .mockResolvedValueOnce([]),
        };
        const core = { triggerOccurrence: jest.fn().mockResolvedValue({}) };
        const scheduler = new reminderScheduler_service_1.ReminderSchedulerService(reminderRepo, core, occurrences);
        const [first, second] = await Promise.all([
            scheduler.processDueReminders(),
            scheduler.processDueReminders(),
        ]);
        expect(first.claimed + second.claimed).toBe(1);
        expect(core.triggerOccurrence).toHaveBeenCalledTimes(1);
    });
    it('retries a failed occurrence on a later recoverable tick', async () => {
        const triggerOccurrence = jest
            .fn()
            .mockRejectedValueOnce(new Error('delivery'))
            .mockResolvedValueOnce({});
        const scheduler = new reminderScheduler_service_1.ReminderSchedulerService({
            find: jest.fn().mockResolvedValue([]),
        }, { triggerOccurrence }, {
            claimDue: jest.fn().mockResolvedValue([occurrence]),
        });
        await expect(scheduler.processDueReminders()).resolves.toEqual({
            claimed: 1,
            succeeded: 0,
            failed: 1,
        });
        await expect(scheduler.processDueReminders()).resolves.toEqual({
            claimed: 1,
            succeeded: 1,
            failed: 0,
        });
        expect(triggerOccurrence).toHaveBeenCalledTimes(2);
    });
});
