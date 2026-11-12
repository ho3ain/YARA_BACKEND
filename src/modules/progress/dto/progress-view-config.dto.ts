import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsObject,
  IsOptional,
  IsUUID,
  Matches,
} from 'class-validator';
import { ProgressPatientQueryDto } from './progress-query.dto';
import { ProgressTimeRange } from '../enums/progress-time-range.enum';
import { ProgressViewMode } from '../enums/progress-view-mode.enum';

/**
 * PUT /progress/view-config body.
 *
 * Everything is optional — an omitted field keeps its stored value. The client
 * always PUTs the complete desired layout (the result of Customize mode), so a
 * save is idempotent and a second save from another device simply replaces the
 * layout instead of half-merging with it.
 */
export class UpdateProgressViewConfigDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  patient_id?: string;

  @ApiPropertyOptional({ enum: Object.values(ProgressViewMode) })
  @IsOptional()
  @IsIn(Object.values(ProgressViewMode))
  view_mode?: ProgressViewMode;

  @ApiPropertyOptional({ enum: Object.values(ProgressTimeRange) })
  @IsOptional()
  @IsIn(Object.values(ProgressTimeRange))
  time_range?: ProgressTimeRange;

  @ApiPropertyOptional({ example: '2026-05-01' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'custom_from must be YYYY-MM-DD' })
  custom_from?: string | null;

  @ApiPropertyOptional({ example: '2026-05-31' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'custom_to must be YYYY-MM-DD' })
  custom_to?: string | null;

  @ApiPropertyOptional({ type: [String], example: ['activity_summary'] })
  @IsOptional()
  @IsArray()
  hidden_sections?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  section_order?: string[];

  @ApiPropertyOptional({
    description: 'Per-section overrides keyed by section id.',
    example: { 'bp-trend': { range: 'last_3_months' } },
  })
  @IsOptional()
  @IsObject()
  section_settings?: Record<
    string,
    { range?: string; hidden?: boolean; from?: string; to?: string }
  >;
}

/** Query for the read-only layout snapshot. */
export class ProgressViewConfigQueryDto extends ProgressPatientQueryDto {}

/** Body of the per-card three-dot menu action (hide / change time range). */
export class ProgressSectionPatchDto {
  @ApiPropertyOptional({
    description: 'Hide this card (persisted, not local state).',
  })
  @IsOptional()
  @IsBoolean()
  hidden?: boolean;

  @ApiPropertyOptional({ enum: Object.values(ProgressTimeRange) })
  @IsOptional()
  @IsIn(Object.values(ProgressTimeRange))
  range?: ProgressTimeRange;

  @ApiPropertyOptional({
    example: '2026-05-01',
    description: 'YYYY-MM-DD (range=custom)',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'from must be YYYY-MM-DD' })
  from?: string | null;

  @ApiPropertyOptional({
    example: '2026-05-31',
    description: 'YYYY-MM-DD (range=custom)',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'to must be YYYY-MM-DD' })
  to?: string | null;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  patient_id?: string;
}
