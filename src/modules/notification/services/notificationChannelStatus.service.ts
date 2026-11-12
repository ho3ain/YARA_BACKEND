import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { NotificationAttempt } from 'src/entities/notification/notification-attempt.entity';
import { Notification } from 'src/entities/notification/notification.entity';

export interface ChannelStatus {
  channel: 'in_app' | 'email' | 'push' | 'sms';
  /** Whether this deployment has a real delivery path for the channel. */
  configured: boolean;
  /** Stable provider identifier: 'DATABASE' | 'SMTP' | 'NONE'. */
  provider: 'DATABASE' | 'SMTP' | 'NONE';
  /** Present when configured=false: the machine-readable reason. */
  reason?: 'PROVIDER_NOT_CONFIGURED';
  /** Attempt outcome counts for this channel (only what actually happened). */
  attempts_by_status: Record<string, number>;
  /** Notification lifecycle counts for this channel. */
  notifications_by_status: Record<string, number>;
}

/**
 * OPS-100 — truthful channel status for the admin surface.
 *
 * Aggregates the EXISTING notification_attempts / notifications tables
 * (GROUP BY channel+status — no new tables, no parallel storage) and reports
 * provider configuration as it actually is:
 *
 *   - in_app is always configured (database-only channel);
 *   - email is configured only when MAIL_TRANSPORT=smtp with host+from set
 *     (the repository's single real transport);
 *   - push / SMS have no integrated provider in this repository, so they are
 *     reported as NOT configured with PROVIDER_NOT_CONFIGURED — the UI must
 *     never show them as "sent"/"delivered/0-failed" channels.
 *
 * Aggregates only: no recipient identifiers, no message content.
 */
@Injectable()
export class NotificationChannelStatusService {
  constructor(
    @InjectRepository(NotificationAttempt)
    private readonly attemptRepo: Repository<NotificationAttempt>,
    @InjectRepository(Notification)
    private readonly notificationRepo: Repository<Notification>,
    private readonly config: ConfigService,
  ) {}

  async summary(): Promise<{ channels: ChannelStatus[] }> {
    const attemptRows: Array<{
      channel: string;
      status: string;
      count: string;
    }> = await this.attemptRepo
      .createQueryBuilder('a')
      .select('a.channel', 'channel')
      .addSelect('a.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .groupBy('a.channel')
      .addGroupBy('a.status')
      .getRawMany();

    const notificationRows: Array<{
      channel: string;
      status: string;
      count: string;
    }> = await this.notificationRepo
      .createQueryBuilder('n')
      .select('n.channel', 'channel')
      .addSelect('n.status', 'status')
      .addSelect('COUNT(*)', 'count')
      .groupBy('n.channel')
      .addGroupBy('n.status')
      .getRawMany();

    const attemptsBy = this.pivot(attemptRows);
    const notificationsBy = this.pivot(notificationRows);

    const emailConfigured =
      String(this.config.get('MAIL_TRANSPORT') ?? 'logging').toLowerCase() ===
        'smtp' &&
      Boolean(this.config.get<string>('SMTP_HOST')) &&
      Boolean(this.config.get<string>('MAIL_FROM'));

    const channels: ChannelStatus[] = [
      {
        channel: 'in_app',
        configured: true,
        provider: 'DATABASE',
        attempts_by_status: attemptsBy.in_app ?? {},
        notifications_by_status: notificationsBy.in_app ?? {},
      },
      {
        channel: 'email',
        configured: emailConfigured,
        provider: emailConfigured ? 'SMTP' : 'NONE',
        ...(emailConfigured
          ? {}
          : { reason: 'PROVIDER_NOT_CONFIGURED' as const }),
        attempts_by_status: attemptsBy.email ?? {},
        notifications_by_status: notificationsBy.email ?? {},
      },
      {
        channel: 'push',
        configured: false,
        provider: 'NONE',
        reason: 'PROVIDER_NOT_CONFIGURED',
        attempts_by_status: attemptsBy.push ?? {},
        notifications_by_status: notificationsBy.push ?? {},
      },
      {
        channel: 'sms',
        configured: false,
        provider: 'NONE',
        reason: 'PROVIDER_NOT_CONFIGURED',
        attempts_by_status: attemptsBy.sms ?? {},
        notifications_by_status: notificationsBy.sms ?? {},
      },
    ];

    return { channels };
  }

  private pivot(
    rows: Array<{ channel: string; status: string; count: string }>,
  ): Record<string, Record<string, number>> {
    const out: Record<string, Record<string, number>> = {};
    for (const row of rows) {
      out[row.channel] = out[row.channel] ?? {};
      out[row.channel][row.status] = Number(row.count);
    }
    return out;
  }
}
