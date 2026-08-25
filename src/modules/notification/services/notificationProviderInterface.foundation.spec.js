"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const emailProvider_service_1 = require("../providers/emailProvider.service");
const pushProvider_service_1 = require("../providers/pushProvider.service");
const smsProvider_service_1 = require("../providers/smsProvider.service");
describe('NotificationProvider contract (NOT-006)', () => {
    const fakeNotification = {
        notification_id: 'n-1',
        user_id: 'u-1',
        patient_id: null,
        template_id: null,
        custom_subject: 'test',
        custom_body: 'body',
        channel: 'email',
        status: 'pending',
        priority: 'MEDIUM',
        type: 'SYSTEM',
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
        const p = new emailProvider_service_1.EmailProviderService();
        const r = await p.send(fakeNotification);
        expect(r.status).toBe('ACCEPTED');
        expect(r.provider_message_id).toBeTruthy();
    });
    it('push provider returns ACCEPTED with provider_message_id', async () => {
        const p = new pushProvider_service_1.PushProviderService();
        const r = await p.send(fakeNotification);
        expect(r.status).toBe('ACCEPTED');
        expect(r.provider_message_id).toBeTruthy();
    });
    it('sms provider returns ACCEPTED with provider_message_id', async () => {
        const p = new smsProvider_service_1.SmsProviderService();
        const r = await p.send(fakeNotification);
        expect(r.status).toBe('ACCEPTED');
        expect(r.provider_message_id).toBeTruthy();
    });
    it('providers declare supportsDeliveryConfirmation correctly', () => {
        expect(new emailProvider_service_1.EmailProviderService().supportsDeliveryConfirmation()).toBe(false);
        expect(new pushProvider_service_1.PushProviderService().supportsDeliveryConfirmation()).toBe(false);
        expect(new smsProvider_service_1.SmsProviderService().supportsDeliveryConfirmation()).toBe(false);
    });
    it('provider names are stable', () => {
        expect(new emailProvider_service_1.EmailProviderService().getName()).toBe('EMAIL');
        expect(new pushProvider_service_1.PushProviderService().getName()).toBe('PUSH');
        expect(new smsProvider_service_1.SmsProviderService().getName()).toBe('SMS');
    });
});
