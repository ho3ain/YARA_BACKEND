import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { User } from '../../../entities/auth/user.entity';
import { Prescription } from '../../../entities/prescription/prescription.entity';
import { RefillRequest } from '../../../entities/medication/refill-request.entity';
import { ChatConversation } from '../../../entities/communication/chat-conversation.entity';
import { Connection } from '../../connection/entities/connection.entity';
import { ContentInteraction } from '../../content/entities/content-interaction.entity';
import { AdminOverviewQueryDto } from '../dtos/admin-overview.dto';

/**
 * The six REAL daily series of the admin dashboard trend layer. Every key is
 * backed by an existing table with a real timestamp column — nothing is
 * invented, and a source without a table would simply not appear here.
 */
export const TREND_SERIES_KEYS = [
  'user_registrations',
  'prescriptions',
  'refills',
  'support_tickets',
  'content_interactions',
  'connections',
] as const;
export type TrendSeriesKey = (typeof TREND_SERIES_KEYS)[number];

export type TrendSeries = {
  /** SUM of the daily counts — rows/events created inside the range. */
  total: number;
  /**
   * Dense UTC-day series over [from..to] (formula: count = server GROUP BY
   * count for that day, or 0 when the aggregate has no row for it — a day
   * with zero events IS zero, this is completion of the aggregate, not
   * fabrication). The panel renders the days; it never recomputes them.
   */
  days: Array<{ day: string; count: number }>;
};

export interface AdminOverviewTrendResponse {
  range: { from: string; to: string };
  series: Record<TrendSeriesKey, TrendSeries>;
  /** Server clock at response build time. */
  generated_at: string;
}

const DEFAULT_RANGE_DAYS = 30;
const MAX_RANGE_DAYS = 366;

/**
 * DASHBOARD UPGRADE — server-authoritative daily trend for the admin
 * dashboard.
 *
 * Mirrors the locked OPS-102 contract of AdminAnalyticsService: every series
 * is ONE aggregate GROUP BY over a REAL table (a second GROUP BY for the
 * per-day buckets), no entity row is loaded into memory, no identifying
 * column is selected (days + counts only), and the day series is completed
 * to dense UTC days server-side. The six bounded GROUP BYs run CONCURRENTLY
 * (Promise.all) — a fixed fan-out of aggregates, not an N+1.
 *
 * Range semantics are IDENTICAL to `GET /admin/overview` (OPS-030):
 * ISO-8601 timestamps, inclusive on both ends, `from <= to` enforced with a
 * 400, default window = last 30 days, plus the same MAX_RANGE_DAYS bound as
 * OPS-102 (a trend over an unbounded window is a foot-gun; the limit is a
 * stable error code, never a silent truncation).
 *
 * CACHE: none, mirroring AdminOverviewService/AdminAnalyticsService — a
 * cached trend would make the "trend == SQL GROUP BY" contract racy and a
 * `stale` path is exactly the silent fallback this codebase forbids.
 */
@Injectable()
export class AdminOverviewTrendService {
  constructor(
    @InjectRepository(User)
    private readonly users: Repository<User>,
    @InjectRepository(Prescription)
    private readonly prescriptions: Repository<Prescription>,
    @InjectRepository(RefillRequest)
    private readonly refills: Repository<RefillRequest>,
    @InjectRepository(ChatConversation)
    private readonly conversations: Repository<ChatConversation>,
    @InjectRepository(ContentInteraction)
    private readonly interactions: Repository<ContentInteraction>,
    @InjectRepository(Connection)
    private readonly connections: Repository<Connection>,
  ) {}

