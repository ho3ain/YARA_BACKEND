import { IsOptional, IsString, Length } from 'class-validator';

export class UpdatePharmacistProfileDto {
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
  @Length(1, 100)
  license_number?: string;

  @IsOptional()
  @IsString()
  profile_picture_url?: string;

  @IsOptional()
  @IsString()
  pharmacy_id?: string | null;
}
