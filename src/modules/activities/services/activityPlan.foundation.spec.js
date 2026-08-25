"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const user_role_enum_1 = require("../../auth/enums/user-role.enum");
const activity_frequency_type_enum_1 = require("../enums/activity-frequency-type.enum");
const activityPlan_service_1 = require("./activityPlan.service");
const activitySubject_service_1 = require("./activitySubject.service");
const actor = { sub: 'u1', user_id: 'u1', role: user_role_enum_1.UserRole.PATIENT };
const patient = { patient_id: 'p1', timezone: 'UTC' };
describe('ActivityPlanService canonical reminder integration', () => {
    it('persists Patient/Actor and creates one canonical Reminder/Link', async () => {
        const planRepo = {
            create: jest.fn((value) => value),
            save: jest.fn((value) => Promise.resolve({ id: 'a1', ...value })),
        };
        const linkRepo = {
            findOne: jest.fn().mockResolvedValue(null),
            create: jest.fn((value) => value),
            save: jest.fn((value) => Promise.resolve(value)),
        };
        const reminder = {
            createForActor: jest.fn().mockResolvedValue({ reminder_id: 'r1' }),
        };
        const service = new activityPlan_service_1.ActivityPlanService(planRepo, linkRepo, {
            exist: jest.fn().mockResolvedValue(true),
        }, reminder, new activitySubject_service_1.ActivitySubjectService());
        const result = await service.createPlan(actor, patient, {
            patient_id: 'p1',
            template_id: 't1',
            frequency_type: activity_frequency_type_enum_1.ActivityFrequencyType.DAILY,
            frequency_config: { reminder_times: ['08:00', '20:00'] },
        });
        expect(result.patient_id).toBe('p1');
        expect(result.created_by_user_id).toBe('u1');
        expect(reminder.createForActor).toHaveBeenCalledWith(actor, expect.objectContaining({
            patient_id: 'p1',
            entity_type: 'activity_plan',
            schedule_config: { type: 'daily', times: ['08:00', '20:00'] },
        }));
        expect(linkRepo.save).toHaveBeenCalledTimes(1);
    });
});
