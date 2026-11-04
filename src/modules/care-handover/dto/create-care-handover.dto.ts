import {
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateCareHandoverDto {
  @IsUUID()
  patient_id: string;

  @IsUUID()
  to_user_id: string;

  @IsString()
  @MinLength(2)
  @MaxLength(2000)
  summary: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  open_items?: string;
}
