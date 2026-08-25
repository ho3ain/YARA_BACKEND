import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class ReminderActionDto {
  @ApiProperty({
    description: 'Optional reason for the action (e.g. "manual override")',
    example: 'Manual override for testing',
    required: false,
    maxLength: 500,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
