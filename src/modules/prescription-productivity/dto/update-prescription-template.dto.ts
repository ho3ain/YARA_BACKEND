import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { PrescriptionTemplateItemDto } from './template-item.dto';
import { MAX_TEMPLATE_ITEMS } from './create-prescription-template.dto';

/**
 * UpdatePrescriptionTemplateDto — edit a template's name and/or lines (§53).
 *
 * Partial by contract: an omitted field is left untouched. Editing a template
 * NEVER affects prescriptions already created from it (§12, §53) — submitted
 * prescriptions are immutable and hold their own copied item rows.
 */
export class UpdatePrescriptionTemplateDto {
  @ApiProperty({
    description: 'New template name',
    example: 'Cold / Adult (updated)',
    required: false,
    maxLength: 120,
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name?: string;

  @ApiProperty({
    description: 'Replacement medication lines (whole list, at least one)',
    type: [PrescriptionTemplateItemDto],
    required: false,
    minItems: 1,
    maxItems: MAX_TEMPLATE_ITEMS,
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_TEMPLATE_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => PrescriptionTemplateItemDto)
  items?: PrescriptionTemplateItemDto[];
}
