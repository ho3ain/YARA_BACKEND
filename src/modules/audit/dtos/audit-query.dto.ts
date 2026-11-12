import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/**
 * OPS-033 — filters of the Admin Audit Center (list AND export).
 * Same pagination convention (1-based page/limit) and the same inclusive
 * ISO-8601 date-range semantics as OPS-030/031.
 */
export class AuditQueryDto {
  @ApiPropertyOptional({
    description: 'e.g. auth.user, org.verify, health.view …',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  entity_type?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  entity_id?: string;

  @ApiPropertyOptional({ description: 'performed_by (actor user id)' })
  @IsOptional()
  @IsUUID()
  actor?: string;

  @ApiPropertyOptional({
    description: 'e.g. auth.user.created, users.pii.reveal …',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  action?: string;

  @ApiPropertyOptional({
    description: 'created_at >= from (inclusive, ISO-8601)',
  })
  @IsOptional()
  @IsISO8601({}, { message: 'from must be an ISO-8601 timestamp' })
  from?: string;

  @ApiPropertyOptional({
    description: 'created_at <= to (inclusive, ISO-8601)',
  })
  @IsOptional()
  @IsISO8601({}, { message: 'to must be an ISO-8601 timestamp' })
  to?: string;

  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @Min(1)
  @Max(100)
  limit?: number = 20;
}
