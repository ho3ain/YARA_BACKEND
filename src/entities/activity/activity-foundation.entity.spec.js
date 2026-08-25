"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const typeorm_1 = require("typeorm");
const activity_daily_stats_entity_1 = require("./activity-daily-stats.entity");
const activity_log_entity_1 = require("./activity-log.entity");
const activity_plan_entity_1 = require("./activity-plan.entity");
const activity_reminder_link_entity_1 = require("./activity-reminder-link.entity");
const reminder_interaction_entity_1 = require("./reminder-interaction.entity");
const metadata = (0, typeorm_1.getMetadataArgsStorage)();
describe('Activity entity foundation', () => {
    it('separates Patient subject and Actor on Plan/Log', () => {
        for (const target of [activity_plan_entity_1.ActivityPlan, activity_log_entity_1.ActivityLog]) {
            const properties = metadata.relations
                .filter((r) => r.target === target)
                .map((r) => r.propertyName);
            expect(properties).toEqual(expect.arrayContaining(['patient']));
        }
        expect(metadata.relations.some((r) => r.target === activity_plan_entity_1.ActivityPlan && r.propertyName === 'created_by')).toBe(true);
        expect(metadata.relations.some((r) => r.target === activity_log_entity_1.ActivityLog && r.propertyName === 'recorded_by')).toBe(true);
    });
    it('uses real Plan/Reminder relations for integration link', () => {
        const properties = metadata.relations
            .filter((r) => r.target === activity_reminder_link_entity_1.ActivityReminderLink)
            .map((r) => r.propertyName);
        expect(properties).toEqual(expect.arrayContaining(['activity_plan', 'reminder']));
        const unique = metadata.indices.find((i) => i.target === activity_reminder_link_entity_1.ActivityReminderLink &&
            i.name === 'UQ_activity_reminder_link_plan');
        expect(unique?.unique).toBe(true);
    });
    it('makes Stats rebuildable and unique per Patient/Plan/day', () => {
        const unique = metadata.indices.find((i) => i.target === activity_daily_stats_entity_1.ActivityDailyStats &&
            i.name === 'UQ_activity_daily_stats_patient_plan_date');
        expect(unique?.unique).toBe(true);
    });
    it('relates Interaction to Reminder, Occurrence, Plan and Patient', () => {
        const properties = metadata.relations
            .filter((r) => r.target === reminder_interaction_entity_1.ReminderInteraction)
            .map((r) => r.propertyName);
        expect(properties).toEqual(expect.arrayContaining([
            'reminder',
            'reminder_occurrence',
            'activity_plan',
            'patient',
        ]));
    });
});
