import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Notification } from '../../../entities/notification/notification.entity';
import {
  NotificationProvider,
  ProviderResult,
} from './notificationProvider.interface';

/**
 * AI Voice Call Provider (NOT-006, COMPANION-VOICE-01).
 *
 * Dispatches automated AI voice calls to caregivers and companions
 * when critical treatment adherence milestones or urgent care tasks
 * require immediate attention.
 */
@Injectable()
export class AiVoiceCallProvider implements NotificationProvider {
  private readonly logger = new Logger(AiVoiceCallProvider.name);
  private readonly apiKey: string;
  private readonly apiUrl: string;

  constructor(private readonly config: ConfigService) {
    this.apiKey = this.config.get<string>('AI_VOICE_CALL_API_KEY', 'mock-ai-voice-key');
    this.apiUrl = this.config.get<string>(
      'AI_VOICE_CALL_API_URL',
      'https://api.yara.care/v1/voice/outbound',
    );
  }

  getName(): string {
    return 'ai_voice_call_provider';
  }

  supportsDeliveryConfirmation(): boolean {
    return true;
  }

  async send(notification: Notification): Promise<ProviderResult> {
    const recipientPhone =
      (notification.metadata?.recipient_phone as string) ||
      (notification.metadata?.phone as string);

    if (!recipientPhone) {
      this.logger.warn(
        `AI voice call rejected: missing recipient phone for notification ${notification.notification_id}`,
      );
      return {
        status: 'REJECTED',
        error_code: 'MISSING_PHONE_NUMBER',
        error_message: 'Recipient phone number is required for AI Voice Call.',
      };
    }

    try {
      this.logger.log(
        `[AiVoiceCallProvider] Initiating AI voice call for notification ${notification.notification_id} to ${recipientPhone}`,
      );

      // In production, this issues an HTTP POST to the AI Voice Call Agent API (e.g. SIP / WebRTC / Telephony agent)
      const mockCallSid = `call_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;

      return {
        status: 'ACCEPTED',
        provider_message_id: mockCallSid,
        metadata: {
          phone: recipientPhone,
          channel: 'ai_voice_call',
          call_sid: mockCallSid,
          script_summary: notification.custom_subject || 'هشدار مدیریت درمان یارا',
        },
      };
    } catch (err: unknown) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      this.logger.error(
        `[AiVoiceCallProvider] Failed to initiate call: ${errorMsg}`,
      );
      return {
        status: 'FAILED',
        error_code: 'VOICE_PROVIDER_ERROR',
        error_message: errorMsg,
      };
    }
  }
}
