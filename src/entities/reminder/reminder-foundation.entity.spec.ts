import { getMetadataArgsStorage } from 'typeorm';
import { ReminderExecution } from './reminder-execution.entity';
import { ReminderOccurrence } from './reminder-occurrence.entity';
import { Reminder } from './reminder.entity';

const metadata = getMetadataArgsStorage();

describe('Reminder foundation entity contracts', () => {
  it('separates Patient subject from creator Actor', () => {
    const patient = metadata.relations.find(
      (item) => item.target === Reminder && item.propertyName === 'patient',
    );
    const creator = metadata.relations.find(
      (item) => item.target === Reminder && item.propertyName === 'created_by',
    );
    expect(patient?.options.onDelete).toBe('RESTRICT');
    expect(creator?.options.onDelete).toBe('SET NULL');
  });

  it('backs technical execution with a required Reminder FK', () => {
    const reminder = metadata.relations.find(
      (item) =>
        item.target === ReminderExecution && item.propertyName === 'reminder',
    );
    const occurrence = metadata.relations.find(
      (item) =>
        item.target === ReminderExecution && item.propertyName === 'occurrence',
    );
    expect(reminder?.options.onDelete).toBe('RESTRICT');
    expect(reminder?.options.nullable).not.toBe(true);
    expect(occurrence?.options.onDelete).toBe('SET NULL');
  });

  it('enforces one occurrence per Reminder/due time', () => {
    const index = metadata.indices.find(
      (item) =>
        item.target === ReminderOccurrence &&
        item.name === 'UQ_reminder_occurrence_due',
    );
    expect(index?.unique).toBe(true);
  });

  it('retains occurrence history through restrictive Reminder/Patient relations', () => {
    const relations = metadata.relations.filter(
      (item) => item.target === ReminderOccurrence,
    );
    const byProperty = Object.fromEntries(
      relations.map((relation) => [relation.propertyName, relation.options]),
    );
    expect(byProperty.reminder.onDelete).toBe('RESTRICT');
    expect(byProperty.patient.onDelete).toBe('RESTRICT');
    expect(byProperty.actioned_by.onDelete).toBe('SET NULL');
  });
});
