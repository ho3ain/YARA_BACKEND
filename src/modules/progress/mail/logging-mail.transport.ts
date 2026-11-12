import { Injectable, Logger } from '@nestjs/common';

import {
  MailSendResult,
  MailTransport,
  OutgoingMail,
  maskEmail,
} from './mail-transport.interface';

/**
 * LoggingMailTransport — the default in development and CI.
 *
 * It reports `accepted: false` on purpose: an export job must not be marked SENT
 * (and `sent_at` must stay null) just because a dev box printed a line. Tests and
 * local runs still get the full audit trail, and the UI can honestly say the
 * report was generated but not delivered.
 */
@Injectable()
export class LoggingMailTransport implements MailTransport {
  readonly name = 'logging';
  private readonly logger = new Logger(LoggingMailTransport.name);

  /** Everything "sent" during this process, for assertions in tests. */
  readonly outbox: Array<OutgoingMail & { at: string }> = [];

  async send(mail: OutgoingMail): Promise<MailSendResult> {
    this.outbox.push({ ...mail, at: new Date().toISOString() });
    const sizes = (mail.attachments ?? [])
      .map(
        (attachment) =>
          `${attachment.filename} (${attachment.content.length} bytes)`,
      )
      .join(', ');
    this.logger.log(
      `[outbox] to=${maskEmail(mail.to)} subject="${mail.subject}" attachments=${sizes || 'none'} — not delivered (MAIL_TRANSPORT=logging)`,
    );
    return {
      accepted: false,
      provider_message_id: null,
      transport: this.name,
      error: 'mail transport is not configured (MAIL_TRANSPORT=logging)',
    };
  }
}
