export const REMINDER_EVENT_VERSION = '1.0' as const;
export const REMINDER_DUE_EVENT = 'REMINDER_DUE' as const;

export interface ReminderEventPayloadV1 {
  version: typeof REMINDER_EVENT_VERSION;
  event_type: typeof REMINDER_DUE_EVENT;
  source: 'reminder-core';
  occurred_at: Date;
  subject: { patient_id: string };
  actor: { user_id: string | null };
  reminder: {
    reminder_id: string;
    entity_type: string;
    entity_id: string;
    critical_reminder_enabled?: boolean;
  };
  occurrence: {
    occurrence_id: string;
    due_at: Date;
  };
  // Legacy dynamic-listener compatibility fields.
  reminderId: string;
  entityId: string;
  userId: string | null;
  triggeredAt: Date;
}
