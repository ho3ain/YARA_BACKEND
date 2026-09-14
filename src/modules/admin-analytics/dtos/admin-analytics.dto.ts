import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsISO8601, IsOptional } from 'class-validator';

/**
 * OPS-102 — the ONLY query contract of `GET /admin/analytics/summary`.
 *
 * Date-range semantics are deliberately IDENTICAL to `GET /admin/overview`
 * (OPS-030): ISO-8601 timestamps, inclusive on both ends, `from <= to`
 * enforced, default window = last 30 days. The ONE additional server bound is
 * MAX_RANGE_DAYS — a summary over an unbounded window is a foot-gun, and the
 * limit is reported as a stable code (ANALYTICS.RANGE_TOO_LONG), never a
 * silent truncation.
 */
export const ANALYTICS_WORKSPACES = ['support', 'pharmacy', 'content'] as const;
export type AdminAnalyticsWorkspace = (typeof ANALYTICS_WORKSPACES)[number];

export class AdminAnalyticsQueryDto {
  @ApiProperty({
    enum: ANALYTICS_WORKSPACES,
    description:
      'Which operations domain to aggregate. The three real workspaces only — nothing invented.',
  })
  @IsIn(ANALYTICS_WORKSPACES, {
    message: 'ANALYTICS.WORKSPACE_NOT_ALLOWED',
  })
  workspace!: AdminAnalyticsWorkspace;

  @ApiPropertyOptional({
    description:
      'Range start (inclusive, ISO-8601 timestamp). Default: now − 30 days.',
    example: '2026-08-15T00:00:00Z',
  })
  @IsOptional()
  @IsISO8601({}, { message: 'ANALYTICS.FROM_INVALID' })
  from?: string;

  @ApiPropertyOptional({
    description: 'Range end (inclusive, ISO-8601 timestamp). Default: now.',
    example: '2026-09-14T00:00:00Z',
  })
  @IsOptional()
  @IsISO8601({}, { message: 'ANALYTICS.TO_INVALID' })
  to?: string;
}
