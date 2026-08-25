"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const user_role_enum_1 = require("../../auth/enums/user-role.enum");
const reminder_schedule_contract_1 = require("../contracts/reminder-schedule.contract");
const reminder_occurrence_status_enum_1 = require("../enums/reminder-occurrence-status.enum");
const reminder_status_enum_1 = require("../enums/reminder-status.enum");
const reminderOccurrence_service_1 = require("./reminderOccurrence.service");
const actor = { sub: 'u1', user_id: 'u1', role: user_role_enum_1.UserRole.PATIENT };
const reminder = {
    reminder_id: 'r1',
    patient_id: 'p1',
    created_by_user_id: 'u1',
    user_id: null,
    entity_type: 'medication',
    entity_id: '11111111-1111-4111-8111-111111111111',
    schedule_config: {
        type: reminder_schedule_contract_1.ReminderScheduleType.ONCE_DAILY,
        start_at: '2026-08-23T00:00:00Z',
        times: ['08:00:00'],
    },
    timezone: 'UTC',
    status: reminder_status_enum_1.ReminderStatus.ACTIVE,
};
function setup(occurrence) {
    const execute = jest.fn().mockResolvedValue({ identifiers: [{}] });
    const query = {
        insert: jest.fn().mockReturnThis(),
        into: jest.fn().mockReturnThis(),
        values: jest.fn().mockReturnThis(),
        orIgnore: jest.fn().mockReturnThis(),
        execute,
    };
    const occurrenceRepo = {
        createQueryBuilder: jest.fn().mockReturnValue(query),
        findOne: jest.fn().mockResolvedValue(occurrence ?? null),
        find: jest.fn().mockResolvedValue([]),
        save: jest.fn((value) => Promise.resolve(value)),
        update: jest.fn().mockResolvedValue({ affected: 1 }),
        create: jest.fn((value) => value),
    };
    const patientAccess = {
        resolvePatientForActor: jest.fn().mockResolvedValue({
            patient_id: 'p1',
            timezone: 'UTC',
        }),
    };
    const dataSource = { transaction: jest.fn() };
    const service = new reminderOccurrence_service_1.ReminderOccurrenceService(occurrenceRepo, {
        find: jest.fn().mockResolvedValue([reminder]),
    }, patientAccess, dataSource);
    return {
        service,
        occurrenceRepo,
        patientAccess,
        query,
        execute,
        dataSource,
    };
}
describe('ReminderOccurrenceService', () => {
    it('generates persistent Today occurrences idempotently', async () => {
        const { service, query } = setup();
        await expect(service.generateRange(reminder, new Date('2026-08-23T00:00:00Z'), new Date('2026-08-23T23:59:59Z'))).resolves.toBe(1);
        expect(query.orIgnore).toHaveBeenCalled();
        expect(query.values).toHaveBeenCalledWith([
            expect.objectContaining({
                patient_id: 'p1',
                reminder_id: 'r1',
                status: reminder_occurrence_status_enum_1.ReminderOccurrenceStatus.DUE,
            }),
        ]);
    });
    it('completes a due occurrence without changing Reminder lifecycle', async () => {
        const occurrence = {
            occurrence_id: 'o1',
            reminder_id: 'r1',
            patient_id: 'p1',
            due_at: new Date(),
            status: reminder_occurrence_status_enum_1.ReminderOccurrenceStatus.DUE,
            reminder,
        };
        const { service } = setup(occurrence);
        const result = await service.applyAction(actor, 'o1', reminder_occurrence_status_enum_1.ReminderOccurrenceStatus.COMPLETED);
        expect(result.status).toBe(reminder_occurrence_status_enum_1.ReminderOccurrenceStatus.COMPLETED);
        expect(reminder.status).toBe(reminder_status_enum_1.ReminderStatus.ACTIVE);
        expect(result.actioned_by_user_id).toBe('u1');
    });
    it.each([
        reminder_occurrence_status_enum_1.ReminderOccurrenceStatus.COMPLETED,
        reminder_occurrence_status_enum_1.ReminderOccurrenceStatus.SKIPPED,
        reminder_occurrence_status_enum_1.ReminderOccurrenceStatus.MISSED,
    ])('makes repeated %s action idempotent', async (status) => {
        const occurrence = {
            occurrence_id: 'o1',
            reminder_id: 'r1',
            patient_id: 'p1',
            due_at: new Date(),
            status,
            reminder,
        };
        const { service, occurrenceRepo } = setup(occurrence);
        await expect(service.applyAction(actor, 'o1', status)).resolves.toBe(occurrence);
        expect(occurrenceRepo.save).not.toHaveBeenCalled();
    });
    it('rejects conflicting historical action transitions', async () => {
        const occurrence = {
            occurrence_id: 'o1',
            reminder_id: 'r1',
            patient_id: 'p1',
            due_at: new Date(),
            status: reminder_occurrence_status_enum_1.ReminderOccurrenceStatus.COMPLETED,
            reminder,
        };
        const { service } = setup(occurrence);
        await expect(service.applyAction(actor, 'o1', reminder_occurrence_status_enum_1.ReminderOccurrenceStatus.SKIPPED)).rejects.toThrow(common_1.ConflictException);
    });
    it('cancels only future due occurrences', async () => {
        const { service, occurrenceRepo } = setup();
        await service.cancelFuture('r1', new Date('2026-08-23T12:00:00Z'));
        expect(occurrenceRepo.update).toHaveBeenCalledWith(expect.objectContaining({
            reminder_id: 'r1',
            status: reminder_occurrence_status_enum_1.ReminderOccurrenceStatus.DUE,
        }), { status: reminder_occurrence_status_enum_1.ReminderOccurrenceStatus.CANCELLED });
    });
    it('claims due occurrences atomically with row locking', async () => {
        const { service, dataSource } = setup();
        const claimedOccurrence = { occurrence_id: 'o-claim' };
        const query = jest.fn().mockResolvedValue([claimedOccurrence]);
        dataSource.transaction.mockImplementation(
        // eslint-disable-next-line @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return
        (callback) => callback({ query }));
        await expect(service.claimDue(1)).resolves.toEqual([claimedOccurrence]);
        expect(query).toHaveBeenCalledWith(expect.stringContaining('FOR UPDATE SKIP LOCKED'), expect.arrayContaining([reminder_occurrence_status_enum_1.ReminderOccurrenceStatus.DUE, 1]));
    });
});
