import { NotificationPriority } from '../../../entities/notification/notification.entity';
import { MedicationReminderListener } from './medicationReminder.listener';

describe('MedicationReminderListener critical priority', () => {
  const patient = { patient_id: 'patient-1', user_id: 'user-1' };

  function setup() {
    const notificationCreator = {
      create: jest.fn().mockResolvedValue(undefined),
    };
    const patientRepo = {
      findOne: jest.fn().mockResolvedValue(patient),
    };
    const listener = new MedicationReminderListener(
      notificationCreator as any,
      patientRepo as any,
    );
    return { listener, notificationCreator };
  }

  function payload(critical: boolean | undefined) {
    return {
      version: 1,
      reminderId: 'reminder-1',
      entityId: 'plan-1',
      subject: { patient_id: 'patient-1' },
      occurrence: { occurrence_id: 'occ-1' },
      reminder: { critical_reminder_enabled: critical },
    } as any;
  }

  it('dispatches HIGH priority and carries the critical flag for an opted-in medication', async () => {
    const { listener, notificationCreator } = setup();

    await listener.handleMedicationReminder(payload(true));

    expect(notificationCreator.create).toHaveBeenCalledWith(
      expect.objectContaining({
        priority: NotificationPriority.HIGH,
        metadata: expect.objectContaining({
          critical_reminder_enabled: true,
        }),
      }),
    );
  });

  it('keeps MEDIUM priority when the medication is not opted in', async () => {
    const { listener, notificationCreator } = setup();

    await listener.handleMedicationReminder(payload(undefined));

    expect(notificationCreator.create).toHaveBeenCalledWith(
      expect.objectContaining({
        priority: NotificationPriority.MEDIUM,
        metadata: expect.objectContaining({
          critical_reminder_enabled: false,
        }),
      }),
    );
  });
});
