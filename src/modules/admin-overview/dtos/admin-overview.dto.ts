import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsISO8601, IsOptional } from 'class-validator';
import { Type } from 'class-transformer';

/**
 * OPS-030 — the ONLY query contract of `GET /admin/overview`.
 *
 * Date-range semantics (documented, deliberate, shared with the Admin Users
 * list of OPS-031):
 *   - format:     full ISO-8601 timestamps (e.g. `2026-09-01T00:00:00Z`);
 *   - timezone:   timestamps are absolute points in time (timestamptz) — the
 *                 API does NOT interpret local timezones or calendar dates;
 *   - semantics:  INCLUSIVE on both ends — `created_at >= from AND
 *                 created_at <= to`;
 *   - validation: `from <= to` is enforced (400 otherwise, checked in the
 *                 service so the message is testable);
 *   - default:    `to` = now, `from` = now − 30 days (the "last 30 days"
 *                 window the dashboard labels).
 */
export class AdminOverviewQueryDto {
  @ApiPropertyOptional({
    description:
      'Range start (inclusive, ISO-8601 timestamp). Default: now − 30 days.',
    example: '2026-08-11T00:00:00Z',
  })
  @IsOptional()
  @IsISO8601({}, { message: 'from must be an ISO-8601 timestamp' })
  from?: string;

  @ApiPropertyOptional({
    description: 'Range end (inclusive, ISO-8601 timestamp). Default: now.',
    example: '2026-09-10T00:00:00Z',
  })
  @IsOptional()
  @IsISO8601({}, { message: 'to must be an ISO-8601 timestamp' })
  @Type(() => String)
  to?: string;
}
