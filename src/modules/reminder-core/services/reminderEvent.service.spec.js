"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const reminder_event_contract_1 = require("../contracts/reminder-event.contract");
const reminderEvent_service_1 = require("./reminderEvent.service");
describe('ReminderEventService canonical payload', () => {
    it('emits subject, actor, type and version while preserving legacy fields', async () => {
        const emitAsync = jest.fn().mockResolvedValue([]);
        const service = new reminderEvent_service_1.ReminderEventService({
            emitAsync,
        });
        const reminder = {
            reminder_id: 'r1',
            patient_id: 'p1',
            created_by_user_id: 'u1',
            user_id: null,
            entity_type: 'medication',
            entity_id: '11111111-1111-4111-8111-111111111111',
        };
        const occurrence = {
            occurrence_id: 'o1',
            patient_id: 'p1',
            due_at: new Date('2026-08-23T08:00:00Z'),
        };
        const payload = await service.emitReminder(reminder, occurrence);
        expect(payload).toEqual(expect.objectContaining({
            version: reminder_event_contract_1.REMINDER_EVENT_VERSION,
            event_type: reminder_event_contract_1.REMINDER_DUE_EVENT,
            subject: { patient_id: 'p1' },
            actor: { user_id: 'u1' },
            reminderId: 'r1',
            entityId: reminder.entity_id,
            userId: 'u1',
        }));
        expect(emitAsync).toHaveBeenCalledWith('reminder.trigger.medication', payload);
    });
});
