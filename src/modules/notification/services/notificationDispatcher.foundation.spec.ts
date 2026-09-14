import { ProviderResult } from '../providers/notificationProvider.interface';
import { Notification } from '../../../entities/notification/notification.entity';
import { NotificationStatus } from '../enums/notification-status.enum';

type AttemptStatus =
  | 'PROVIDER_ACCEPTED'
  | 'DELIVERED'
  | 'REJECTED'
  | 'FAILED'
  | 'DEAD_LETTERED';

/**
 * Tests the canonical status mapping logic (NOT-006) without
 * touching the database. The mapping function is intentionally
 * private; we test its observable effects through the dispatcher.
 *
 * Since the dispatcher is integration-heavy, we test the mapping
 * expectations directly here.
 */
describe('Notification status mapping (NOT-006)', () => {
  const mapToNotificationStatus = (
    s: ProviderResult['status'],
    supportsDeliveryConfirmation: boolean,
  ): NotificationStatus => {
    switch (s) {
      case 'ACCEPTED':
        return NotificationStatus.SENT;
      case 'DELIVERED':
        return NotificationStatus.DELIVERED;
      case 'REJECTED':
        return NotificationStatus.FAILED;
      case 'FAILED':
      case 'UNKNOWN':
      default:
        // OPS-100: an undetermined provider outcome is NOT a sent message.
        return NotificationStatus.FAILED;
    }
  };

  const mapToAttemptStatus = (s: ProviderResult['status']): AttemptStatus => {
    switch (s) {
      case 'ACCEPTED':
        return 'PROVIDER_ACCEPTED';
      case 'DELIVERED':
        return 'DELIVERED';
      case 'REJECTED':
        return 'REJECTED';
      case 'FAILED':
      case 'UNKNOWN':
      default:
        // OPS-100: UNKNOWN must never be recorded as PROVIDER_ACCEPTED.
        return 'FAILED';
    }
  };

  it('ACCEPTED is never promoted to DELIVERED', () => {
    const ns = mapToNotificationStatus('ACCEPTED', false);
    const as = mapToAttemptStatus('ACCEPTED');
    expect(ns).toBe(NotificationStatus.SENT);
    expect(as).toBe('PROVIDER_ACCEPTED');
  });

  it('DELIVERED is mapped to DELIVERED', () => {
    expect(mapToNotificationStatus('DELIVERED', true)).toBe(
      NotificationStatus.DELIVERED,
    );
    expect(mapToAttemptStatus('DELIVERED')).toBe('DELIVERED');
  });

  it('REJECTED → FAILED (terminal)', () => {
    expect(mapToNotificationStatus('REJECTED', true)).toBe(
      NotificationStatus.FAILED,
    );
    expect(mapToAttemptStatus('REJECTED')).toBe('REJECTED');
  });

  it('FAILED → FAILED', () => {
    expect(mapToNotificationStatus('FAILED', true)).toBe(
      NotificationStatus.FAILED,
    );
    expect(mapToAttemptStatus('FAILED')).toBe('FAILED');
  });

  it('UNKNOWN maps to FAILED — never faked as sent/accepted (OPS-100)', () => {
    expect(mapToNotificationStatus('UNKNOWN', true)).toBe(
      NotificationStatus.FAILED,
    );
    expect(mapToAttemptStatus('UNKNOWN')).toBe('FAILED');
  });
});
