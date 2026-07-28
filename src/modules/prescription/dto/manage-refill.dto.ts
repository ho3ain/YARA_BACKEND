import { IsOptional, IsString } from 'class-validator';

export class ManageRefillDto {
  @IsOptional()
  @IsString()
  note?: string;
}
