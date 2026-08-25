import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class ManageRefillDto {
  @ApiProperty({
    description: 'Note about the refill management action',
    example: 'Refill approved, pickup ready tomorrow',
    required: false,
    maxLength: 1000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}
