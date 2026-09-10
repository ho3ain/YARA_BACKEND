import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const PHARMACY_VERIFICATION_STATUSES = [
  'PENDING',
  'APPROVED',
  'REJECTED',
] as const;
const BOOLEAN_FLAGS = ['true', 'false'] as const;

/** OPS-034 — query params for GET /admin/pharmacies (1-based pagination). */
export class ListPharmaciesQueryDto {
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

  @ApiPropertyOptional({
    description:
      'Bounded search over pharmacy name (max 64 chars; %/_ escaped)',
    maxLength: 64,
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  q?: string;

  @ApiPropertyOptional({ enum: PHARMACY_VERIFICATION_STATUSES })
  @IsOptional()
  @IsIn(PHARMACY_VERIFICATION_STATUSES)
  verification_status?: (typeof PHARMACY_VERIFICATION_STATUSES)[number];

  @ApiPropertyOptional({
    enum: BOOLEAN_FLAGS,
    description: 'Filter by is_active',
  })
  @IsOptional()
  @IsIn(BOOLEAN_FLAGS)
  active?: (typeof BOOLEAN_FLAGS)[number];

  @ApiPropertyOptional({
    enum: BOOLEAN_FLAGS,
    description: 'Filter by existence of at least one branch',
  })
  @IsOptional()
  @IsIn(BOOLEAN_FLAGS)
  has_branch?: (typeof BOOLEAN_FLAGS)[number];
}
