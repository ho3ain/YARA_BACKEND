import {
  IsUUID,
  IsEnum,
  IsOptional,
  IsArray,
  IsNumber,
  IsString,
} from 'class-validator';

import { MeasurementSource } from '../enums/measurement-source.enum';

export class RecordComponentDto {
  @IsString()
  component_key: string;

  @IsNumber()
  value: number;
}

export class CreateMeasurementRecordDto {
  @IsUUID()
  recipient_id: string;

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
  note?: string;

  @IsArray()
  components: RecordComponentDto[];
}
