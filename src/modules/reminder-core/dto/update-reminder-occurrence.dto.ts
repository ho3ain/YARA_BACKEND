import { ApiProperty } from '@nestjs/swagger';
import { IsDateString, IsOptional, IsString, MaxLength } from 'class-validator';

export class UpdateReminderOccurrenceDto {
  @ApiProperty({
    description: 'Override time for this occurrence',
    required: false,
  })
  @IsOptional()
  @IsDateString()
  override_time?: string;

  @ApiProperty({
    description: 'Override dose for this occurrence',
    required: false,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  override_dose?: string;

  @ApiProperty({ description: 'Note for this occurrence', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  note?: string;
}
