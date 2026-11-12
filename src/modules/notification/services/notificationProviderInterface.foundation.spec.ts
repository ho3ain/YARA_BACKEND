import { Notification } from '../../../entities/notification/notification.entity';
import { LoggingMailTransport } from 'src/modules/progress/mail/logging-mail.transport';
import { EmailProviderService } from '../providers/emailProvider.service';
import { PushProviderService } from '../providers/pushProvider.service';
import { SmsProviderService } from '../providers/smsProvider.service';

const fakeNotification = {
  notification_id: 'n-1',
  user_id: 'u-1',
  patient_id: null,
  channel: 'push',
  status: 'pending',
  priority: 'MEDIUM',
  type: 'SYSTEM',
  custom_subject: null,
  custom_body: null,
  metadata: null,
  template_id: null,
  sent_at: null,
  delivered_at: null,
  read_at: null,
  reminder_id: null,
  reminder_occurrence_id: null,
  medication_plan_id: null,
  patient_medication_id: null,
  symptom_plan_id: null,
  activity_plan_id: null,
  measurement_plan_id: null,
  retry_count: 0,
  idempotency_key: null,
  created_at: new Date(),
  updated_at: new Date(),
} as unknown as Notification;

/**
 * OPS-100 — the provider contract under delivery truth.
 *
 * The pre-OPS-100 stubs returned simulated ACCEPTED results; those stubs were
 * the exact "fake provider success" this phase removes, so the expectations
 * here assert the truthful contract: no ACCEPTED without a real provider
 * acceptance, no DELIVERED without a real provider acknowledgment, and
 * PROVIDER_NOT_CONFIGURED whenever no provider is wired.
 */
describe('Notification provider truthfulness (OPS-100)', () => {
  it('email provider: transport accepts the hand-off → ACCEPTED, never DELIVERED', async () => {
    const transport = {
      send: jest.fn().mockResolvedValue({
        accepted: true,
        provider_message_id: 'smtp-msg-1',
        transport: 'smtp',
      }),
    };
    const userRepo = {
      findOne: jest.fn().mockResolvedValue({
        user_id: 'u-1',
        email: 'user@example.com',
        preferred_language: 'fa',
      }),
    };
    const p = new EmailProviderService(transport as any, userRepo as any);
    const r = await p.send({ ...fakeNotification });
    expect(r.status).toBe('ACCEPTED');
    expect(r.status).not.toBe('DELIVERED');
    expect(r.provider_message_id).toBe('smtp-msg-1');
    // neutral default copy when the pipeline authored no content
    expect(transport.send).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'user@example.com' }),
    );
  });

  it('email provider: unconfigured transport → FAILED + PROVIDER_NOT_CONFIGURED (never ACCEPTED)', async () => {
    const logging = new LoggingMailTransport(); // returns accepted:false + "not configured"
    const userRepo = {
      findOne: jest.fn().mockResolvedValue({
        user_id: 'u-1',
        email: 'user@example.com',
        preferred_language: 'fa',
      }),
    };
    const p = new EmailProviderService(logging, userRepo as any);
    const r = await p.send({ ...fakeNotification });
    expect(r.status).toBe('FAILED');
    expect(r.status).not.toBe('ACCEPTED');
    expect(r.error_code).toBe('PROVIDER_NOT_CONFIGURED');
    expect(r.provider_message_id).toBeUndefined();
  });

  it('email provider: recipient without an address → FAILED (no send attempted)', async () => {
    const transport = { send: jest.fn() };
    const userRepo = { findOne: jest.fn().mockResolvedValue(null) };
    const p = new EmailProviderService(transport as any, userRepo as any);
    const r = await p.send({ ...fakeNotification });
    expect(r.status).toBe('FAILED');
    expect(r.error_code).toBe('RECIPIENT_UNAVAILABLE');
    expect(transport.send).not.toHaveBeenCalled();
  });

  it('email provider: default content is clinical-data-free (PII review)', async () => {
    const transport = {
      send: jest.fn().mockResolvedValue({
        accepted: true,
        provider_message_id: 'x',
        transport: 'smtp',
      }),
    };
    const userRepo = {
      findOne: jest.fn().mockResolvedValue({
        user_id: 'u-1',
        email: 'user@example.com',
        preferred_language: 'en',
      }),
    };
    const p = new EmailProviderService(transport as any, userRepo as any);
    await p.send({ ...fakeNotification });
    const mail = transport.send.mock.calls[0][0];
    const joined = `${mail.subject} ${mail.text}`;
    // no patient names, no medication/health identifiers may enter a default email
    expect(joined).not.toMatch(/متابazine|بیمار|دارو|تشخیص|نسخه/);
    expect(joined).toMatch(/new (account )?notification/i);
  });

  it('push provider: devices exist, no provider integrated → FAILED + PROVIDER_NOT_CONFIGURED (never ACCEPTED/DELIVERED)', async () => {
    const deviceRepo = {
      find: jest
        .fn()
        .mockResolvedValue([{ device_token: 'token-1', is_active: true }]),
    };
    const p = new PushProviderService(deviceRepo as any);
    const r = await p.send({ ...fakeNotification });
    expect(deviceRepo.find).toHaveBeenCalledWith({
      where: { user_id: fakeNotification.user_id, is_active: true },
    });
    expect(r.status).toBe('FAILED');
    expect(r.status).not.toBe('ACCEPTED');
    expect(r.status).not.toBe('DELIVERED');
    expect(r.error_code).toBe('PROVIDER_NOT_CONFIGURED');
    expect(r.provider_message_id).toBeUndefined();
  });

  it('push provider: no active devices → FAILED + NO_ACTIVE_DEVICES', async () => {
    const deviceRepo = { find: jest.fn().mockResolvedValue([]) };
    const p = new PushProviderService(deviceRepo as any);
    const r = await p.send({ ...fakeNotification });
    expect(r.status).toBe('FAILED');
    expect(r.error_code).toBe('NO_ACTIVE_DEVICES');
  });

  it('sms provider: no gateway integrated → FAILED + PROVIDER_NOT_CONFIGURED (never ACCEPTED/DELIVERED)', async () => {
    const p = new SmsProviderService();
    const r = await p.send({ ...fakeNotification });
    expect(r.status).toBe('FAILED');
    expect(r.status).not.toBe('ACCEPTED');
    expect(r.status).not.toBe('DELIVERED');
    expect(r.error_code).toBe('PROVIDER_NOT_CONFIGURED');
    expect(r.provider_message_id).toBeUndefined();
  });

  it('providers declare supportsDeliveryConfirmation correctly (no delivery webhook exists)', () => {
    const deviceRepo = { find: jest.fn().mockResolvedValue([]) };
    expect(
      new EmailProviderService(
        {} as any,
        {} as any,
      ).supportsDeliveryConfirmation(),
    ).toBe(false);
    expect(
      new PushProviderService(deviceRepo as any).supportsDeliveryConfirmation(),
    ).toBe(false);
    expect(new SmsProviderService().supportsDeliveryConfirmation()).toBe(false);
  });

  it('provider names are stable (NotificationAttempt.provider values)', () => {
    const deviceRepo = { find: jest.fn().mockResolvedValue([]) };
    expect(new EmailProviderService({} as any, {} as any).getName()).toBe(
      'EMAIL',
    );
    expect(new PushProviderService(deviceRepo as any).getName()).toBe('PUSH');
    expect(new SmsProviderService().getName()).toBe('SMS');
  });
});
