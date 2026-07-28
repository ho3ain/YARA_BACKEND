import {
  IsBoolean,
  IsEmail,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { Type } from 'class-transformer';

export class CreatePharmacyDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name: string;

  @IsOptional()
  @IsString()
  address?: string;

  @IsOptional()
  @IsString()
  phone_number?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  latitude?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  longitude?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  license_number: string;

  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}
