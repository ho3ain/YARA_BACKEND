import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { ProgressTab } from '../enums/progress-tab.enum';
import { ProgressTimeRange } from '../enums/progress-time-range.enum';

/**
 * `patient_id` is a *request*, not an authority. Every route that accepts it
 * re-resolves the subject from the JWT (`ProgressAccessService`), so sending a
 * stranger's UUID yields 403/404 rather than their data.
 */
export class ProgressPatientQueryDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: "Health subject. Omit for the actor's own profile.",
  })
  @IsOptional()
  @Transform(({ value }) =>
    !value || value === 'undefined' || value === ':value' || value === 'null'
      ? undefined
      : value,
  )
  @IsUUID()
  patient_id?: string;
}

/**
 * Everything the dashboard needs in one request.
 *
 * `tab` scopes the payload so switching tabs never refetches the other three
 * domains; omitting it returns all tabs the actor may read (used by the PDF
 * export and by "view online", where the reader has no tab permissions of their
 * own).
 */
export class ProgressQueryDto extends ProgressPatientQueryDto {
  @ApiPropertyOptional({
    enum: Object.values(ProgressTab),
    default: ProgressTab.MEDICATIONS,
  })
  @IsOptional()
  @IsIn(Object.values(ProgressTab))
  tab?: ProgressTab;

  @ApiPropertyOptional({ enum: Object.values(ProgressTimeRange) })
  @IsOptional()
  @IsIn(Object.values(ProgressTimeRange))
  range?: ProgressTimeRange;

  @ApiPropertyOptional({
    example: '2026-05',
    description: 'YYYY-MM, required for range=month',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}$/, { message: 'month must be YYYY-MM' })
  month?: string;

  @ApiPropertyOptional({
    example: '2026-05-01',
    description: 'YYYY-MM-DD, required for range=custom',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'from must be YYYY-MM-DD' })
  from?: string;

  @ApiPropertyOptional({
    example: '2026-05-31',
    description: 'YYYY-MM-DD, required for range=custom',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'to must be YYYY-MM-DD' })
  to?: string;

  @ApiPropertyOptional({
    default: 50,
    description: 'Max events per day group.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  @ApiPropertyOptional({
    example: '480213',
    description:
      'Only meaningful on `GET /progress/share-view/aggregate`, where it is the ' +
      'authorization source (see ProgressShareViewQueryDto, which makes it ' +
      'mandatory). It must stay optional here: the dashboard request that carries ' +
      'no code is the normal case, and a required decorator on this shared DTO ' +
      'made every `GET /progress/aggregate` call fail validation with 400.',
  })
  @IsOptional()
  @Matches(/^\d{6}$/, { message: 'share_code must be 6 digits' })
  share_code?: string;
}

/**
 * Query for the share-view routes, where the code is not optional metadata but
 * the grant itself — without it there is nothing to authorize.
 */
export class ProgressShareViewQueryDto extends ProgressQueryDto {
  @ApiProperty({
    example: '480213',
    description:
      'The 6-digit share code being read through (re-validated on every call).',
  })
  @IsString()
  @Length(6, 6)
  @Matches(/^\d{6}$/, { message: 'share_code must be 6 digits' })
  declare share_code: string;
}
