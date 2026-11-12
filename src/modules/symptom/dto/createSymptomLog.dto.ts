import { ApiProperty } from '@nestjs/swagger';
import {
  IsArray,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

import { MaxUnicodeCodePoints } from '../../../common/validation/max-unicode-code-points.decorator';

export const SYMPTOM_LOG_NOTE_MAX_LENGTH = 200;

export class SymptomLogItemInput {
  @ApiProperty({
    description: 'Symptom definition ID',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  @IsUUID()
  symptom_id: string;

  @ApiProperty({
    description:
      "Optional per-symptom severity. The current Mood & Symptoms entry sends an integer from 1 to 10 only when the user selects it on that symptom's progress bar, and omits it/null when not recorded. The stored canonical range remains 0-10 for legacy data compatibility.",
    example: 5,
    required: false,
    nullable: true,
    minimum: 0,
    maximum: 10,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10)
  severity?: number | null;
}

export class CreateSymptomLogDto {
  @ApiProperty({
    description:
      'Optional SymptomPlan ID. Omit it or send null for a manual entry that is not tied to a reminder plan.',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @IsUUID()
  plan_id?: string | null;

  @ApiProperty({
    description:
      'Canonical patient ID. Required only when recording for another authorized patient; when plan_id is supplied it must match that plan.',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
    required: false,
  })
  @IsOptional()
  @IsUUID()
  patient_id?: string;

  /** @deprecated legacy ambiguous field; accepted only when equal to resolved patient_id. */
  @ApiProperty({
    description: 'Legacy profile_id (deprecated)',
    required: false,
    format: 'uuid',
    deprecated: true,
  })
  @IsOptional()
  @IsUUID()
  profile_id?: string;

  @ApiProperty({
    description:
      'The instant the entry describes, as an ISO 8601 timestamp with an explicit UTC offset (for example a trailing Z). Defaults to the server receipt time only when omitted for backwards compatibility.',
    example: '2026-10-29T08:30:00.000Z',
    format: 'date-time',
    required: false,
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  logged_at?: string;

  @ApiProperty({
    description: 'Optional mood score on the canonical 0-10 scale',
    example: 7,
    required: false,
    nullable: true,
    minimum: 0,
    maximum: 10,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10)
  mood_score?: number | null;

  @ApiProperty({
    description:
      'Optional free-text note about the entry (max 200 Unicode characters)',
    example: 'Felt better after rest',
    required: false,
    nullable: true,
    maxLength: SYMPTOM_LOG_NOTE_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @MaxUnicodeCodePoints(SYMPTOM_LOG_NOTE_MAX_LENGTH)
  note?: string | null;

  @ApiProperty({
    description:
      'Symptoms recorded in this entry. An empty list is valid after the client has explicitly confirmed an entry without symptoms.',
    type: [SymptomLogItemInput],
    required: false,
    minItems: 0,
    default: [],
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SymptomLogItemInput)
  items?: SymptomLogItemInput[];
}
