import { NotificationCreatorService } from './notificationCreator.service';
import { NotificationChannel } from '../enums/notification-channel.enum';
import {
  NotificationPriority,
  NotificationType,
} from 'src/entities/notification/notification.entity';
import type { Repository } from 'typeorm';

/**
 * «نهفتن نام دارو» (SET-021) is a privacy setting, so the rule is enforced on
 * the server where the payload is built — a client that only hides the name in
 * its own UI still leaks it through push and in-app text written by the API.
 */
function setup(input: { hide: boolean; metadata?: Record<string, unknown> }) {
  const created: Array<Record<string, unknown>> = [];
  const notificationRepo = {
    create: jest.fn((value: Record<string, unknown>) => {
      created.push(value);
      return value;
    }),
    save: jest.fn((values: Array<Record<string, unknown>>) =>
      Promise.resolve(values),
    ),
    findOne: jest.fn().mockResolvedValue(null),
  };
  const service = new (
    NotificationCreatorService as unknown as new (
      ...args: unknown[]
    ) => NotificationCreatorService
  )(
    notificationRepo,
    { findOne: jest.fn().mockResolvedValue(null) },
    { findOne: jest.fn().mockResolvedValue({ user_id: 'u1' }) },
    {
      findOne: jest.fn().mockResolvedValue({ patient_id: 'p1', user_id: 'u1' }),
    },
    {
      getUserPreferences: jest.fn().mockResolvedValue({
        hide_medication_name: input.hide,
        email_enabled: true,
        push_enabled: true,
        in_app_enabled: true,
      }),
    },
    { shouldDispatch: jest.fn().mockReturnValue(true) },
    { enqueue: jest.fn().mockResolvedValue(undefined) },
    { authorizeDelivery: jest.fn().mockResolvedValue({ allowed: true }) },
  );

  return {
    service,
    created,
    run: () =>
      service.create({
        user_id: 'u1',
        patient_id: 'p1',
        channels: [NotificationChannel.IN_APP, NotificationChannel.EMAIL],
        type: NotificationType.REMINDER,
        priority: NotificationPriority.HIGH,
        custom_subject: 'قرص لوزارتان ۵۰ را فراموش نکنید',
        custom_body: 'ساعت ۰۹:۰۰ لوزارتان ۵۰ — یک قرص',
        metadata: input.metadata,
      }),
  };
}

describe('notification medication-name privacy', () => {
  it('replaces the drug name in every channel when the user hid it', async () => {
    const { run, created } = setup({
      hide: true,
      metadata: { medication_name: 'لوزارتان ۵۰' },
    });
    await expect(run()).resolves.toBeDefined();
    expect(created.length).toBe(2);
    for (const entity of created) {
      expect(String(entity.custom_subject)).not.toContain('لوزارتان');
      expect(String(entity.custom_body)).not.toContain('لوزارتان');
      expect(String(entity.custom_body)).toContain('دارو');
    }
  });

  it('leaves the text untouched when the user did not hide it', async () => {
    const { run, created } = setup({
      hide: false,
      metadata: { medication_name: 'لوزارتان ۵۰' },
    });
    await run();
    expect(String(created[0].custom_subject)).toContain('لوزارتان ۵۰');
  });

  it('falls back to neutral copy rather than a half-redacted sentence', async () => {
    const { run, created } = setup({ hide: true });
    await run();
    expect(String(created[0].custom_subject)).toBe('یادآوری');
    expect(String(created[0].custom_body)).toContain('وارد برنامه شوید');
    expect(String(created[0].custom_body)).not.toContain('لوزارتان');
  });
});
