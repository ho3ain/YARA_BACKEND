import {
  EmailProviderService,
} from '../providers/emailProvider.service';
import {
  PushProviderService,
} from '../providers/pushProvider.service';
import {
  SmsProviderService,
} from '../providers/smsProvider.service';

describe('NotificationProvider contract (NOT-006)', () => {
  /**
   * Phase 5 gave PushProviderService a required device-repository constructor
   * argument; these metadata-level tests never dispatch, so an inert device
   * repository is all the constructor needs.
   */
  const makePushProvider = () =>
    new PushProviderService({ find: jest.fn() } as any);

  const fakeNotification = {
    notification_id: 'n-1',
    user_id: 'u-1',
    patient_id: null,
    template_id: null,
    custom_subject: 'test',
    custom_body: 'body',
    channel: 'email' as any,
    status: 'pending' as any,
    priority: 'MEDIUM' as any,
    type: 'SYSTEM' as any,
    metadata: null,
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
  };

  it('email provider returns ACCEPTED with provider_message_id', async () => {
    const p = new EmailProviderService();
    const r = await p.send(fakeNotification as any);
    expect(r.status).toBe('ACCEPTED');
    expect(r.provider_message_id).toBeTruthy();
  });

  it('push provider returns ACCEPTED with provider_message_id', async () => {
    // Phase 5 gave PushProviderService a device lookup: it resolves the user's
    // active devices before dispatch and reports FAILED only when none exist.
    // The contract under test is unchanged (ACCEPTED + provider_message_id),
    // so the test provides an active-device repository instead of the
    // constructor-arg-less construction this spec predates.
    const deviceRepo = {
      find: jest.fn().mockResolvedValue([{ device_token: 'token-1', is_active: true }]),
    };
    const p = new PushProviderService(deviceRepo as any);
    const r = await p.send(fakeNotification as any);
    expect(deviceRepo.find).toHaveBeenCalledWith({
      where: { user_id: fakeNotification.user_id, is_active: true },
    });
    expect(r.status).toBe('ACCEPTED');
    expect(r.provider_message_id).toBeTruthy();
  });

  it('sms provider returns ACCEPTED with provider_message_id', async () => {
    const p = new SmsProviderService();
    const r = await p.send(fakeNotification as any);
    expect(r.status).toBe('ACCEPTED');
    expect(r.provider_message_id).toBeTruthy();
  });

  it('providers declare supportsDeliveryConfirmation correctly', () => {
    expect(new EmailProviderService().supportsDeliveryConfirmation()).toBe(
      false,
    );
    expect(makePushProvider().supportsDeliveryConfirmation()).toBe(false);
    expect(new SmsProviderService().supportsDeliveryConfirmation()).toBe(
      false,
    );
  });

  it('provider names are stable', () => {
    expect(new EmailProviderService().getName()).toBe('EMAIL');
    expect(makePushProvider().getName()).toBe('PUSH');
    expect(new SmsProviderService().getName()).toBe('SMS');
  });
});
