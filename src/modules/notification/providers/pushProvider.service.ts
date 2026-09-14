import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Notification } from 'src/entities/notification/notification.entity';
import { UserDevice } from 'src/entities/auth/user-device.entity';
import {
  NotificationProvider,
  ProviderResult,
} from './notificationProvider.interface';

/**
 * PushProviderService (OPS-100 — delivery truth).
 *
 * This repository has NO push-provider integration: there is no Expo
 * (expo-server-sdk) or Firebase Admin dependency, no provider credentials in
 * configuration, and no delivery-receipt/webhook path. The previous
 * implementation simulated a successful dispatch (log lines + a fabricated
 * `push-<timestamp>` message id) and reported ACCEPTED — fake provider
 * success, which OPS-100 removes.
 *
 * Truthful behaviour now:
 *   - recipient has no active devices → FAILED + NO_ACTIVE_DEVICES
 *     (nothing was sent; deterministic, so FAILED not UNKNOWN);
 *   - devices exist but no real provider is wired → FAILED +
 *     PROVIDER_NOT_CONFIGURED. NEVER ACCEPTED, NEVER DELIVERED, no
 *     fabricated provider message id.
 *
 * When a real provider integration lands (external credentials required —
 * deferred), `send` must be extended to call it here and to return
 * ACCEPTED only for an actual provider acceptance, keeping
 * DELIVERED gated behind real receipt/webhook semantics.
 */
@Injectable()
export class PushProviderService implements NotificationProvider {
  private readonly logger = new Logger(PushProviderService.name);

  constructor(
    @InjectRepository(UserDevice)
    private readonly deviceRepo: Repository<UserDevice>,
  ) {}

  async send(notification: Notification): Promise<ProviderResult> {
    const devices = await this.deviceRepo.find({
      where: { user_id: notification.user_id, is_active: true },
    });

    if (!devices.length) {
      this.logger.warn(
        `No active devices found for user ${notification.user_id}`,
      );
      return {
        status: 'FAILED',
        error_code: 'NO_ACTIVE_DEVICES',
        error_message: 'recipient has no active push devices',
      };
    }

    this.logger.warn(
      `Push delivery for user ${notification.user_id} attempted with ${devices.length} active device(s) but no push provider is integrated — reporting PROVIDER_NOT_CONFIGURED`,
    );
    return {
      status: 'FAILED',
      error_code: 'PROVIDER_NOT_CONFIGURED',
      error_message:
        'no push provider is integrated in this deployment (Expo/Firebase credentials required)',
      metadata: { active_devices: devices.length },
    };
  }

  getName(): string {
    return 'PUSH';
  }

  supportsDeliveryConfirmation(): boolean {
    return false;
  }
}
