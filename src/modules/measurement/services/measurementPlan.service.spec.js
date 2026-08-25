"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const measurement_frequency_type_enum_1 = require("../enums/measurement-frequency-type.enum");
const measurementPlan_service_1 = require("./measurementPlan.service");
const patient = { patient_id: 'p1', timezone: 'Asia/Tehran' };
describe('MeasurementPlanService canonical ownership', () => {
    it('persists Patient subject and Actor separately and reuses Reminder contract', async () => {
        const planRepo = {
            create: jest.fn((value) => value),
            save: jest.fn((value) => Promise.resolve({ id: 'plan1', ...value })),
        };
        const reminder = { createReminder: jest.fn().mockResolvedValue({}) };
        const service = new measurementPlan_service_1.MeasurementPlanService(planRepo, {
            findOne: jest.fn().mockResolvedValue({
                id: 'd1',
                is_active: true,
                supports_reminder: true,
            }),
        }, {
            validateFrequency: jest.fn(),
        }, {
            assertUnitAllowed: jest.fn(),
        }, {
            validateLegacyRecipient: jest.fn(),
        }, reminder);
        const result = await service.create('u1', patient, {
            patient_id: 'p1',
            measurement_definition_id: 'd1',
            frequency_type: measurement_frequency_type_enum_1.MeasurementFrequencyType.DAILY,
            times_of_day: ['08:00'],
            selected_unit_code: 'kg',
            reminder_enabled: true,
        });
        expect(result.patient_id).toBe('p1');
        expect(result.created_by_user_id).toBe('u1');
        expect(reminder.createReminder).toHaveBeenCalledWith(expect.objectContaining({
            patient_id: 'p1',
            created_by_user_id: 'u1',
            entity_type: 'measurement_plan',
        }));
    });
});
