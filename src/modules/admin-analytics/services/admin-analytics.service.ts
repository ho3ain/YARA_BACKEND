import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { ChatConversation } from '../../../entities/communication/chat-conversation.entity';
import { RefillRequest } from '../../../entities/medication/refill-request.entity';
import { ContentInteraction } from '../../content/entities/content-interaction.entity';
import {
  AdminAnalyticsQueryDto,
  AdminAnalyticsWorkspace,
} from '../dtos/admin-analytics.dto';

export interface AdminAnalyticsResponse {
  workspace: AdminAnalyticsWorkspace;
  range: { from: string; to: string };
  /** SUM of `by_status` counts — rows/events created inside the range. */
  total: number;
  /**
   * One row per REAL domain value found in the range (support ticket status /
   * refill status / content interaction kind). Only values that actually
   * occur are listed — no zero-filled status inventory, no invented metrics.
   */
  by_status: Array<{ key: string; count: number }>;
  /**
   * Dense UTC-day series over [from..to] (formula: count = server GROUP BY
   * count for that day, or 0 when the aggregate has no row for it — a day
   * with zero events IS zero, this is completion of the aggregate, not
   * fabrication). Panel renders the days; it never recomputes them.
   */
  trend: Array<{ day: string; count: number }>;
}

const DEFAULT_RANGE_DAYS = 30;
const MAX_RANGE_DAYS = 366;

/**
 * OPS-102 — server-authoritative operations analytics.
 *
 * Every number is one aggregate GROUP BY over the REAL tables
 * (communication.chat_conversations / pharmacy.refill_requests /
 * content.content_interaction); no entity row is ever loaded into memory to
 * be counted, no metric is invented, and NO identifying column is selected —
 * the response is aggregate-only (status/kind + counts + UTC days).
 *
 * Content deliberately reuses the existing content_interaction telemetry
 * (the same source the per-article summary reads) so no counter is
 * double-counted and no parallel analytics store is created.
 *
 * CACHE: none, mirroring AdminOverviewService — a cached summary would make
 * the SQL-equality e2e contract racy and a `stale` path is exactly the
 * silent fallback this phase forbids.
 */
@Injectable()
export class AdminAnalyticsService {
  constructor(
    @InjectRepository(ChatConversation)
    private readonly conversations: Repository<ChatConversation>,
    @InjectRepository(RefillRequest)
    private readonly refills: Repository<RefillRequest>,
    @InjectRepository(ContentInteraction)
    private readonly interactions: Repository<ContentInteraction>,
  ) {}

  async summary(dto: AdminAnalyticsQueryDto): Promise<AdminAnalyticsResponse> {
    const to = dto.to ? new Date(dto.to) : new Date();
    const from = dto.from
      ? new Date(dto.from)
      : new Date(to.getTime() - DEFAULT_RANGE_DAYS * 24 * 60 * 60 * 1000);

    if (
      Number.isNaN(from.getTime()) ||
      Number.isNaN(to.getTime()) ||
      from > to
    ) {
      throw new BadRequestException({
        error_code: 'ANALYTICS.RANGE_ORDER_INVALID',
        message: 'ANALYTICS.RANGE_ORDER_INVALID',
      });
    }
    if (to.getTime() - from.getTime() > MAX_RANGE_DAYS * 24 * 60 * 60 * 1000) {
      throw new BadRequestException({
        error_code: 'ANALYTICS.RANGE_TOO_LONG',
        message: 'ANALYTICS.RANGE_TOO_LONG',
      });
    }

    if (dto.workspace === 'support') return this.support(from, to);
    if (dto.workspace === 'pharmacy') return this.pharmacy(from, to);
    return this.content(from, to);
  }

