import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { MeasurementSource } from '../enums/measurement-source.enum';

export class RecordComponentDto {
  @ApiProperty({
    description:
      'Component key (e.g. "systolic", "diastolic" for blood pressure)',
    example: 'systolic',
  })
  @IsString()
  component_key: string;

  @ApiProperty({
    description: 'Raw value entered by the user or device',
    example: 120,
  })
  @IsNumber()
  value: number;
}

export class CreateMeasurementRecordDto {
  @ApiProperty({
    description:
      'Patient ID (canonical). If omitted, resolved from actor (self).',
    example: '550e8400-e29b-41d4-a716-446655440000',
    required: false,
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  patient_id?: string;

  /** @deprecated Legacy MeasurementRecipient ID. */
  @ApiProperty({
    description: 'Legacy MeasurementRecipient ID (deprecated)',
    required: false,
    format: 'uuid',
    deprecated: true,
  })
  @IsOptional()
  @IsUUID()
  recipient_id?: string;

  @ApiProperty({
    description: 'Measurement definition this record belongs to',
    example: '550e8400-e29b-41d4-a716-446655440000',
    format: 'uuid',
  })
  @IsUUID()
  measurement_definition_id: string;

  @ApiProperty({
    description: 'Optional measurement plan reference',
    example: '550e8400-e29b-41d4-a716-446655440000',
    required: false,
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  measurement_plan_id?: string;

  @ApiProperty({
    description: 'Source of the measurement',
    enum: MeasurementSource,
    example: MeasurementSource.MANUAL,
  })
  @IsEnum(MeasurementSource)
  source: MeasurementSource;

  @ApiProperty({
    description:
      'Unit code used when entering the value (will be normalized server-side)',
    example: 'mmHg',
  })
  @IsString()
  entered_unit_code: string;

  @ApiProperty({
    description: 'Optional note',
    example: 'After exercise',
    required: false,
    maxLength: 1000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;

  @ApiProperty({
    description:
      'Component values (e.g. systolic + diastolic for blood pressure). Each must have a unique component_key.',
    type: [RecordComponentDto],
    minItems: 1,
  })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique((component: RecordComponentDto) => component.component_key)
  @ValidateNested({ each: true })
  @Type(() => RecordComponentDto)
  components: RecordComponentDto[];
}
