import { ApiProperty } from '@nestjs/swagger';
import { IsObject, IsOptional, IsString, MaxLength } from 'class-validator';

export class UpdateReminderDto {
  @ApiProperty({
    description: 'New schedule configuration',
    required: false,
    type: 'object',
    additionalProperties: true,
  })
  @IsOptional()
  @IsObject()
  schedule_config?: Record<string, unknown>;

  @ApiProperty({
    description: 'New metadata',
    required: false,
    type: 'object',
    additionalProperties: true,
  })
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;

  @ApiProperty({
    description: 'New IANA timezone identifier',
    example: 'Asia/Tehran',
    required: false,
    maxLength: 50,
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  timezone?: string;
}
