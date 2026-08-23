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
  ValidateNested,
} from 'class-validator';
import { MeasurementSource } from '../enums/measurement-source.enum';

export class RecordComponentDto {
  @IsString()
  component_key: string;

  @IsNumber()
  value: number;
}

export class CreateMeasurementRecordDto {
  @IsOptional()
  @IsUUID()
  patient_id?: string;

  /** @deprecated Legacy MeasurementRecipient ID. */
  @IsOptional()
  @IsUUID()
  recipient_id?: string;

  @IsUUID()
  measurement_definition_id: string;

  @IsOptional()
  @IsUUID()
  measurement_plan_id?: string;

  @IsEnum(MeasurementSource)
  source: MeasurementSource;

  @IsString()
  entered_unit_code: string;

  @IsOptional()
  @IsString()
  note?: string;

  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique((component: RecordComponentDto) => component.component_key)
  @ValidateNested({ each: true })
  @Type(() => RecordComponentDto)
  components: RecordComponentDto[];
}
