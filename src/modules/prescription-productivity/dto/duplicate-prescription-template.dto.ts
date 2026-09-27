import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * DuplicatePrescriptionTemplateDto — optional name for the copy (§54).
 *
 * The whole body is optional: with no name the service falls back to a neutral
 * "(copy)" suffix. Letting the caller supply the wording keeps presentation
 * language in the panel (which is Persian) instead of baking it into the
 * backend, while `whitelist: true` still strips anything else.
 */
export class DuplicatePrescriptionTemplateDto {
  @ApiProperty({
    description: 'Name for the duplicated template',
    example: 'کپی Cold / Adult',
    required: false,
    maxLength: 120,
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;
}
