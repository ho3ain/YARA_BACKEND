import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';

/**
 * OPS-061 — query contract of `GET /pharmacy/customers`.
 *
 * The ONE backend pagination convention (1-based page/limit, the
 * support-ticket-query.dto.ts convention). `pharmacy_id` is deliberately
 * NOT a parameter — the scope is server-derived from the actor's ACTIVE
 * membership (a client parameter could never expand authorization).
 */
export class ListPharmacyCustomersQueryDto {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 50;
}
