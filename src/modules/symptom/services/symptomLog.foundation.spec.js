"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const user_role_enum_1 = require("../../auth/enums/user-role.enum");
const symptomSubject_service_1 = require("./symptomSubject.service");
const symptomLog_service_1 = require("./symptomLog.service");
const symptomPlan_entity_1 = require("../../../entities/symptom/symptomPlan.entity");
const common_1 = require("@nestjs/common");
const actor = { sub: 'u1', user_id: 'u1', role: user_role_enum_1.UserRole.PATIENT };
const patient = {
    patient_id: 'p1',
    user_id: 'u1',
    timezone: 'UTC',
};
const makeQueryRunner = (existingToday = null) => ({
    connect: jest.fn(),
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    rollbackTransaction: jest.fn(),
    release: jest.fn(),
    manager: {
        findOne: jest.fn(async () => existingToday),
        create: (_e, v) => v,
        save: jest.fn(async (_e, v) => ({
            log_id: 'log-1',
            ...v,
        })),
    },
});
describe('SymptomLogService — Epic 8 canonical contract', () => {
    it('enforces one log per (patient, plan, day) at the application layer', async () => {
        const existing = {
            log_id: 'log-prev',
            plan_id: 'plan-1',
            patient_id: 'p1',
            recorded_by_user_id: 'u1',
            user_id: 'u1',
            profile_id: 'p1',
            logged_at: new Date(),
            log_day: new Date().toISOString().slice(0, 10),
            timezone: 'UTC',
            mood_score: null,
            note: null,
            legacy_source: null,
            legacy_source_id: null,
            created_at: new Date(),
            plan: undefined,
            patient: undefined,
            recorded_by: undefined,
            items: [],
        };
        const planRepo = {
            findOne: jest.fn(async () => ({
                plan_id: 'plan-1',
                patient_id: 'p1',
                active: true,
                frequency_type: symptomPlan_entity_1.SymptomFrequencyType.DAILY,
            })),
        };
        const logRepo = { findOne: jest.fn() };
        const dataSource = { createQueryRunner: () => makeQueryRunner(existing) };
        const service = new symptomLog_service_1.SymptomLogService(planRepo, logRepo, dataSource, new symptomSubject_service_1.SymptomSubjectService());
        await expect(service.createLog(actor, patient, {
            plan_id: 'plan-1',
            items: [{ symptom_id: 's1', severity: 5 }],
        })).rejects.toBeInstanceOf(common_1.ConflictException);
    });
    it('rejects severity outside [0, 10]', async () => {
        const planRepo = {
            findOne: jest.fn(async () => ({
                plan_id: 'plan-1',
                patient_id: 'p1',
                active: true,
                frequency_type: symptomPlan_entity_1.SymptomFrequencyType.DAILY,
            })),
        };
        const logRepo = { findOne: jest.fn() };
        const dataSource = { createQueryRunner: () => makeQueryRunner(null) };
        const service = new symptomLog_service_1.SymptomLogService(planRepo, logRepo, dataSource, new symptomSubject_service_1.SymptomSubjectService());
        await expect(service.createLog(actor, patient, {
            plan_id: 'plan-1',
            items: [{ symptom_id: 's1', severity: 11 }],
        })).rejects.toBeInstanceOf(common_1.BadRequestException);
        await expect(service.createLog(actor, patient, {
            plan_id: 'plan-1',
            items: [{ symptom_id: 's1', severity: -1 }],
        })).rejects.toBeInstanceOf(common_1.BadRequestException);
    });
    it('rejects mood_score outside [0, 10]', async () => {
        const planRepo = {
            findOne: jest.fn(async () => ({
                plan_id: 'plan-1',
                patient_id: 'p1',
                active: true,
                frequency_type: symptomPlan_entity_1.SymptomFrequencyType.DAILY,
            })),
        };
        const logRepo = { findOne: jest.fn() };
        const dataSource = { createQueryRunner: () => makeQueryRunner(null) };
        const service = new symptomLog_service_1.SymptomLogService(planRepo, logRepo, dataSource, new symptomSubject_service_1.SymptomSubjectService());
        await expect(service.createLog(actor, patient, {
            plan_id: 'plan-1',
            mood_score: 12,
            items: [{ symptom_id: 's1', severity: 5 }],
        })).rejects.toBeInstanceOf(common_1.BadRequestException);
    });
    it('rejects log creation when plan patient_id does not match', async () => {
        const planRepo = {
            findOne: jest.fn(async () => ({
                plan_id: 'plan-1',
                patient_id: 'someone-else',
                active: true,
                frequency_type: symptomPlan_entity_1.SymptomFrequencyType.DAILY,
            })),
        };
        const logRepo = { findOne: jest.fn() };
        const dataSource = { createQueryRunner: () => makeQueryRunner(null) };
        const service = new symptomLog_service_1.SymptomLogService(planRepo, logRepo, dataSource, new symptomSubject_service_1.SymptomSubjectService());
        await expect(service.createLog(actor, patient, {
            plan_id: 'plan-1',
            items: [{ symptom_id: 's1', severity: 5 }],
        })).rejects.toBeInstanceOf(common_1.BadRequestException);
    });
});
