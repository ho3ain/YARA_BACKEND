import {
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class SymptomLogItemInput {
  @IsUUID()
  symptom_id: string;

  @IsInt()
  @Min(0)
  @Max(10)
  severity: number;
}

export class CreateSymptomLogDto {
  @IsUUID()
  plan_id: string;

  /** @deprecated legacy ambiguous field; accepted only when equal to resolved patient_id. */
  @IsOptional()
  @IsUUID()
  profile_id?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10)
  mood_score?: number;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SymptomLogItemInput)
  items: SymptomLogItemInput[];
}
