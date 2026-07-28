import {
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  IsNumber,
} from 'class-validator';
import { Type } from 'class-transformer';

export class CreatePharmacyBranchDto {
  @IsUUID()
  pharmacy_id: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  branch_name: string;

  @IsOptional()
  @IsString()
  address?: string;

  @IsOptional()
  @IsString()
  phone_number?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  latitude?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  longitude?: string;
}
