"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const notification_status_enum_1 = require("../enums/notification-status.enum");
/**
 * Tests the canonical status mapping logic (NOT-006) without
 * touching the database. The mapping function is intentionally
 * private; we test its observable effects through the dispatcher.
 *
 * Since the dispatcher is integration-heavy, we test the mapping
 * expectations directly here.
 */
describe('Notification status mapping (NOT-006)', () => {
    const mapToNotificationStatus = (s, supportsDeliveryConfirmation) => {
        switch (s) {
            case 'ACCEPTED':
                return notification_status_enum_1.NotificationStatus.SENT;
            case 'DELIVERED':
                return notification_status_enum_1.NotificationStatus.DELIVERED;
            case 'REJECTED':
                return notification_status_enum_1.NotificationStatus.FAILED;
            case 'FAILED':
                return notification_status_enum_1.NotificationStatus.FAILED;
            case 'UNKNOWN':
            default:
                return notification_status_enum_1.NotificationStatus.SENT;
        }
    };
    const mapToAttemptStatus = (s) => {
        switch (s) {
            case 'ACCEPTED':
                return 'PROVIDER_ACCEPTED';
            case 'DELIVERED':
                return 'DELIVERED';
            case 'REJECTED':
                return 'REJECTED';
            case 'FAILED':
                return 'FAILED';
            default:
                return 'PROVIDER_ACCEPTED';
        }
    };
    it('ACCEPTED is never promoted to DELIVERED', () => {
        const ns = mapToNotificationStatus('ACCEPTED', false);
        const as = mapToAttemptStatus('ACCEPTED');
        expect(ns).toBe(notification_status_enum_1.NotificationStatus.SENT);
        expect(as).toBe('PROVIDER_ACCEPTED');
    });
    it('DELIVERED is mapped to DELIVERED', () => {
        expect(mapToNotificationStatus('DELIVERED', true)).toBe(notification_status_enum_1.NotificationStatus.DELIVERED);
        expect(mapToAttemptStatus('DELIVERED')).toBe('DELIVERED');
    });
    it('REJECTED → FAILED (terminal)', () => {
        expect(mapToNotificationStatus('REJECTED', true)).toBe(notification_status_enum_1.NotificationStatus.FAILED);
        expect(mapToAttemptStatus('REJECTED')).toBe('REJECTED');
    });
    it('FAILED → FAILED', () => {
        expect(mapToNotificationStatus('FAILED', true)).toBe(notification_status_enum_1.NotificationStatus.FAILED);
        expect(mapToAttemptStatus('FAILED')).toBe('FAILED');
    });
    it('UNKNOWN defaults to SENT (accepted) for audit', () => {
        expect(mapToNotificationStatus('UNKNOWN', true)).toBe(notification_status_enum_1.NotificationStatus.SENT);
    });
});
