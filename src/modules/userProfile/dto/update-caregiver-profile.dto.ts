import { IsOptional, IsString, Length } from 'class-validator';

export class UpdateCaregiverProfileDto {
  @IsOptional()
  @IsString()
  @Length(1, 100)
  first_name?: string;

  @IsOptional()
  @IsString()
  @Length(1, 100)
  last_name?: string;

  @IsOptional()
  @IsString()
  relationship_to_patient?: string;

  @IsOptional()
  @IsString()
  profile_picture_url?: string;
}
