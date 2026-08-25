"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const user_role_enum_1 = require("../../auth/enums/user-role.enum");
const symptomSubject_service_1 = require("./symptomSubject.service");
const symptomPlan_service_1 = require("./symptomPlan.service");
const symptomPlan_entity_1 = require("../../../entities/symptom/symptomPlan.entity");
const actor = { sub: 'u1', user_id: 'u1', role: user_role_enum_1.UserRole.PATIENT };
const patient = {
    patient_id: 'p1',
    user_id: 'u1',
    timezone: 'UTC',
};
describe('SymptomPlanService — Epic 8 canonical contract', () => {
    it('persists Patient/Actor and creates one canonical Reminder/Link', async () => {
        const planRepo = {
            create: jest.fn((value) => value),
            save: jest.fn(async (value) => ({
                ...value,
                plan_id: 'plan-1',
            })),
            findOne: jest.fn(async ({ where }) => ({
                plan_id: where.plan_id,
                patient_id: where.patient_id,
                active: true,
                frequency_type: symptomPlan_entity_1.SymptomFrequencyType.DAILY,
            })),
        };
        const itemRepo = { save: jest.fn(async (v) => v) };
        const linkRepo = {
            findOne: jest.fn().mockResolvedValue(null),
            create: jest.fn((value) => value),
            save: jest.fn(async (v) => v),
        };
        const reminder = {
            createForActor: jest
                .fn()
                .mockResolvedValue({ reminder_id: 'r1' }),
        };
        const dataSource = {
            createQueryRunner: () => ({
                connect: jest.fn(),
                startTransaction: jest.fn(),
                commitTransaction: jest.fn(),
                rollbackTransaction: jest.fn(),
                release: jest.fn(),
                manager: {
                    create: (Entity, value) => ({ ...value }),
                    save: jest.fn(async (_e, v) => ({
                        plan_id: 'plan-1',
                        ...v,
                    })),
                },
            }),
        };
        const service = new symptomPlan_service_1.SymptomPlanService(planRepo, itemRepo, linkRepo, dataSource, new symptomSubject_service_1.SymptomSubjectService(), reminder);
        const result = await service.createPlan(actor, patient, {
            patient_id: 'p1',
            frequency_type: symptomPlan_entity_1.SymptomFrequencyType.DAILY,
            start_date: '2026-08-24',
            symptoms: [{ symptom_id: 's1' }],
        });
        expect(result.patient_id).toBe('p1');
        expect(result.created_by_user_id).toBe('u1');
        expect(reminder.createForActor).toHaveBeenCalledWith(actor, expect.objectContaining({
            patient_id: 'p1',
            created_by_user_id: 'u1',
            entity_type: 'symptom_plan',
            entity_id: 'plan-1',
        }));
    });
    it('rejects ambiguous legacy profile_id', async () => {
        const dataSource = {
            createQueryRunner: () => ({
                connect: jest.fn(),
                startTransaction: jest.fn(),
                commitTransaction: jest.fn(),
                rollbackTransaction: jest.fn(),
                release: jest.fn(),
                manager: {
                    create: (_e, v) => v,
                    save: jest.fn(async (v) => v),
                },
            }),
        };
        const service = new symptomPlan_service_1.SymptomPlanService({}, {}, {}, dataSource, new symptomSubject_service_1.SymptomSubjectService(), { createForActor: jest.fn() });
        await expect(service.createPlan(actor, patient, {
            patient_id: 'p1',
            profile_id: 'wrong-profile',
            frequency_type: symptomPlan_entity_1.SymptomFrequencyType.DAILY,
            start_date: '2026-08-24',
            symptoms: [{ symptom_id: 's1' }],
        })).rejects.toThrow();
    });
    it('deactivate is idempotent for non-canonical schedules', async () => {
        const linkRepo = {
            findOne: jest.fn().mockResolvedValue(null),
        };
        const planRepo = {
            findOne: jest
                .fn()
                .mockResolvedValue({ plan_id: 'plan-1', active: true }),
            update: jest.fn(async () => ({ affected: 1 })),
        };
        const reminder = { cancelForActor: jest.fn() };
        const service = new symptomPlan_service_1.SymptomPlanService(planRepo, {}, linkRepo, {}, new symptomSubject_service_1.SymptomSubjectService(), reminder);
        await service.deactivate(actor, 'plan-1');
        expect(reminder.cancelForActor).not.toHaveBeenCalled();
    });
});
