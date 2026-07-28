import { ApiProperty } from '@nestjs/swagger';
import { IsArray, IsEmail, IsOptional, IsString } from 'class-validator';

export class InviteCaregiverDto {
  @ApiProperty({
    example: 'caregiver@example.com',
    description: 'Email of the caregiver to invite',
  })
  @IsEmail()
  email: string;

  @ApiProperty({
    example: ['view_medications', 'manage_prescriptions'],
    description: 'Permissions granted to the caregiver',
    required: false,
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  permissions?: string[];
}
