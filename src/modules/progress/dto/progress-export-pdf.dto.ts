import {
  ApiProperty,
  ApiPropertyOptional,
} from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { ProgressTab } from '../enums/progress-tab.enum';

/**
 * POST /progress/export/pdf body.
 *
 * `email` is REQUIRED even though the UI pre-fills the account email: the
 * export must be able to target a caregiver's inbox (e.g. the patient's own
 * address), and the server never silently falls back to a stored address —
 * a wrong inbox for a medical PDF is a privacy incident.
 */
export class ExportProgressPdfDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  patient_id?: string;

  @ApiProperty({
    example: '2026-05',
    description:
      'Gregorian YYYY-MM month key. Must be one of the months returned by ' +
      '`GET /progress/export/months` — months without data are rejected.',
  })
  @Matches(/^\d{4}-\d{2}$/, { message: 'month must be YYYY-MM' })
  month!: string;

  @ApiProperty({ example: 'patient@example.com' })
  // RFC 5321 caps an address at 254 characters; validating the cap separately
  // keeps `@IsEmail` on its own defaults instead of a validator option that
  // does not exist (an unknown option is silently ignored, i.e. no cap at all).
  @MaxLength(254, { message: 'email must be at most 254 characters' })
  @IsEmail({}, { message: 'Invalid email address' })
  email!: string;

  @ApiPropertyOptional({
    enum: Object.values(ProgressTab),
    isArray: true,
    description: 'Sections to include. Defaults to the user saved layout.',
  })
  @IsOptional()
  @IsArray()
  @IsIn(Object.values(ProgressTab), { each: true })
  tabs?: ProgressTab[];

  @ApiPropertyOptional({
    description:
      'Return the rendered PDF inline (base64) for preview. Rejected unless the ' +
      'server opts in with PROGRESS_EXPORT_ALLOW_INLINE_PDF=true, so a ' +
      'production deployment cannot be coaxed into streaming health data ' +
      'through a response that is also cached by the idempotency layer.',
  })
  @IsOptional()
  @IsBoolean()
  include_pdf?: boolean;
}
