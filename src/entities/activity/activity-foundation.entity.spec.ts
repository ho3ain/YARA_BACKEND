import { getMetadataArgsStorage } from 'typeorm';
import { ActivityDailyStats } from './activity-daily-stats.entity';
import { ActivityLog } from './activity-log.entity';
import { ActivityPlan } from './activity-plan.entity';
import { ActivityReminderLink } from './activity-reminder-link.entity';
import { ReminderInteraction } from './reminder-interaction.entity';

const metadata = getMetadataArgsStorage();

describe('Activity entity foundation', () => {
  it('separates Patient subject and Actor on Plan/Log', () => {
    for (const target of [ActivityPlan, ActivityLog]) {
      const properties = metadata.relations
        .filter((r) => r.target === target)
        .map((r) => r.propertyName);
      expect(properties).toEqual(expect.arrayContaining(['patient']));
    }
    expect(
      metadata.relations.some(
        (r) => r.target === ActivityPlan && r.propertyName === 'created_by',
      ),
    ).toBe(true);
    expect(
      metadata.relations.some(
        (r) => r.target === ActivityLog && r.propertyName === 'recorded_by',
      ),
    ).toBe(true);
  });

  it('uses real Plan/Reminder relations for integration link', () => {
    const properties = metadata.relations
      .filter((r) => r.target === ActivityReminderLink)
      .map((r) => r.propertyName);
    expect(properties).toEqual(
      expect.arrayContaining(['activity_plan', 'reminder']),
    );
    const unique = metadata.indices.find(
      (i) =>
        i.target === ActivityReminderLink &&
        i.name === 'UQ_activity_reminder_link_plan',
    );
    expect(unique?.unique).toBe(true);
  });

  it('makes Stats rebuildable and unique per Patient/Plan/day', () => {
    const unique = metadata.indices.find(
      (i) =>
        i.target === ActivityDailyStats &&
        i.name === 'UQ_activity_daily_stats_patient_plan_date',
    );
    expect(unique?.unique).toBe(true);
  });

  it('relates Interaction to Reminder, Occurrence, Plan and Patient', () => {
    const properties = metadata.relations
      .filter((r) => r.target === ReminderInteraction)
      .map((r) => r.propertyName);
    expect(properties).toEqual(
      expect.arrayContaining([
        'reminder',
        'reminder_occurrence',
        'activity_plan',
        'patient',
      ]),
    );
  });
});
