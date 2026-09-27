import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { PrescriptionTemplateItemDto } from './template-item.dto';

/**
 * CreatePrescriptionTemplateDto — "Save as template" (§32) and the template
 * management page's create form (§52).
 *
 * NO patient field exists here by design: a template is a reusable
 * configuration, never a patient prescription (§11). `whitelist: true` on the
 * controller pipe strips anything else a caller tries to smuggle in, so patient
 * identity cannot be persisted even by a hand-built request.
 *
 * MAX_TEMPLATE_ITEMS (50) is a payload guard, not a clinical rule: it keeps a
 * template a human-scale shortcut and stops an unbounded jsonb write.
 */
export const MAX_TEMPLATE_ITEMS = 50;

export class CreatePrescriptionTemplateDto {
  @ApiProperty({
    description: 'Template name (unique per pharmacist among live templates)',
    example: 'Cold / Adult',
    maxLength: 120,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name: string;

  @ApiProperty({
    description: 'Reusable medication lines (at least one)',
    type: [PrescriptionTemplateItemDto],
    minItems: 1,
    maxItems: MAX_TEMPLATE_ITEMS,
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_TEMPLATE_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => PrescriptionTemplateItemDto)
  items: PrescriptionTemplateItemDto[];

  @ApiProperty({
    description: 'Mark as favorite on creation (explicit user choice, §19)',
    required: false,
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  is_favorite?: boolean;
}
