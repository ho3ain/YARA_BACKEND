"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const activity_log_status_enum_1 = require("../enums/activity-log-status.enum");
const activityAggregation_service_1 = require("./activityAggregation.service");
const activityStreak_service_1 = require("./activityStreak.service");
const plan = { id: 'a1', active: true };
const patient = { patient_id: 'p1', timezone: 'Asia/Tehran' };
describe('Activity aggregation/streak projection', () => {
    it('deterministically rebuilds Stats from operational Logs', async () => {
        const existing = { id: 's1' };
        const statsRepo = {
            findOne: jest.fn().mockResolvedValue(existing),
            create: jest.fn(),
            save: jest.fn((value) => Promise.resolve(value)),
        };
        const logs = [
            { value: 2, status: activity_log_status_enum_1.ActivityLogStatus.DONE },
            { value: 3, status: activity_log_status_enum_1.ActivityLogStatus.DONE },
            { value: null, status: activity_log_status_enum_1.ActivityLogStatus.SKIPPED },
            { value: null, status: activity_log_status_enum_1.ActivityLogStatus.MISSED },
        ];
        const service = new activityAggregation_service_1.ActivityAggregationService(statsRepo, {}, {
            find: jest.fn().mockResolvedValue(logs),
        }, {
            findOne: jest.fn().mockResolvedValue({ reminder_id: 'r1' }),
        }, {
            count: jest.fn().mockResolvedValue(3),
        });
        const first = await service.aggregate(plan, patient, '2026-08-23');
        const second = await service.aggregate(plan, patient, '2026-08-23');
        expect(first).toEqual(second);
        expect(first).toEqual(expect.objectContaining({
            total_value: 5,
            completion_count: 2,
            skipped_count: 1,
            missed_count: 1,
            expected_count: 3,
            completed: true,
            timezone: 'Asia/Tehran',
        }));
        expect(statsRepo.create).not.toHaveBeenCalled();
    });
    it('counts one completed day per Stats row and breaks on missed/inactive', async () => {
        const statsRepo = {
            find: jest.fn().mockResolvedValue([
                { date: '2026-08-23', completed: true, missed_count: 0 },
                { date: '2026-08-22', completed: true, missed_count: 0 },
                { date: '2026-08-21', completed: false, missed_count: 1 },
            ]),
        };
        const planRepo = { findOne: jest.fn().mockResolvedValue(plan) };
        const service = new activityStreak_service_1.ActivityStreakService(statsRepo, planRepo);
        await expect(service.calculateStreak('a1')).resolves.toBe(2);
        planRepo.findOne.mockResolvedValue({ ...plan, active: false });
        await expect(service.calculateStreak('a1')).resolves.toBe(0);
    });
});
