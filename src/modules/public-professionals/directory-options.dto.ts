import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import type { DirectoryOptionKind } from './directory-option.entity';

export class DirectoryOptionsQuery {
  @ApiProperty({ enum: ['city', 'specialty'] })
  @IsIn(['city', 'specialty'])
  kind: DirectoryOptionKind;

  @ApiPropertyOptional({ description: 'Optional text query for searching options by label or value' })
  @IsOptional()
  @IsString()
  q?: string;

  @ApiPropertyOptional({ default: 1, minimum: 1, maximum: 100000 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  page = 1;

  @ApiPropertyOptional({ default: 100, minimum: 1, maximum: 1000 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  limit = 100;
}

export class DirectoryOptionDto {
  @ApiProperty() key: string;
  @ApiProperty() label: string;
  /** Exact existing directory filter value; label is presentation, key is stable import identity. */
  @ApiProperty() value: string;
}

export class DirectoryOptionsResponse {
  @ApiProperty({ type: [DirectoryOptionDto] }) items: DirectoryOptionDto[];
  @ApiProperty() total: number;
  @ApiProperty() page: number;
  @ApiProperty() limit: number;
  @ApiProperty() hasMore: boolean;
}
