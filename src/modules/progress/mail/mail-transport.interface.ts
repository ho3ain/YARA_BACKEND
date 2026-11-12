import { createHash } from 'crypto';

export interface MailAttachment {
  filename: string;
  content: Buffer;
  contentType: string;
  /** true → shown inline by mail clients (we never use it; PDFs are attached). */
  inline?: boolean;
}

export interface OutgoingMail {
  to: string;
  subject: string;
  /** Plain-text body. Always sent, even when `html` is present. */
  text: string;
  html?: string;
  attachments?: MailAttachment[];
  /** Idempotency hint forwarded to providers that support it. */
  requestId?: string;
}

export interface MailSendResult {
  accepted: boolean;
  provider_message_id: string | null;
  transport: string;
  error?: string;
}

export const MAIL_TRANSPORT = 'MAIL_TRANSPORT';

/**
 * MailTransport — the seam between "we produced a PDF" and "it reached an inbox".
 *
 * The notification module's `EmailProviderService` is a stub wired to the
 * notification pipeline (`Notification` rows, delivery webhooks) and cannot
 * carry an attachment, so the Progress export uses this smaller, honest
 * interface instead of pretending the stub sends mail:
 *
 *   - `logging` (default, dev/CI): records the message and accepts it. Never
 *     silently claims a delivery, and `sent_at` on the export job is only set
 *     when a real transport accepted the message;
 *   - `smtp`: nodemailer, configured through env. TLS is attempted by default.
 *
 * An oversized attachment or an unparseable recipient must fail *loudly*: a
 * medical report that silently vanished is worse than a failed export the user
 * can retry.
 */
export interface MailTransport {
  readonly name: string;
  send(mail: OutgoingMail): Promise<MailSendResult>;
}

/** 'a***@example.com' — what we are allowed to keep next to an export job. */
export function maskEmail(email: string): string {
  const value = (email ?? '').trim().toLowerCase();
  const at = value.lastIndexOf('@');
  if (at <= 0) return '***';
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  const head = local.slice(0, Math.min(2, local.length));
  return `${head}${'*'.repeat(Math.max(3, local.length - head.length))}@${domain}`;
}

/**
 * Salted, truncated SHA-256 of an IP — enough to spot one client hammering the
 * share endpoint, useless for identifying a person (and never reversible).
 */
export function hashIp(ip: string | undefined | null): string | null {
  if (!ip) return null;
  return createHash('sha256')
    .update(`salamat-ip:${ip}`)
    .digest('hex')
    .slice(0, 32);
}
