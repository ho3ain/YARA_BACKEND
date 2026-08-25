"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const user_role_enum_1 = require("../../auth/enums/user-role.enum");
const reminder_entity_type_enum_1 = require("../enums/reminder-entity-type.enum");
const reminder_status_enum_1 = require("../enums/reminder-status.enum");
const reminderCore_service_1 = require("./reminderCore.service");
const actor = { sub: 'u1', user_id: 'u1', role: user_role_enum_1.UserRole.PATIENT };
function setup(accessError) {
    const reminderRepo = {
        create: jest.fn((value) => value),
        save: jest.fn((value) => Promise.resolve({ reminder_id: 'r1', ...value })),
        findOne: jest.fn(),
    };
    const occurrences = {
        generateRange: jest.fn().mockResolvedValue(1),
        cancelFuture: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const patientAccess = {
        resolvePatientForActor: accessError
            ? jest.fn().mockRejectedValue(accessError)
            : jest.fn().mockResolvedValue({ patient_id: 'p1' }),
    };
    const service = new reminderCore_service_1.ReminderCoreService(reminderRepo, {}, {}, occurrences, patientAccess);
    return { service, reminderRepo, occurrences, patientAccess };
}
const createDto = {
    patient_id: 'p1',
    entity_type: reminder_entity_type_enum_1.ReminderEntityType.MEDICATION,
    entity_id: '11111111-1111-4111-8111-111111111111',
    schedule_config: { type: 'daily', hour: 8 },
};
describe('ReminderCoreService ownership and lifecycle', () => {
    it('creates a self Reminder with distinct Patient and Actor', async () => {
        const { service, reminderRepo } = setup();
        const result = await service.createForActor(actor, createDto);
        expect(result.patient_id).toBe('p1');
        expect(result.created_by_user_id).toBe('u1');
        expect(result.status).toBe(reminder_status_enum_1.ReminderStatus.ACTIVE);
        expect(reminderRepo.save).toHaveBeenCalled();
    });
    it('supports authorized caregiver creation through PatientAccessService', async () => {
        const caregiver = {
            sub: 'u2',
            user_id: 'u2',
            role: user_role_enum_1.UserRole.CAREGIVER,
        };
        const { service, patientAccess } = setup();
        await service.createForActor(caregiver, createDto);
        expect(patientAccess.resolvePatientForActor).toHaveBeenCalledWith(caregiver, 'p1', 'manage_reminders');
    });
    it('rejects an unauthorized actor before persistence', async () => {
        const { service, reminderRepo } = setup(new common_1.ForbiddenException());
        await expect(service.createForActor(actor, createDto)).rejects.toThrow(common_1.ForbiddenException);
        expect(reminderRepo.save).not.toHaveBeenCalled();
    });
    it('pauses idempotently and preserves occurrence history', async () => {
        const reminder = {
            reminder_id: 'r1',
            patient_id: 'p1',
            status: reminder_status_enum_1.ReminderStatus.PAUSED,
            is_active: false,
        };
        const { service, reminderRepo, occurrences } = setup();
        reminderRepo.findOne.mockResolvedValue(reminder);
        await expect(service.pauseForActor(actor, 'r1')).resolves.toBe(reminder);
        expect(occurrences.cancelFuture).not.toHaveBeenCalled();
    });
    it('cancel stops future scheduling without deleting Reminder', async () => {
        const reminder = {
            reminder_id: 'r1',
            patient_id: 'p1',
            status: reminder_status_enum_1.ReminderStatus.ACTIVE,
            is_active: true,
        };
        const { service, reminderRepo, occurrences } = setup();
        reminderRepo.findOne.mockResolvedValue(reminder);
        const result = await service.cancelForActor(actor, 'r1');
        expect(result.status).toBe(reminder_status_enum_1.ReminderStatus.CANCELLED);
        expect(occurrences.cancelFuture).toHaveBeenCalledWith('r1');
        expect(reminderRepo.save).toHaveBeenCalled();
        await expect(service.cancelForActor(actor, 'r1')).resolves.toEqual(expect.objectContaining({ status: reminder_status_enum_1.ReminderStatus.CANCELLED }));
    });
    it('resume regenerates future occurrences without changing history', async () => {
        const reminder = {
            reminder_id: 'r1',
            patient_id: 'p1',
            status: reminder_status_enum_1.ReminderStatus.PAUSED,
            is_active: false,
            schedule_config: {
                type: 'once_daily',
                start_at: '2026-08-23T00:00:00Z',
                times: ['08:00:00'],
            },
            timezone: 'UTC',
        };
        const { service, reminderRepo, occurrences } = setup();
        reminderRepo.findOne.mockResolvedValue(reminder);
        const result = await service.resumeForActor(actor, 'r1');
        expect(result.status).toBe(reminder_status_enum_1.ReminderStatus.ACTIVE);
        expect(occurrences.generateRange).toHaveBeenCalled();
        expect(occurrences.cancelFuture).not.toHaveBeenCalled();
    });
    it('technical dispatch does not complete the Reminder schedule', async () => {
        const activeReminder = {
            reminder_id: 'r1',
            patient_id: 'p1',
            status: reminder_status_enum_1.ReminderStatus.ACTIVE,
            schedule_config: {
                type: 'once_daily',
                start_at: '2026-08-23T00:00:00Z',
                times: ['08:00:00'],
            },
            timezone: 'UTC',
            execution_count: 0,
        };
        const executionRepo = {
            count: jest.fn().mockResolvedValue(0),
            create: jest.fn((value) => value),
            save: jest.fn((value) => Promise.resolve({ execution_id: 'e1', ...value })),
        };
        const occurrenceService = {
            markDispatched: jest.fn(),
            releaseClaim: jest.fn(),
        };
        const reminderRepo = {
            findOne: jest.fn().mockResolvedValue(activeReminder),
            save: jest.fn((value) => Promise.resolve(value)),
        };
        const service = new reminderCore_service_1.ReminderCoreService(reminderRepo, executionRepo, {
            emitReminder: jest.fn().mockResolvedValue({}),
        }, occurrenceService, {});
        await service.triggerOccurrence({
            occurrence_id: 'o1',
            reminder_id: 'r1',
            patient_id: 'p1',
            due_at: new Date('2026-08-23T08:00:00Z'),
        });
        expect(activeReminder.status).toBe(reminder_status_enum_1.ReminderStatus.ACTIVE);
        expect(occurrenceService.markDispatched).toHaveBeenCalledWith('o1');
    });
    it('edit cancels only future due items then regenerates the new schedule', async () => {
        const reminder = {
            reminder_id: 'r1',
            patient_id: 'p1',
            status: reminder_status_enum_1.ReminderStatus.ACTIVE,
            is_active: true,
            schedule_config: {
                type: 'once_daily',
                start_at: '2026-08-23T00:00:00Z',
                times: ['08:00:00'],
            },
            timezone: 'UTC',
        };
        const { service, reminderRepo, occurrences } = setup();
        reminderRepo.findOne.mockResolvedValue(reminder);
        await service.updateForActor(actor, 'r1', {
            schedule_config: { type: 'daily', hour: 9 },
        });
        expect(occurrences.cancelFuture).toHaveBeenCalledWith('r1', expect.any(Date));
        expect(occurrences.generateRange).toHaveBeenCalled();
    });
});