  /** New support tickets per status/day (type = 'support_ticket' only). */
  private async support(from: Date, to: Date): Promise<AdminAnalyticsResponse> {
    const byStatus = await this.conversations
      .createQueryBuilder('c')
      .select('c.status', 'key')
      .addSelect('COUNT(*)', 'count')
      .where('c.type = :type', { type: 'support_ticket' })
      .andWhere('c.created_at >= :from', { from })
      .andWhere('c.created_at <= :to', { to })
      .groupBy('c.status')
      .getRawMany<{ key: string; count: string }>();

    const byDay = await this.conversations
      .createQueryBuilder('c')
      .select("TO_CHAR(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')", 'day')
      .addSelect('COUNT(*)', 'count')
      .where('c.type = :type', { type: 'support_ticket' })
      .andWhere('c.created_at >= :from', { from })
      .andWhere('c.created_at <= :to', { to })
      .groupBy("TO_CHAR(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')")
      .orderBy("TO_CHAR(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')")
      .getRawMany<{ day: string; count: string }>();

    return this.assemble('support', from, to, byStatus, byDay);
  }

  /** Refill requests created in the range, per status/day. */
  private async pharmacy(
    from: Date,
    to: Date,
  ): Promise<AdminAnalyticsResponse> {
    const byStatus = await this.refills
      .createQueryBuilder('r')
      .select('r.status', 'key')
      .addSelect('COUNT(*)', 'count')
      .where('r.created_at >= :from', { from })
      .andWhere('r.created_at <= :to', { to })
      .groupBy('r.status')
      .getRawMany<{ key: string; count: string }>();

    const byDay = await this.refills
      .createQueryBuilder('r')
      .select("TO_CHAR(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')", 'day')
      .addSelect('COUNT(*)', 'count')
      .where('r.created_at >= :from', { from })
      .andWhere('r.created_at <= :to', { to })
      .groupBy("TO_CHAR(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')")
      .orderBy("TO_CHAR(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')")
      .getRawMany<{ day: string; count: string }>();

    return this.assemble('pharmacy', from, to, byStatus, byDay);
  }

  /**
   * Content engagement: interaction events (SUM of the deduped `count`
   * column — the same unit the existing per-article summary reports), per
   * kind/day over `occurred_at`.
   */
  private async content(from: Date, to: Date): Promise<AdminAnalyticsResponse> {
    const byKind = await this.interactions
      .createQueryBuilder('ci')
      .select('ci.kind', 'key')
      .addSelect('SUM(ci.count)', 'count')
      .where('ci.occurred_at >= :from', { from })
      .andWhere('ci.occurred_at <= :to', { to })
      .groupBy('ci.kind')
      .getRawMany<{ key: string; count: string }>();

    const byDay = await this.interactions
      .createQueryBuilder('ci')
      .select("TO_CHAR(ci.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')", 'day')
      .addSelect('SUM(ci.count)', 'count')
      .where('ci.occurred_at >= :from', { from })
      .andWhere('ci.occurred_at <= :to', { to })
      .groupBy("TO_CHAR(ci.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')")
      .orderBy("TO_CHAR(ci.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')")
      .getRawMany<{ day: string; count: string }>();

    return this.assemble('content', from, to, byKind, byDay);
  }

  private assemble(
    workspace: AdminAnalyticsWorkspace,
    from: Date,
    to: Date,
    byStatus: Array<{ key: string; count: string }>,
    byDay: Array<{ day: string; count: string }>,
  ): AdminAnalyticsResponse {
    const by_status = byStatus
      .map((row) => ({ key: String(row.key), count: Number(row.count) }))
      .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));

    const countsByDay = new Map(
      byDay.map((row) => [String(row.day), Number(row.count)]),
    );
    const trend = eachUtcDay(from, to).map((day) => ({
      day,
      count: countsByDay.get(day) ?? 0,
    }));

    return {
      workspace,
      range: { from: from.toISOString(), to: to.toISOString() },
      total: by_status.reduce((sum, row) => sum + row.count, 0),
      by_status,
      trend,
    };
  }
}

/** UTC calendar days (YYYY-MM-DD) from `from` through `to`, inclusive. */
function eachUtcDay(from: Date, to: Date): string[] {
  const days: string[] = [];
  const cursor = Date.UTC(
    from.getUTCFullYear(),
    from.getUTCMonth(),
    from.getUTCDate(),
  );
  const end = Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate());
  for (let t = cursor; t <= end; t += 24 * 60 * 60 * 1000) {
    days.push(new Date(t).toISOString().slice(0, 10));
  }
  return days;
}
