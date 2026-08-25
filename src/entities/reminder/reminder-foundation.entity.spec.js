"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const typeorm_1 = require("typeorm");
const reminder_execution_entity_1 = require("./reminder-execution.entity");
const reminder_occurrence_entity_1 = require("./reminder-occurrence.entity");
const reminder_entity_1 = require("./reminder.entity");
const metadata = (0, typeorm_1.getMetadataArgsStorage)();
describe('Reminder foundation entity contracts', () => {
    it('separates Patient subject from creator Actor', () => {
        const patient = metadata.relations.find((item) => item.target === reminder_entity_1.Reminder && item.propertyName === 'patient');
        const creator = metadata.relations.find((item) => item.target === reminder_entity_1.Reminder && item.propertyName === 'created_by');
        expect(patient?.options.onDelete).toBe('RESTRICT');
        expect(creator?.options.onDelete).toBe('SET NULL');
    });
    it('backs technical execution with a required Reminder FK', () => {
        const reminder = metadata.relations.find((item) => item.target === reminder_execution_entity_1.ReminderExecution && item.propertyName === 'reminder');
        const occurrence = metadata.relations.find((item) => item.target === reminder_execution_entity_1.ReminderExecution && item.propertyName === 'occurrence');
        expect(reminder?.options.onDelete).toBe('RESTRICT');
        expect(reminder?.options.nullable).not.toBe(true);
        expect(occurrence?.options.onDelete).toBe('SET NULL');
    });
    it('enforces one occurrence per Reminder/due time', () => {
        const index = metadata.indices.find((item) => item.target === reminder_occurrence_entity_1.ReminderOccurrence &&
            item.name === 'UQ_reminder_occurrence_due');
        expect(index?.unique).toBe(true);
    });
    it('retains occurrence history through restrictive Reminder/Patient relations', () => {
        const relations = metadata.relations.filter((item) => item.target === reminder_occurrence_entity_1.ReminderOccurrence);
        const byProperty = Object.fromEntries(relations.map((relation) => [relation.propertyName, relation.options]));
        expect(byProperty.reminder.onDelete).toBe('RESTRICT');
        expect(byProperty.patient.onDelete).toBe('RESTRICT');
        expect(byProperty.actioned_by.onDelete).toBe('SET NULL');
    });
});
