import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import {
  MailSendResult,
  MailTransport,
  OutgoingMail,
  maskEmail,
} from './mail-transport.interface';

interface SmtpSettings {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  password?: string;
  from: string;
  maxAttachmentBytes: number;
  timeoutMs: number;
}

/**
 * SmtpMailTransport — nodemailer behind the module's own `MailTransport`.
 *
 * nodemailer is loaded lazily and by name so the app still boots in an
 * environment where the package is absent (or where the dependency is not
 * installed for a slim CI image): the export job then fails with a clear
 * "transport unavailable" message instead of the whole API going down.
 */
@Injectable()
export class SmtpMailTransport implements MailTransport {
  readonly name = 'smtp';
  private readonly logger = new Logger(SmtpMailTransport.name);
  private transporter: any | null = null;
  private transporterKey = '';

  constructor(private readonly config: ConfigService) {}

  async send(mail: OutgoingMail): Promise<MailSendResult> {
    const settings = this.settings();
    if (!settings) {
      return {
        accepted: false,
        provider_message_id: null,
        transport: this.name,
        error: 'SMTP_HOST/SMTP_FROM are not configured',
      };
    }

    const oversized = (mail.attachments ?? []).find(
      (attachment) => attachment.content.length > settings.maxAttachmentBytes,
    );
    if (oversized) {
      return {
        accepted: false,
        provider_message_id: null,
        transport: this.name,
        error: `attachment ${oversized.filename} is ${oversized.content.length} bytes, limit ${settings.maxAttachmentBytes}`,
      };
    }

    try {
      const info = await this.transport(settings).sendMail({
        from: settings.from,
        to: mail.to,
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
        attachments: (mail.attachments ?? []).map((attachment) => ({
          filename: attachment.filename,
          content: attachment.content,
          contentType: attachment.contentType,
        })),
        headers: mail.requestId
          ? { 'X-Request-Id': mail.requestId }
          : undefined,
      });
      return {
        accepted: true,
        provider_message_id: String(info?.messageId ?? '') || null,
        transport: this.name,
      };
    } catch (error) {
      const message = (error as Error).message;
      this.logger.error(
        `SMTP delivery to ${maskEmail(mail.to)} failed: ${message.slice(0, 300)}`,
      );
      // The message may contain credentials from the SMTP URL — never persist it
      // verbatim into an export job row.
      return {
        accepted: false,
        provider_message_id: null,
        transport: this.name,
        error: message
          .replace(/(Pass|Auth|Password)[^,\s]*/gi, '$1=***')
          .slice(0, 500),
      };
    }
  }

  private transport(settings: SmtpSettings): any {
    // A config change (host/port) must not keep talking to the old relay.
    const key = `${settings.host}:${settings.port}:${settings.user ?? ''}`;
    if (this.transporter && this.transporterKey === key)
      return this.transporter;

    const nodemailer = require('nodemailer') as {
      createTransport: (options: Record<string, unknown>) => {
        sendMail: (mail: Record<string, unknown>) => Promise<{
          messageId?: string;
        }>;
      };
    }; // nodemailer's `createTransport` overloads are typed against its own option
    // bag; we build the pool options dynamically from env, so the literal has no
    // static shape to check against.
    const options: Record<string, unknown> = {
      host: settings.host,
      port: settings.port,
      secure: settings.secure,
      timeout: settings.timeoutMs,
      connectionTimeout: settings.timeoutMs,
      greetingTimeout: settings.timeoutMs,
    };
    if (settings.user) {
      options.auth = { user: settings.user, pass: settings.password };
    }
    this.transporter = nodemailer.createTransport(options);
    this.transporterKey = key;
    return this.transporter;
  }

  private settings(): SmtpSettings | null {
    const host = this.config.get<string>('SMTP_HOST');
    const from = this.config.get<string>('MAIL_FROM');
    if (!host || !from) return null;
    const port = Number(this.config.get<string>('SMTP_PORT') ?? 587);
    return {
      host,
      port: Number.isFinite(port) ? port : 587,
      secure: this.config.get<string>('SMTP_SECURE') === 'true' || port === 465,
      user: this.config.get<string>('SMTP_USER'),
      password: this.config.get<string>('SMTP_PASSWORD'),
      from,
      maxAttachmentBytes: Number(
        this.config.get<string>('SMTP_MAX_ATTACHMENT_BYTES') ?? 20_971_520,
      ),
      timeoutMs: Number(this.config.get<string>('SMTP_TIMEOUT_MS') ?? 15_000),
    };
  }
}
