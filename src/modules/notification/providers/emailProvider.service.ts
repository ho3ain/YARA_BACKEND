import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { Notification } from 'src/entities/notification/notification.entity';
import { User } from 'src/entities/auth/user.entity';
import {
  renderMessage,
  resolveMessageLanguage,
} from 'src/common/i18n/message-catalog';
import { MAIL_TRANSPORT } from 'src/modules/progress/mail/mail-transport.interface';
import type { MailTransport } from 'src/modules/progress/mail/mail-transport.interface';
import {
  NotificationProvider,
  ProviderResult,
} from './notificationProvider.interface';

/**
 * EmailProviderService (OPS-100 — delivery truth).
 *
 * Connected to the ONE real mail transport the repository already had
 * (`MAIL_TRANSPORT` → `progress/mail/smtp-mail.transport.ts` behind the
 * `MailTransport` seam). No second SMTP abstraction, no duplicated transport
 * logic, and no simulated success:
 *
 *   - transport hands the message to the configured SMTP server → ACCEPTED.
 *     ACCEPTED is never promoted to DELIVERED: this provider declares
 *     `supportsDeliveryConfirmation() === false` and no email delivery
 *     webhook exists in this repository, so DELIVERED is unreachable here
 *     by design (do not invent one).
 *   - transport refuses because mail is not configured (the logging
 *     transport / missing SMTP_HOST) → FAILED with
 *     error_code PROVIDER_NOT_CONFIGURED. Never ACCEPTED.
 *   - transport attempted and errored → FAILED with the transport's own
 *     scrubbed error (the transport already masks credentials and receiver
 *     addresses before anything is persisted).
 *
 * PII rule (OPS-100 §email review): the message content is exactly the
 * recipient-pipeline-authored `custom_subject`/`custom_body` — or, when the
 * pipeline supplied none, the neutral clinical-data-free catalog copy. No
 * names, medication names, diagnoses or identifiers are added here.
 */
@Injectable()
export class EmailProviderService implements NotificationProvider {
  private readonly logger = new Logger(EmailProviderService.name);

  constructor(
    @Inject(MAIL_TRANSPORT) private readonly mailTransport: MailTransport,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
  ) {}

  async send(notification: Notification): Promise<ProviderResult> {
    const recipient = await this.userRepo.findOne({
      where: { user_id: notification.user_id },
    });
    const to = (recipient?.email ?? '').trim();
    if (!recipient || !to) {
      this.logger.warn(
        `Email send skipped for user ${notification.user_id}: no email address on the account`,
      );
      return {
        status: 'FAILED',
        error_code: 'RECIPIENT_UNAVAILABLE',
        error_message: 'recipient account has no email address',
      };
    }

    const language = resolveMessageLanguage(recipient.preferred_language);
    const subject =
      notification.custom_subject?.trim() ||
      renderMessage(language, 'notification.default.subject');
    const body =
      notification.custom_body?.trim() ||
      renderMessage(language, 'notification.default.body');

    const result = await this.mailTransport.send({
      to,
      subject,
      text: body,
      requestId: `notif-${notification.notification_id}`,
    });

    if (result.accepted) {
      // SMTP accepted the hand-off. This is ACCEPTED — the honest terminal
      // state for a transport with no delivery webhook.
      return {
        status: 'ACCEPTED',
        provider_message_id: result.provider_message_id ?? undefined,
        metadata: { transport: result.transport },
      };
    }

    const notConfigured = /not configured/i.test(result.error ?? '');
    this.logger.warn(
      `Email transport (${result.transport}) did not accept the message: ${result.error ?? 'unknown error'}`,
    );
    return {
      status: 'FAILED',
      error_code: notConfigured
        ? 'PROVIDER_NOT_CONFIGURED'
        : 'SMTP_SEND_FAILED',
      error_message: (
        result.error ?? 'mail transport refused the message'
      ).slice(0, 500),
      metadata: { transport: result.transport },
    };
  }

  getName(): string {
    return 'EMAIL';
  }

  supportsDeliveryConfirmation(): boolean {
    return false;
  }
}