  async trend(dto: AdminOverviewQueryDto): Promise<AdminOverviewTrendResponse> {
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
        error_code: 'OVERVIEW.TREND_RANGE_ORDER_INVALID',
        message: 'OVERVIEW.TREND_RANGE_ORDER_INVALID',
      });
    }
    if (to.getTime() - from.getTime() > MAX_RANGE_DAYS * 24 * 60 * 60 * 1000) {
      throw new BadRequestException({
        error_code: 'OVERVIEW.TREND_RANGE_TOO_LONG',
        message: 'OVERVIEW.TREND_RANGE_TOO_LONG',
      });
    }

    const days = eachUtcDay(from, to);
    const daySet = new Set(days);

    const [
      registrationsByDay,
      prescriptionsByDay,
      refillsByDay,
      ticketsByDay,
      interactionsByDay,
      connectionsByDay,
    ] = await Promise.all([
      this.users
        .createQueryBuilder('u')
        .select("TO_CHAR(u.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')", 'day')
        .addSelect('COUNT(*)', 'count')
        .where('u.created_at >= :from', { from })
        .andWhere('u.created_at <= :to', { to })
        .groupBy("TO_CHAR(u.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')")
        .getRawMany<{ day: string; count: string }>(),
      this.prescriptions
        .createQueryBuilder('p')
        .select("TO_CHAR(p.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')", 'day')
        .addSelect('COUNT(*)', 'count')
        .where('p.created_at >= :from', { from })
        .andWhere('p.created_at <= :to', { to })
        .groupBy("TO_CHAR(p.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')")
        .getRawMany<{ day: string; count: string }>(),
      this.refills
        .createQueryBuilder('r')
        .select("TO_CHAR(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')", 'day')
        .addSelect('COUNT(*)', 'count')
        .where('r.created_at >= :from', { from })
        .andWhere('r.created_at <= :to', { to })
        .groupBy("TO_CHAR(r.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')")
        .getRawMany<{ day: string; count: string }>(),
      this.conversations
        .createQueryBuilder('c')
        .select("TO_CHAR(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')", 'day')
        .addSelect('COUNT(*)', 'count')
        .where('c.type = :type', { type: 'support_ticket' })
        .andWhere('c.deleted_at IS NULL')
        .andWhere('c.created_at >= :from', { from })
        .andWhere('c.created_at <= :to', { to })
        .groupBy("TO_CHAR(c.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')")
        .getRawMany<{ day: string; count: string }>(),
      this.interactions
        .createQueryBuilder('ci')
        .select(
          "TO_CHAR(ci.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')",
          'day',
        )
        .addSelect('SUM(ci.count)', 'count')
        .where('ci.occurred_at >= :from', { from })
        .andWhere('ci.occurred_at <= :to', { to })
        .groupBy("TO_CHAR(ci.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')")
        .getRawMany<{ day: string; count: string }>(),
      this.connections
        .createQueryBuilder('cn')
        .select(
          "TO_CHAR(cn.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')",
          'day',
        )
        .addSelect('COUNT(*)', 'count')
        .where('cn.created_at >= :from', { from })
        .andWhere('cn.created_at <= :to', { to })
        .groupBy("TO_CHAR(cn.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')")
        .getRawMany<{ day: string; count: string }>(),
    ]);

    const dense = (
      rows: Array<{ day: string; count: string }>,
    ): TrendSeries => {
      // Rows outside the requested UTC days cannot occur (the WHERE bounds
      // them), but a defensive filter keeps the dense series exact even if a
      // clock edge lands a row on the partial boundary day.
      const counts = new Map(
        rows
          .filter((row) => daySet.has(String(row.day)))
          .map((row) => [String(row.day), Number(row.count)]),
      );
      const daysOut = days.map((day) => ({
        day,
        count: counts.get(day) ?? 0,
      }));
      return {
        total: daysOut.reduce((sum, row) => sum + row.count, 0),
        days: daysOut,
      };
    };

    return {
      range: { from: from.toISOString(), to: to.toISOString() },
      series: {
        user_registrations: dense(registrationsByDay),
        prescriptions: dense(prescriptionsByDay),
        refills: dense(refillsByDay),
        support_tickets: dense(ticketsByDay),
        content_interactions: dense(interactionsByDay),
        connections: dense(connectionsByDay),
      },
      generated_at: new Date().toISOString(),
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
