import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/**
 * Largest page the catalog endpoints accept. The reviewed symptom catalog has
 * 502 entries, so a page limit keeps the entry screen responsive without
 * letting a client request an unbounded payload by accident.
 */
export const SYMPTOM_CATALOG_MAX_PAGE_SIZE = 200;

export class SymptomCatalogQueryDto {
  @ApiPropertyOptional({
    description:
      'Optional search text. Matches the Persian name, the aliases, and the medical code after Persian/Arabic keyboard normalization.',
    example: 'سردرد',
    maxLength: 120,
  })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string;

  @ApiPropertyOptional({
    description: 'Restrict the result to one symptom category.',
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  category_id?: string;

  @ApiPropertyOptional({
    description: `Maximum number of symptoms to return (1-${SYMPTOM_CATALOG_MAX_PAGE_SIZE}). Omit for the full catalog.`,
    minimum: 1,
    maximum: SYMPTOM_CATALOG_MAX_PAGE_SIZE,
    example: 50,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(SYMPTOM_CATALOG_MAX_PAGE_SIZE)
  limit?: number;

  @ApiPropertyOptional({
    description: 'Number of symptoms to skip. Only meaningful with `limit`.',
    minimum: 0,
    example: 0,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;
}
