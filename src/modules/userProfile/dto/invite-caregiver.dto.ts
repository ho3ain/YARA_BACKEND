import { Transform } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import { IsArray, IsEmail, IsEnum, IsOptional } from 'class-validator';
import {
  CaregiverPermission,
  normalizeCaregiverPermissionInput,
} from '../enums/caregiver-permission.enum';

export class InviteCaregiverDto {
  @ApiProperty({
    example: 'caregiver@example.com',
    description: 'Email of the caregiver to invite',
  })
  @IsEmail()
  email: string;

  @ApiProperty({
    example: [
      CaregiverPermission.VIEW_MEDICATIONS,
      CaregiverPermission.MANAGE_REMINDERS,
    ],
    enum: CaregiverPermission,
    isArray: true,
    description: 'Permissions granted to the caregiver',
    required: false,
  })
  @IsOptional()
  @Transform(({ value }) => normalizeCaregiverPermissionInput(value))
  @IsArray()
  @IsEnum(CaregiverPermission, { each: true })
  permissions?: CaregiverPermission[];
}
